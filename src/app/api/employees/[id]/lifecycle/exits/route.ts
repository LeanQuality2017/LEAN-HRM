import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import {
  AUDIT_ACTIONS,
  EXIT_STATUS,
  EXIT_TYPE,
  HR_ROLES,
  ROLES,
  todayISO,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parseIsoDateStrict } from '@/lib/employees/employment-policy'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import { exitCreateSchema, isFutureExitDate } from '@/lib/employees/lifecycle-policy'
import {
  lockEmployeeLifecycle,
  notifyLifecycleUsers,
} from '@/lib/employees/lifecycle-service'

// POST /api/employees/[id]/lifecycle/exits
// Create non-resignation exit record.
// TERMINATION is strictly restricted to SUPER_ADMIN.
// Future-dated exits remain SCHEDULED and do NOT deactivate assignments prematurely.
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(exitCreateSchema, await req.json())

    if (body.exitType === EXIT_TYPE.TERMINATION && auth.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, 'Forbidden: termination is restricted to Super Admin only')
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    const effectiveDateObj = parseIsoDateStrict(body.effectiveDate)!
    const actualLwdObj = body.actualLastWorkingDate
      ? parseIsoDateStrict(body.actualLastWorkingDate)
      : null

    const created = await db.$transaction(async (tx) => {
      await lockEmployeeLifecycle(tx, id)

      const employee = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          user: { select: { role: true } },
          employeeCode: true,
          assignments: {
            where: { isActive: true },
            select: { companyId: true },
          },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')
      if (isOwnerRole(employee.user.role)) {
        throw new ApiError(403, 'Forbidden: business owner accounts are excluded from employee exit workflows')
      }

      if (auth.userId === employee.userId || auth.employeeId === employee.id) {
        throw new ApiError(403, 'Forbidden: cannot initiate exit for yourself')
      }

      const activeCompanyIds = new Set(employee.assignments.map((a) => a.companyId))
      for (const cid of body.companyIds) {
        if (!activeCompanyIds.has(cid)) {
          throw new ApiError(400, 'Selected company is not an active assignment')
        }
      }

      const coversSelected =
        auth.role === ROLES.SUPER_ADMIN ||
        canAdminFullyScopeEmployee(administeredIds, body.companyIds)
      if (!coversSelected) {
        throw new ApiError(403, 'Forbidden: selected company outside administered scope')
      }

      const isFuture = isFutureExitDate(body.effectiveDate, todayISO())
      const record = await tx.employeeExitRecord.create({
        data: {
          employeeId: employee.id,
          exitType: body.exitType,
          status: isFuture ? EXIT_STATUS.SCHEDULED : EXIT_STATUS.IN_CLEARANCE,
          companyIds: body.companyIds,
          effectiveDate: effectiveDateObj,
          actualLastWorkingDate: actualLwdObj,
          appliedAt: null,
          reason: body.reason,
          remarks: body.remarks ?? null,
          createdById: auth.userId,
        },
        select: {
          id: true,
          exitType: true,
          status: true,
          createdAt: true,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_EXIT_CREATE,
        'EmployeeExitRecord',
        record.id,
        {
          employeeId: employee.id,
          exitType: body.exitType,
          companyCount: body.companyIds.length,
          effectiveDate: body.effectiveDate,
          scheduled: isFuture,
        }
      )

      await notifyLifecycleUsers(
        tx,
        [employee.userId],
        'Exit process initiated',
        `Type: ${body.exitType.replace('_', ' ')}`,
        `/profile?tab=lifecycle`
      )

      return { ...record, scheduled: isFuture }
    })

    return Response.json(
      { ok: true, data: { ...created, createdAt: created.createdAt.toISOString() } },
      { status: 201 }
    )
  })
}
