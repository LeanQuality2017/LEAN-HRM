import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import {
  ACTIVE_RESIGNATION_STATUSES,
  AUDIT_ACTIONS,
  RESIGNATION_STATUS,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parseIsoDateStrict } from '@/lib/employees/employment-policy'
import {
  hasOverlappingCompanyIds,
  resignationSubmitSchema,
} from '@/lib/employees/lifecycle-policy'
import {
  findActiveSuperAdminUserIds,
  findScopedHrUserIds,
  lockEmployeeLifecycle,
  notifyLifecycleUsers,
} from '@/lib/employees/lifecycle-service'

// POST /api/employees/[id]/lifecycle/resignations
// Employee submits resignation for one or more of their own active companies.
// Never disables login automatically.
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await context.params
    const body = validateBody(resignationSubmitSchema, await req.json())

    const resignationDateObj = parseIsoDateStrict(body.resignationDate)!
    const proposedLwdObj = parseIsoDateStrict(body.proposedLastWorkingDate)!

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
          assignments: {
            where: { isActive: true },
            select: { companyId: true },
          },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')
      if (isOwnerRole(employee.user.role)) {
        throw new ApiError(403, 'Forbidden: business owner accounts are excluded from resignation workflows')
      }

      const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id
      if (!isSelf) {
        throw new ApiError(403, 'Forbidden: employees submit their own resignation requests')
      }

      const activeCompanyIds = new Set(employee.assignments.map((a) => a.companyId))
      for (const cid of body.companyIds) {
        if (!activeCompanyIds.has(cid)) {
          throw new ApiError(400, 'Selected company is not an active assignment')
        }
      }

      const activeRequests = await tx.employeeResignationRequest.findMany({
        where: {
          employeeId: employee.id,
          status: { in: [...ACTIVE_RESIGNATION_STATUSES] },
        },
        select: { id: true, companyIds: true },
      })
      const overlaps = hasOverlappingCompanyIds(body.companyIds, activeRequests)
      if (overlaps.length > 0) {
        throw new ApiError(
          409,
          'An active resignation request already exists for one or more selected companies'
        )
      }

      const duringProbation =
        body.isDuringProbation ||
        employee.probationStatus === 'ON_PROBATION' ||
        employee.probationStatus === 'EXTENDED'

      const record = await tx.employeeResignationRequest.create({
        data: {
          employeeId: employee.id,
          companyIds: body.companyIds,
          resignationDate: resignationDateObj,
          reason: body.reason,
          proposedLastWorkingDate: proposedLwdObj,
          noticePeriodDays: body.noticePeriodDays,
          isDuringProbation: duringProbation,
          remarks: body.remarks ?? null,
          status: RESIGNATION_STATUS.PENDING_HR,
          submittedById: auth.userId,
        },
        select: {
          id: true,
          status: true,
          isDuringProbation: true,
          createdAt: true,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.RESIGNATION_SUBMIT,
        'EmployeeResignationRequest',
        record.id,
        {
          employeeId: employee.id,
          companyCount: body.companyIds.length,
          noticePeriodDays: body.noticePeriodDays,
          isDuringProbation: duringProbation,
        }
      )

      const hrIds = await findScopedHrUserIds(tx, body.companyIds)
      const saIds = await findActiveSuperAdminUserIds(tx)
      await notifyLifecycleUsers(
        tx,
        [...hrIds, ...saIds].filter((uid) => uid !== auth.userId),
        'New resignation request',
        `${employee.employeeCode}: pending HR review`,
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
