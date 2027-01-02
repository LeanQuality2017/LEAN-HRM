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
  RESIGNATION_STATUS,
  ROLES,
  todayISO,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { parseIsoDateStrict } from '@/lib/employees/employment-policy'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import {
  extractCompanyIds,
  isFutureExitDate,
  resignationActionSchema,
} from '@/lib/employees/lifecycle-policy'
import {
  findActiveSuperAdminUserIds,
  lockEmployeeLifecycle,
  notifyLifecycleUsers,
} from '@/lib/employees/lifecycle-service'
import { handleBackdatedExitPayrollImpact } from '@/lib/payroll/backdated-exit'

// PATCH /api/employees/[id]/lifecycle/resignations/[requestId]
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; requestId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id, requestId } = await context.params
    const body = validateBody(resignationActionSchema, await req.json())

    const administeredIds =
      auth.role === ROLES.EMPLOYEE ? [] : await getAdministeredCompanyIds(auth)

    const result = await db.$transaction(async (tx) => {
      await lockEmployeeLifecycle(tx, id)

      const request = await tx.employeeResignationRequest.findFirst({
        where: { id: requestId, employeeId: id },
        select: {
          id: true,
          employeeId: true,
          companyIds: true,
          status: true,
          resignationDate: true,
          reason: true,
          submittedById: true,
          hrReviewedAt: true,
          withdrawalPreviousStatus: true,
          employee: {
            select: {
              id: true,
              userId: true,
              employeeCode: true,
            },
          },
          exitRecord: {
            select: { id: true, status: true, appliedAt: true, companyIds: true },
          },
        },
      })
      if (!request) throw new ApiError(404, 'Resignation request not found')

      const reqCompanyIds = extractCompanyIds(request.companyIds)
      const isSelf =
        auth.userId === request.employee.userId || auth.employeeId === request.employee.id
      const coversAllCompanies =
        auth.role === ROLES.SUPER_ADMIN ||
        canAdminFullyScopeEmployee(administeredIds, reqCompanyIds)

      if (body.action === 'HR_REVIEW') {
        if (isSelf || auth.role !== ROLES.HR || !coversAllCompanies) {
          throw new ApiError(403, 'Forbidden: only authorized HR can perform HR review')
        }
        if (request.status !== RESIGNATION_STATUS.PENDING_HR) {
          throw new ApiError(409, 'Resignation request is not awaiting HR review')
        }

        const updated = await tx.employeeResignationRequest.updateMany({
          where: { id: request.id, status: RESIGNATION_STATUS.PENDING_HR },
          data: {
            status: RESIGNATION_STATUS.PENDING_SA,
            hrReviewerId: auth.userId,
            hrReviewedAt: new Date(),
            hrRecommendation: body.recommendation,
            hrComments: body.comments,
          },
        })
        if (updated.count !== 1) {
          throw new ApiError(409, 'Resignation request was already reviewed concurrently')
        }

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.RESIGNATION_HR_REVIEW,
          'EmployeeResignationRequest',
          request.id,
          { employeeId: request.employee.id, recommendation: body.recommendation }
        )

        const saIds = await findActiveSuperAdminUserIds(tx)
        await notifyLifecycleUsers(
          tx,
          saIds.filter((uid) => uid !== auth.userId),
          'Resignation reviewed by HR',
          `${request.employee.employeeCode}: pending Super Admin decision`,
          `/employees/${request.employee.id}?tab=lifecycle`
        )

        return { id: request.id, status: RESIGNATION_STATUS.PENDING_SA }
      }

      if (body.action === 'SA_APPROVE') {
        if (auth.role !== ROLES.SUPER_ADMIN || isSelf) {
          throw new ApiError(403, 'Forbidden: only Super Admin can approve resignations')
        }
        if (request.status !== RESIGNATION_STATUS.PENDING_SA) {
          throw new ApiError(
            409,
            'Resignation requires completed HR review before Super Admin approval'
          )
        }
        const approvedLwdObj = parseIsoDateStrict(body.approvedLastWorkingDate)!
        if (approvedLwdObj.getTime() < request.resignationDate.getTime()) {
          throw new ApiError(400, 'Approved last working date cannot be earlier than resignation date')
        }

        const claimed = await tx.employeeResignationRequest.updateMany({
          where: {
            id: request.id,
            status: RESIGNATION_STATUS.PENDING_SA,
          },
          data: {
            status: RESIGNATION_STATUS.APPROVED,
            saApproverId: auth.userId,
            saApprovedAt: new Date(),
            saDecisionReason: body.decisionReason ?? null,
            approvedLastWorkingDate: approvedLwdObj,
            noticeShortfallDays: body.noticeShortfallDays ?? null,
            noticeBuyoutRequested: body.noticeBuyoutRequested,
          },
        })
        if (claimed.count !== 1) {
          throw new ApiError(409, 'Resignation request was already updated concurrently')
        }

        const isFuture = isFutureExitDate(body.approvedLastWorkingDate, todayISO())
        const exitRecord = await tx.employeeExitRecord.create({
          data: {
            employeeId: request.employee.id,
            resignationRequestId: request.id,
            exitType: EXIT_TYPE.RESIGNATION,
            status: isFuture ? EXIT_STATUS.SCHEDULED : EXIT_STATUS.IN_CLEARANCE,
            companyIds: reqCompanyIds,
            effectiveDate: approvedLwdObj,
            appliedAt: null,
            reason: request.reason,
            createdById: auth.userId,
          },
          select: { id: true, status: true },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.RESIGNATION_APPROVE,
          'EmployeeResignationRequest',
          request.id,
          {
            employeeId: request.employee.id,
            approvedLastWorkingDate: body.approvedLastWorkingDate,
            scheduled: isFuture,
            exitRecordId: exitRecord.id,
          }
        )

        await notifyLifecycleUsers(
          tx,
          [request.employee.userId],
          'Resignation approved',
          `Approved last working date: ${body.approvedLastWorkingDate}`,
          `/profile?tab=lifecycle`
        )

        return { id: request.id, status: RESIGNATION_STATUS.APPROVED, exitRecordId: exitRecord.id }
      }

      if (body.action === 'SA_REJECT') {
        if (auth.role !== ROLES.SUPER_ADMIN || isSelf) {
          throw new ApiError(403, 'Forbidden: only Super Admin can reject resignations')
        }
        if (request.status !== RESIGNATION_STATUS.PENDING_SA) {
          throw new ApiError(
            409,
            'Resignation requires completed HR review before Super Admin decision'
          )
        }

        const claimed = await tx.employeeResignationRequest.updateMany({
          where: {
            id: request.id,
            status: RESIGNATION_STATUS.PENDING_SA,
          },
          data: {
            status: RESIGNATION_STATUS.REJECTED,
            saApproverId: auth.userId,
            saApprovedAt: new Date(),
            saDecisionReason: body.decisionReason,
          },
        })
        if (claimed.count !== 1) {
          throw new ApiError(409, 'Resignation request was already updated concurrently')
        }

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.RESIGNATION_REJECT,
          'EmployeeResignationRequest',
          request.id,
          { employeeId: request.employee.id }
        )

        await notifyLifecycleUsers(
          tx,
          [request.employee.userId],
          'Resignation rejected',
          'Your resignation request was rejected. View details in Lifecycle.',
          `/profile?tab=lifecycle`
        )

        return { id: request.id, status: RESIGNATION_STATUS.REJECTED }
      }

      if (body.action === 'REQUEST_WITHDRAWAL') {
        if (!isSelf) {
          throw new ApiError(403, 'Forbidden: only the employee can request withdrawal')
        }
        if (
          request.status !== RESIGNATION_STATUS.PENDING_HR &&
          request.status !== RESIGNATION_STATUS.PENDING_SA &&
          request.status !== RESIGNATION_STATUS.APPROVED
        ) {
          throw new ApiError(409, 'Withdrawal cannot be requested in current status')
        }
        if (request.exitRecord?.status === EXIT_STATUS.COMPLETED) {
          throw new ApiError(409, 'Cannot withdraw a resignation after exit is completed')
        }

        const claimed = await tx.employeeResignationRequest.updateMany({
          where: {
            id: request.id,
            status: request.status,
          },
          data: {
            status: RESIGNATION_STATUS.WITHDRAWAL_REQUESTED,
            withdrawalPreviousStatus: request.status,
            withdrawalReason: body.withdrawalReason,
            withdrawalRequestedAt: new Date(),
            withdrawalRequestedById: auth.userId,
          },
        })
        if (claimed.count !== 1) {
          throw new ApiError(409, 'Resignation request was already updated concurrently')
        }

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.RESIGNATION_WITHDRAWAL_REQUEST,
          'EmployeeResignationRequest',
          request.id,
          { employeeId: request.employee.id }
        )

        const saIds = await findActiveSuperAdminUserIds(tx)
        await notifyLifecycleUsers(
          tx,
          saIds,
          'Resignation withdrawal requested',
          `${request.employee.employeeCode}: pending Super Admin review`,
          `/employees/${request.employee.id}?tab=lifecycle`
        )

        return { id: request.id, status: RESIGNATION_STATUS.WITHDRAWAL_REQUESTED }
      }

      if (body.action === 'DECIDE_WITHDRAWAL') {
        if (auth.role !== ROLES.SUPER_ADMIN || isSelf) {
          throw new ApiError(403, 'Forbidden: only Super Admin can decide withdrawal requests')
        }
        if (request.status !== RESIGNATION_STATUS.WITHDRAWAL_REQUESTED) {
          throw new ApiError(409, 'No pending withdrawal request found')
        }

        const restoredStatus =
          request.withdrawalPreviousStatus &&
          (request.withdrawalPreviousStatus === RESIGNATION_STATUS.PENDING_HR ||
            request.withdrawalPreviousStatus === RESIGNATION_STATUS.PENDING_SA ||
            request.withdrawalPreviousStatus === RESIGNATION_STATUS.APPROVED)
            ? request.withdrawalPreviousStatus
            : request.exitRecord
              ? RESIGNATION_STATUS.APPROVED
              : request.hrReviewedAt
                ? RESIGNATION_STATUS.PENDING_SA
                : RESIGNATION_STATUS.PENDING_HR

        const nextStatus =
          body.decision === 'APPROVE' ? RESIGNATION_STATUS.WITHDRAWN : restoredStatus

        const claimed = await tx.employeeResignationRequest.updateMany({
          where: { id: request.id, status: RESIGNATION_STATUS.WITHDRAWAL_REQUESTED },
          data: {
            status: nextStatus,
            withdrawalDecidedById: auth.userId,
            withdrawalDecidedAt: new Date(),
            withdrawalDecisionReason: body.decisionReason,
          },
        })
        if (claimed.count !== 1) {
          throw new ApiError(409, 'Withdrawal request was already decided concurrently')
        }

        if (body.decision === 'APPROVE' && request.exitRecord && !request.exitRecord.appliedAt) {
          await tx.employeeExitRecord.update({
            where: { id: request.exitRecord.id },
            data: { status: EXIT_STATUS.CANCELLED },
          })
        }

        await logAudit(
          tx,
          auth.userId,
          body.decision === 'APPROVE'
            ? AUDIT_ACTIONS.RESIGNATION_WITHDRAWAL_APPROVE
            : AUDIT_ACTIONS.RESIGNATION_WITHDRAWAL_REJECT,
          'EmployeeResignationRequest',
          request.id,
          { employeeId: request.employee.id, decision: body.decision }
        )

        await notifyLifecycleUsers(
          tx,
          [request.employee.userId],
          `Withdrawal request ${body.decision === 'APPROVE' ? 'approved' : 'rejected'}`,
          'View updated resignation status in Lifecycle.',
          `/profile?tab=lifecycle`
        )

        return { id: request.id, status: nextStatus }
      }

      // RECORD_ACTUAL_LWD
      if (isSelf || !HR_ROLES.includes(auth.role) || !coversAllCompanies) {
        throw new ApiError(403, 'Forbidden: cannot record actual last working date')
      }
      const actualLwdObj = parseIsoDateStrict(body.actualLastWorkingDate)!
      if (actualLwdObj.getTime() < request.resignationDate.getTime()) {
        throw new ApiError(400, 'Actual last working date cannot be earlier than resignation date')
      }

      await tx.employeeResignationRequest.update({
        where: { id: request.id },
        data: { actualLastWorkingDate: actualLwdObj },
      })
      if (request.exitRecord) {
        await tx.employeeExitRecord.update({
          where: { id: request.exitRecord.id },
          data: { actualLastWorkingDate: actualLwdObj },
        })
        if (request.exitRecord.status === EXIT_STATUS.COMPLETED) {
          const exitCompanyIds = extractCompanyIds(request.exitRecord.companyIds)
          await handleBackdatedExitPayrollImpact(tx, {
            employeeId: request.employee.id,
            companyIds: exitCompanyIds.length > 0 ? exitCompanyIds : reqCompanyIds,
            exitDate: actualLwdObj,
            actorUserId: auth.userId,
            trigger: 'RECORD_ACTUAL_LWD',
          })
        }
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.RESIGNATION_ACTUAL_LWD_UPDATE,
        'EmployeeResignationRequest',
        request.id,
        {
          employeeId: request.employee.id,
          actualLastWorkingDate: body.actualLastWorkingDate,
        }
      )

      return { id: request.id, actualLastWorkingDate: body.actualLastWorkingDate }
    })

    return Response.json({ ok: true, data: result })
  })
}
