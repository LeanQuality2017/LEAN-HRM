import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parseIsoDateStrict, toIsoDateOnly } from '@/lib/employees/employment-policy'
import { rejoinEmployeeSchema } from '@/lib/employees/lifecycle-policy'
import { lockEmployeeLifecycle } from '@/lib/employees/lifecycle-service'

// POST /api/employees/[id]/lifecycle/rejoin
// Owner-approved Option A (2026-12-21):
// - New unique Employee ID compulsory.
// - New unique official email compulsory (never reuse previous login identity).
// - Preserve previous employment and exit history with previousEmployeeId link.
// - Allowed ONLY after full employment exit (no ACTIVE status / no remaining active assignments).
// - Prevents concurrent duplicate rejoining.
// - Validates joining date against previous actual exit date.
// - E02B compatible: creates inactive, unprovisioned EMPLOYEE (passwordHash: '', isActive: false,
//   mustChangePassword: false) with NO random placeholder password or automatic email.
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    const body = validateBody(rejoinEmployeeSchema, await req.json())

    const joinedAtObj = parseIsoDateStrict(body.joinedAt)!
    const normalizedEmail = body.email.trim().toLowerCase()

    const created = await db.$transaction(async (tx) => {
      await lockEmployeeLifecycle(tx, id)

      const previous = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          employeeCode: true,
          status: true,
          exitDate: true,
          user: { select: { email: true } },
          assignments: {
            where: { isActive: true },
            select: { id: true },
          },
          rejoinedAs: {
            where: { status: 'ACTIVE' },
            select: { id: true, employeeCode: true },
          },
          exitRecords: {
            where: { status: 'COMPLETED' },
            orderBy: [{ actualLastWorkingDate: 'desc' }, { effectiveDate: 'desc' }],
            take: 1,
            select: { actualLastWorkingDate: true, effectiveDate: true },
          },
        },
      })
      if (!previous) throw new ApiError(404, 'Previous employee record not found')

      // Must have completed full employment exit first
      if (previous.status === 'ACTIVE' || previous.assignments.length > 0) {
        throw new ApiError(
          400,
          'Rejoining is allowed only after full employment exit with no active company assignments'
        )
      }

      // E07.2 safeguard: require verified completed exit record OR established legacy exitDate
      if (previous.exitRecords.length === 0 && !previous.exitDate) {
        throw new ApiError(
          400,
          'Rejoining requires verified completed exit evidence or an established legacy exit date'
        )
      }

      // Prevent concurrent/duplicate active rejoining
      if (previous.rejoinedAs.length > 0) {
        throw new ApiError(
          409,
          `This employee has already been rejoined as ${previous.rejoinedAs[0].employeeCode}`
        )
      }

      // Validate joining date against previous actual exit date
      const prevExit =
        previous.exitRecords[0]?.actualLastWorkingDate ??
        previous.exitRecords[0]?.effectiveDate ??
        previous.exitDate
      if (prevExit) {
        const prevExitIso = toIsoDateOnly(prevExit)
        if (prevExitIso && body.joinedAt < prevExitIso) {
          throw new ApiError(
            400,
            `Rejoining date cannot be earlier than previous exit date (${prevExitIso})`
          )
        }
      }

      // Compulsory new unique Employee ID (never reuse previous)
      if (body.newEmployeeCode.toUpperCase() === previous.employeeCode.toUpperCase()) {
        throw new ApiError(400, 'Rejoining requires a new Employee ID different from the previous record')
      }
      const existingCode = await tx.employee.findUnique({
        where: { employeeCode: body.newEmployeeCode },
        select: { id: true },
      })
      if (existingCode) {
        throw new ApiError(409, 'Employee ID already exists')
      }

      // Compulsory new unique official email (never reuse previous login identity)
      if (normalizedEmail === previous.user.email.trim().toLowerCase()) {
        throw new ApiError(
          409,
          'Rejoining requires a new unique official email; previous login identity cannot be reused'
        )
      }
      const existingEmail = await tx.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      })
      if (existingEmail) {
        throw new ApiError(
          409,
          'A user account with this email already exists. Provide a unique official email address.'
        )
      }

      const company = await tx.company.findUnique({
        where: { id: body.companyId },
        select: { id: true, isActive: true },
      })
      if (!company || !company.isActive) {
        throw new ApiError(400, 'Selected company is not active')
      }

      // E02B activation compatibility: unprovisioned, inactive EMPLOYEE account
      // with empty passwordHash and NO automatic email.
      const newUser = await tx.user.create({
        data: {
          name: body.name,
          email: normalizedEmail,
          phone: body.phone ?? null,
          role: ROLES.EMPLOYEE,
          passwordHash: '',
          isActive: false,
          mustChangePassword: false,
        },
        select: { id: true },
      })

      const newEmployee = await tx.employee.create({
        data: {
          userId: newUser.id,
          employeeCode: body.newEmployeeCode,
          designation: body.designation,
          joinedAt: joinedAtObj,
          groupJoinedAt: joinedAtObj,
          status: 'ACTIVE',
          previousEmployeeId: previous.id,
          assignments: {
            create: {
              companyId: company.id,
              isPrimary: true,
              isActive: true,
              designation: body.designation,
              joinedAt: joinedAtObj,
            },
          },
        },
        select: {
          id: true,
          userId: true,
          employeeCode: true,
          previousEmployeeId: true,
          createdAt: true,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_REJOIN,
        'Employee',
        newEmployee.id,
        {
          previousEmployeeId: previous.id,
          newEmployeeCode: newEmployee.employeeCode,
          companyId: company.id,
          unprovisionedForE02B: true,
        }
      )

      return newEmployee
    })

    return Response.json(
      { ok: true, data: { ...created, createdAt: created.createdAt.toISOString() } },
      { status: 201 }
    )
  })
}
