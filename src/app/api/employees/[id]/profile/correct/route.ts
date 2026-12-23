import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import {
  AUDIT_ACTIONS,
  PROFILE_CHANGE_SECTION,
  PROFILE_CHANGE_SECTIONS,
  ROLES,
} from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  CORRECTION_REASON_MIN,
  addressSectionSchema,
  buildSectionBaseline,
  changedFieldKeys,
  contactApprovalSectionSchema,
  normalizeAddressForCompare,
  personalSectionSchema,
} from '@/lib/employees/profile-policy'
import {
  buildDisplayName,
  copyAddress,
  normalizeMobile,
  parseIsoDateOnly,
} from '@/lib/employees/registration'

const directCorrectionSchema = z
  .object({
    section: z.enum(PROFILE_CHANGE_SECTIONS),
    reason: z
      .string()
      .trim()
      .min(
        CORRECTION_REASON_MIN,
        `Correction reason must be at least ${CORRECTION_REASON_MIN} characters`
      )
      .max(1000, 'Correction reason cannot exceed 1000 characters'),
    data: z.record(z.string(), z.unknown()),
  })
  .strict()

// POST /api/employees/[id]/profile/correct
// SUPER_ADMIN-only direct correction of another employee's approval-tier fields.
// - Strictly denies own-profile correction (Super Admin must use change requests for self).
// - Never overwrites preferredName (SELF_EDIT) or protected fields (employeeCode, officialEmail).
// - Mandatory correction reason, transactional update, advisory-locked mobile uniqueness,
//   sanitized audit log (no raw sensitive personal values), and in-app notification to employee.
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    const body = validateBody(directCorrectionSchema, await req.json())

    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Employee" WHERE id = ${id} FOR UPDATE
      `

      const employee = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          employeeCode: true,
          firstName: true,
          middleName: true,
          lastName: true,
          preferredName: true,
          dateOfBirth: true,
          gender: true,
          maritalStatus: true,
          bloodGroup: true,
          permanentAddress: true,
          currentAddress: true,
          sameAsPermanent: true,
          user: { select: { id: true, name: true, email: true, phone: true } },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')

      if (auth.userId === employee.userId || auth.employeeId === employee.id) {
        throw new ApiError(
          403,
          'Forbidden: Super Admin cannot use direct correction on their own profile. Submit a profile change request instead.'
        )
      }

      const baseline = buildSectionBaseline(body.section, employee)
      let proposedNormalized: Record<string, unknown>

      if (body.section === PROFILE_CHANGE_SECTION.PERSONAL) {
        const parsed = personalSectionSchema.safeParse(body.data)
        if (!parsed.success) {
          throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid personal details')
        }
        proposedNormalized = {
          firstName: parsed.data.firstName,
          middleName: parsed.data.middleName || null,
          lastName: parsed.data.lastName,
          dateOfBirth: parsed.data.dateOfBirth,
          gender: parsed.data.gender,
          maritalStatus: parsed.data.maritalStatus ?? null,
          bloodGroup: parsed.data.bloodGroup ?? null,
        }
      } else if (body.section === PROFILE_CHANGE_SECTION.CONTACT) {
        const parsed = contactApprovalSectionSchema.safeParse(body.data)
        if (!parsed.success) {
          throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid primary mobile')
        }
        const nextMobile = normalizeMobile(parsed.data.primaryMobile)
        proposedNormalized = { primaryMobile: nextMobile }
      } else {
        const parsed = addressSectionSchema.safeParse(body.data)
        if (!parsed.success) {
          throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid address details')
        }
        const perm = normalizeAddressForCompare(copyAddress(parsed.data.permanentAddress))
        const curr = parsed.data.sameAsPermanent
          ? perm
          : normalizeAddressForCompare(copyAddress(parsed.data.currentAddress as Record<string, string>))
        proposedNormalized = {
          permanentAddress: perm,
          currentAddress: curr,
          sameAsPermanent: Boolean(parsed.data.sameAsPermanent),
        }
      }

      const changedFields = changedFieldKeys(baseline, proposedNormalized)
      if (changedFields.length === 0) {
        throw new ApiError(400, 'No changes detected compared to current profile')
      }

      if (body.section === PROFILE_CHANGE_SECTION.PERSONAL) {
        const firstName = String(proposedNormalized.firstName ?? '')
        const middleName = proposedNormalized.middleName ? String(proposedNormalized.middleName) : null
        const lastName = String(proposedNormalized.lastName ?? '')
        const dobDate = parseIsoDateOnly(
          typeof proposedNormalized.dateOfBirth === 'string' ? proposedNormalized.dateOfBirth : null
        )
        if (!firstName || !lastName || !dobDate) {
          throw new ApiError(400, 'Invalid personal details')
        }
        const displayName = buildDisplayName({ firstName, middleName, lastName })
        await tx.employee.update({
          where: { id: employee.id },
          data: {
            firstName,
            middleName,
            lastName,
            dateOfBirth: dobDate,
            gender: typeof proposedNormalized.gender === 'string' ? proposedNormalized.gender : null,
            maritalStatus:
              typeof proposedNormalized.maritalStatus === 'string'
                ? proposedNormalized.maritalStatus
                : null,
            bloodGroup:
              typeof proposedNormalized.bloodGroup === 'string' ? proposedNormalized.bloodGroup : null,
          },
        })
        await tx.user.update({
          where: { id: employee.userId },
          data: { name: displayName },
        })
      } else if (body.section === PROFILE_CHANGE_SECTION.CONTACT) {
        const nextMobile = String(proposedNormalized.primaryMobile ?? '')
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`e02c:mobile:${nextMobile}`}))`
        const mobileCandidates = await tx.user.findMany({
          where: { id: { not: employee.userId }, phone: { not: null } },
          select: { id: true, phone: true },
        })
        if (mobileCandidates.some((u) => normalizeMobile(u.phone) === nextMobile)) {
          throw new ApiError(409, 'Primary mobile number is already in use by another account')
        }
        await tx.user.update({
          where: { id: employee.userId },
          data: { phone: nextMobile },
        })
      } else {
        await tx.employee.update({
          where: { id: employee.id },
          data: {
            permanentAddress: (proposedNormalized.permanentAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            currentAddress: (proposedNormalized.currentAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            sameAsPermanent: Boolean(proposedNormalized.sameAsPermanent),
          },
        })
      }

      // Persist mandatory correction reason in restricted EmployeeProfileCorrection storage
      const correction = await tx.employeeProfileCorrection.create({
        data: {
          employeeId: employee.id,
          actorUserId: auth.userId,
          section: body.section,
          changedFields,
          reason: body.reason,
        },
        select: { id: true, createdAt: true },
      })

      // Keep general-purpose AuditLog sanitized (no raw sensitive personal values or reason text)
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_PROFILE_CORRECTION,
        'Employee',
        employee.id,
        {
          employeeId: employee.id,
          correctionId: correction.id,
          section: body.section,
          changedFields,
          hasReason: true,
          reasonLength: body.reason.length,
        }
      )

      return {
        correctionId: correction.id,
        employeeId: employee.id,
        employeeUserId: employee.userId,
        changedFields,
      }
    })

    await db.notification
      .create({
        data: {
          userId: result.employeeUserId,
          title: 'Profile updated by Super Admin',
          message: `Your ${body.section.toLowerCase()} details were corrected by Super Admin.`,
          link: `/profile?tab=${body.section.toLowerCase()}`,
        },
      })
      .catch(() => {})

    return Response.json({
      ok: true,
      data: { correctionId: result.correctionId, changedFields: result.changedFields },
    })
  })
}
