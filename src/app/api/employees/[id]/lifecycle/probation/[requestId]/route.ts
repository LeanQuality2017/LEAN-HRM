import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import {
  AUDIT_ACTIONS,
  PROBATION_ACTION_STATUS,
  PROBATION_STATUS,
  ROLES,
  todayISO,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import {
  isFutureEffectiveDate,
  toIsoDateOnly,
} from '@/lib/employees/employment-policy'
import { applyProbationImmediate, lockEmployeeEmployment } from '@/lib/employees/employment-service'
import { probationDecisionSchema } from '@/lib/employees/lifecycle-policy'
import {
  lockEmployeeLifecycle,
  notifyLifecycleUsers,
} from '@/lib/employees/lifecycle-service'

// PATCH /api/employees/[id]/lifecycle/probation/[requestId]
// SUPER_ADMIN final approval or rejection of a probation recommendation.
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; requestId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id, requestId } = await context.params
    const body = validateBody(probationDecisionSchema, await req.json())

    const result = await db.$transaction(async (tx) => {
      await lockEmployeeLifecycle(tx, id)
      await lockEmployeeEmployment(tx, id)

      const request = await tx.probationActionRequest.findFirst({
        where: { id: requestId, employeeId: id },
        select: {
          id: true,
          employeeId: true,
          requestType: true,
          status: true,
          proposedEndDate: true,
          proposedConfirmedAt: true,
          effectiveDate: true,
          reason: true,
          notes: true,
          requestedById: true,
          employee: {
            select: {
              id: true,
              userId: true,
              employeeCode: true,
              probationStatus: true,
              probationStartDate: true,
              probationEndDate: true,
              probationConfirmedAt: true,
            },
          },
        },
      })

      if (!request) throw new ApiError(404, 'Probation request not found')
      if (request.status !== PROBATION_ACTION_STATUS.PENDING_SA) {
        throw new ApiError(409, 'Probation request has already been processed')
      }
      if (
        auth.userId === request.employee.userId ||
        auth.employeeId === request.employee.id ||
        auth.userId === request.requestedById
      ) {
        throw new ApiError(403, 'Forbidden: self-approval is not allowed')
      }

      const nextStatus =
        body.decision === 'APPROVE'
          ? PROBATION_ACTION_STATUS.APPROVED
          : PROBATION_ACTION_STATUS.REJECTED

      // Conditional concurrency guard
      const claimed = await tx.probationActionRequest.updateMany({
        where: {
          id: request.id,
          status: PROBATION_ACTION_STATUS.PENDING_SA,
        },
        data: {
          status: nextStatus,
          reviewedById: auth.userId,
          reviewedAt: new Date(),
          decisionReason: body.decisionReason ?? null,
        },
      })
      if (claimed.count !== 1) {
        throw new ApiError(409, 'Probation request was already updated concurrently')
      }

      let scheduled = false
      if (body.decision === 'APPROVE') {
        const effIso = toIsoDateOnly(request.effectiveDate) ?? todayISO()
        const isFuture = isFutureEffectiveDate(effIso, todayISO())
        const targetProbationStatus =
          request.requestType === 'CONFIRMATION'
            ? PROBATION_STATUS.CONFIRMED
            : PROBATION_STATUS.EXTENDED
        const nextEndDate =
          request.requestType === 'EXTENSION'
            ? toIsoDateOnly(request.proposedEndDate)
            : toIsoDateOnly(request.employee.probationEndDate)
        const nextConfirmedAt =
          request.requestType === 'CONFIRMATION'
            ? toIsoDateOnly(request.proposedConfirmedAt)
            : null

        if (isFuture) {
          scheduled = true
          await tx.employmentChangeRecord.create({
            data: {
              employeeId: request.employee.id,
              companyId: null,
              assignmentId: null,
              changeType:
                request.requestType === 'CONFIRMATION'
                  ? 'PROBATION_CONFIRMATION'
                  : 'PROBATION_EXTENSION',
              previousValue: {
                probationStatus: request.employee.probationStatus,
                probationStartDate: toIsoDateOnly(request.employee.probationStartDate),
                probationEndDate: toIsoDateOnly(request.employee.probationEndDate),
                probationConfirmedAt: toIsoDateOnly(request.employee.probationConfirmedAt),
              },
              newValue: {
                probationStatus: targetProbationStatus,
                probationStartDate: toIsoDateOnly(request.employee.probationStartDate),
                probationEndDate: nextEndDate,
                probationConfirmedAt: nextConfirmedAt,
                probationNotes: request.notes ?? null,
                approvedProbationRequestId: request.id,
              },
              effectiveDate: request.effectiveDate,
              appliedAt: null,
              reason: request.reason,
              actorUserId: auth.userId,
            },
          })
        } else {
          await applyProbationImmediate(tx, {
            employeeId: request.employee.id,
            probationStatus: targetProbationStatus,
            probationStartDate: toIsoDateOnly(request.employee.probationStartDate),
            probationEndDate: nextEndDate,
            probationConfirmedAt: nextConfirmedAt,
            probationNotes: request.notes ?? null,
            effectiveDateObj: request.effectiveDate,
            reason: request.reason,
            actorUserId: auth.userId,
          })
        }
      }

      await logAudit(
        tx,
        auth.userId,
        body.decision === 'APPROVE'
          ? AUDIT_ACTIONS.PROBATION_REQUEST_APPROVE
          : AUDIT_ACTIONS.PROBATION_REQUEST_REJECT,
        'ProbationActionRequest',
        request.id,
        {
          employeeId: request.employee.id,
          requestType: request.requestType,
          decision: body.decision,
          scheduled,
        }
      )

      await notifyLifecycleUsers(
        tx,
        [request.requestedById, request.employee.userId],
        `Probation ${request.requestType.toLowerCase()} ${body.decision === 'APPROVE' ? 'approved' : 'rejected'}`,
        `${request.employee.employeeCode}: decision recorded by Super Admin`,
        `/employees/${request.employee.id}?tab=lifecycle`
      )

      return { id: request.id, status: nextStatus, scheduled }
    })

    return Response.json({ ok: true, data: result })
  })
}
