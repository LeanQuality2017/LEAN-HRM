import { z } from 'zod'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, HR_ROLES, PROFILE_CHANGE_REQUEST_STATUS, ROLES } from '@/lib/constants'
import {
  EMPLOYEE_PROFILE_SELECT,
  canAdminFullyScopeEmployee,
  emergencyContactsEditSchema,
  selfContactEditSchema,
  selfPersonalEditSchema,
  serializeEmployeeProfile,
} from '@/lib/employees/profile-policy'
import { calculateEmployeeProfileCompletion } from '@/lib/employees/profile-completion'
import { normalizeEmail, normalizeMobile, normalizeText } from '@/lib/employees/registration'

const patchSelfEditSchema = z
  .object({
    section: z.enum(['personal_self', 'contact', 'emergency']),
    data: z.record(z.string(), z.unknown()),
  })
  .strict()

// GET /api/employees/[id]/profile - allowlisted employee profile + completion calculation
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await context.params

    const employee = await db.employee.findUnique({
      where: { id },
      select: EMPLOYEE_PROFILE_SELECT,
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id
    const isAdmin = HR_ROLES.includes(auth.role)

    if (!isSelf && !isAdmin) {
      throw new ApiError(403, 'Forbidden: cannot view another employee profile')
    }

    const administeredIds = isAdmin ? await getAdministeredCompanyIds(auth) : []
    const profile = serializeEmployeeProfile(employee, administeredIds, { isSelf })
    if (!profile) {
      throw new ApiError(403, 'Forbidden: employee outside administered companies')
    }

    const completion = calculateEmployeeProfileCompletion({
      employeeCode: profile.employeeCode,
      firstName: profile.firstName,
      lastName: profile.lastName,
      dateOfBirth: profile.dateOfBirth,
      gender: profile.gender,
      officialEmail: profile.officialEmail,
      primaryMobile: profile.primaryMobile,
      permanentAddress: profile.permanentAddress,
      currentAddress: profile.currentAddress,
      sameAsPermanent: profile.sameAsPermanent,
      emergencyContacts: profile.emergencyContacts,
    })

    const pendingRequestsCount = await db.employeeProfileChangeRequest.count({
      where: {
        employeeId: employee.id,
        status: PROFILE_CHANGE_REQUEST_STATUS.PENDING,
      },
    })

    return Response.json({
      ok: true,
      data: {
        profile,
        completion,
        pendingRequestsCount,
      },
    })
  })
}

// PATCH /api/employees/[id]/profile - direct edits for SELF_EDIT fields only
// (preferredName, personalEmail, alternatePhone, emergencyContacts). Protected and
// approval-tier fields are strictly denied here.
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await context.params

    const rawBody = await req.json()
    const body = patchSelfEditSchema.safeParse(rawBody)
    if (!body.success) {
      throw new ApiError(
        400,
        body.error.issues[0]?.message || 'Invalid profile edit payload'
      )
    }

    const employee = await db.employee.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        assignments: { where: { isActive: true }, select: { companyId: true } },
        user: { select: { email: true, phone: true } },
      },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id
    const isAdmin = HR_ROLES.includes(auth.role)

    if (!isSelf && !isAdmin) {
      throw new ApiError(403, 'Forbidden: cannot modify another employee profile')
    }

    if (!isSelf && auth.role !== ROLES.SUPER_ADMIN) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      const empCompanyIds = employee.assignments.map((a) => a.companyId)
      const hasInScope =
        administeredIds !== null && empCompanyIds.some((cid) => administeredIds.includes(cid))
      if (!hasInScope) {
        throw new ApiError(403, 'Forbidden: employee outside administered companies')
      }
      const coversAll =
        administeredIds !== null && empCompanyIds.every((cid) => administeredIds.includes(cid))
      if (!coversAll) {
        throw new ApiError(
          403,
          'Forbidden: cannot modify global profile fields for a shared employee without administrative scope over all assigned companies'
        )
      }
    }

    const updateData: Record<string, unknown> = {}
    const changedFields: string[] = []

    if (body.data.section === 'personal_self') {
      const parsed = selfPersonalEditSchema.safeParse(body.data.data)
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid preferred name')
      }
      if (parsed.data.preferredName !== undefined) {
        updateData.preferredName = parsed.data.preferredName || null
        changedFields.push('preferredName')
      }
    } else if (body.data.section === 'contact') {
      const parsed = selfContactEditSchema.safeParse(body.data.data)
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid contact details')
      }
      if (parsed.data.personalEmail !== undefined) {
        const pe = parsed.data.personalEmail
        if (pe && pe === normalizeEmail(employee.user.email)) {
          throw new ApiError(400, 'Personal email must be different from official email')
        }
        updateData.personalEmail = pe || null
        changedFields.push('personalEmail')
      }
      if (parsed.data.alternatePhone !== undefined) {
        const ap = parsed.data.alternatePhone
        if (ap && employee.user.phone && ap === normalizeMobile(employee.user.phone)) {
          throw new ApiError(400, 'Alternate mobile must be different from primary mobile')
        }
        updateData.alternatePhone = ap || null
        changedFields.push('alternatePhone')
      }
    } else {
      const parsed = emergencyContactsEditSchema.safeParse(body.data.data)
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid emergency contacts')
      }
      updateData.emergencyContacts = parsed.data.emergencyContacts.map((c) => ({
        name: normalizeText(c.name),
        relationship: normalizeText(c.relationship),
        mobile: normalizeMobile(c.mobile),
      }))
      changedFields.push('emergencyContacts')
    }

    if (changedFields.length === 0) {
      throw new ApiError(400, 'No editable fields provided')
    }

    await db.$transaction(async (tx) => {
      if (!isSelf && auth.role !== ROLES.SUPER_ADMIN) {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "EmployeeCompanyAssignment"
          WHERE "employeeId" = ${employee.id}
          FOR SHARE
        `
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "UserCompanyScope"
          WHERE "userId" = ${auth.userId}
          FOR SHARE
        `
        const [freshAssignments, freshScopes] = await Promise.all([
          tx.employeeCompanyAssignment.findMany({
            where: { employeeId: employee.id, isActive: true },
            select: { companyId: true },
          }),
          tx.userCompanyScope.findMany({
            where: { userId: auth.userId },
            select: { companyId: true },
          }),
        ])
        const scopeIds = freshScopes.map((s) => s.companyId)
        const empCids = freshAssignments.map((a) => a.companyId)
        if (!canAdminFullyScopeEmployee(scopeIds, empCids)) {
          throw new ApiError(
            403,
            'Forbidden: cannot modify global profile fields for a shared employee without administrative scope over all assigned companies'
          )
        }
      }

      await tx.employee.update({
        where: { id: employee.id },
        data: updateData,
      })
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_PROFILE_UPDATE,
        'Employee',
        employee.id,
        {
          source: isSelf ? 'self_service' : 'admin_direct_edit',
          section: body.data.section,
          changedFields,
        }
      )
    })

    return Response.json({ ok: true })
  })
}
