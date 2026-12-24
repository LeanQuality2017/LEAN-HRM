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
  PROBATION_ACTION_STATUS,
  ROLES,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parseIsoDateStrict } from '@/lib/employees/employment-policy'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import { probationRecommendationSchema } from '@/lib/employees/lifecycle-policy'
import {
  findActiveSuperAdminUserIds,
  lockEmployeeLifecycle,
  notifyLifecycleUsers,
} from '@/lib/employees/lifecycle-service'

// POST /api/employees/[id]/lifecycle/probation
// E07.2 strict stage enforcement: ONLY COMPANY_ADMIN may submit a probation
// extension or confirmation recommendation. Final approval/rejection is performed
// exclusively by SUPER_ADMIN (no skipped stages, no self-approval).
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.COMPANY_ADMIN])
    const { id } = await context.params
    const body = validateBody(probationRecommendationSchema, await req.json())

    const administeredIds = await getAdministeredCompanyIds(auth)
    const effectiveDateObj = parseIsoDateStrict(body.effectiveDate)!
    const proposedEndDateObj = body.proposedEndDate
      ? parseIsoDateStrict(body.proposedEndDate)
      : null
    const proposedConfirmedAtObj = body.proposedConfirmedAt
      ? parseIsoDateStrict(body.proposedConfirmedAt)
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
          probationStatus: true,
          probationStartDate: true,
          assignments: { where: { isActive: true }, select: { companyId: true } },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')
      if (isOwnerRole(employee.user.role)) {
        throw new ApiError(403, 'Forbidden: business owner accounts are excluded from probation workflows')
      }

      if (auth.userId === employee.userId || auth.employeeId === employee.id) {
        throw new ApiError(403, 'Forbidden: cannot recommend your own probation action')
      }

      const activeCompanyIds = employee.assignments.map((a) => a.companyId)
      const coversAll =
        auth.role === ROLES.SUPER_ADMIN ||
        canAdminFullyScopeEmployee(administeredIds, activeCompanyIds)
      if (!coversAll) {
        throw new ApiError(
          403,
          'Forbidden: full administrative scope over all active companies is required'
        )
      }

      if (
        employee.probationStartDate &&
        proposedEndDateObj &&
        proposedEndDateObj.getTime() < employee.probationStartDate.getTime()
      ) {
        throw new ApiError(400, 'Revised probation end date cannot be earlier than start date')
      }
      if (
        employee.probationStartDate &&
        proposedConfirmedAtObj &&
        proposedConfirmedAtObj.getTime() < employee.probationStartDate.getTime()
      ) {
        throw new ApiError(400, 'Confirmation date cannot be earlier than probation start date')
      }

      const duplicate = await tx.probationActionRequest.findFirst({
        where: {
          employeeId: employee.id,
          requestType: body.requestType,
          status: PROBATION_ACTION_STATUS.PENDING_SA,
        },
        select: { id: true },
      })
      if (duplicate) {
        throw new ApiError(
          409,
          `A pending ${body.requestType.toLowerCase()} request already exists for this employee`
        )
      }

      const record = await tx.probationActionRequest.create({
        data: {
          employeeId: employee.id,
          requestType: body.requestType,
          status: PROBATION_ACTION_STATUS.PENDING_SA,
          proposedEndDate: proposedEndDateObj,
          proposedConfirmedAt: proposedConfirmedAtObj,
          effectiveDate: effectiveDateObj,
          reason: body.reason,
          notes: body.notes ?? null,
          requestedById: auth.userId,
        },
        select: {
          id: true,
          requestType: true,
          status: true,
          createdAt: true,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PROBATION_REQUEST_CREATE,
        'ProbationActionRequest',
        record.id,
        {
          employeeId: employee.id,
          requestType: body.requestType,
          effectiveDate: body.effectiveDate,
        }
      )

      const saIds = await findActiveSuperAdminUserIds(tx)
      await notifyLifecycleUsers(
        tx,
        saIds.filter((uid) => uid !== auth.userId),
        `Probation ${body.requestType.toLowerCase()} recommendation`,
        `${employee.employeeCode}: pending Super Admin review`,
        `/employees/${employee.id}?tab=lifecycle`
      )

      return record
    })

    return Response.json(
      { ok: true, data: { ...created, createdAt: created.createdAt.toISOString() } },
      { status: 201 }
    )
  })
}
