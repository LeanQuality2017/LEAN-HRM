import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
  parseJsonBody,
} from '@/lib/api-auth'
import { ADMIN_ROLES, LEAVE_STATUS, ROLES } from '@/lib/constants'
import { validateBody, leavePatchSchema } from '@/lib/validation'
import { sendLeaveStatusEmail } from '@/lib/mail'
import { redactErrorForLog } from '@/lib/log-safe'
import { executeLeaveReviewTransition, formatLeaveDays } from '@/lib/leave'

// PATCH /api/leaves/:id - approve/reject/cancel (COMPANY_ADMIN or SUPER_ADMIN only; HR cannot approve/reject)
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')
    const body = validateBody(leavePatchSchema, await parseJsonBody(req))
    const status = body.status
    const cancelReason = (body.reason ?? body.comment ?? '').trim()
    if (status === LEAVE_STATUS.CANCELLED && cancelReason.length < 3) {
      throw new ApiError(400, 'Cancellation reason must be at least 3 characters')
    }

    const leave = await db.leaveRequest.findUnique({
      where: { id },
      include: {
        employee: {
          include: {
            assignments: { where: { isActive: true } },
            user: { select: { name: true, email: true, role: true } },
          },
        },
        leaveType: { select: { name: true, isUnpaid: true, companyId: true } },
      },
    })
    if (!leave) throw new ApiError(404, 'Leave not found')

    if (leave.status !== LEAVE_STATUS.PENDING && leave.status !== LEAVE_STATUS.APPROVED) {
      throw new ApiError(
        400,
        'Leave requests in terminal status (REJECTED/CANCELLED) cannot be modified'
      )
    }
    if (leave.status === LEAVE_STATUS.APPROVED && status === LEAVE_STATUS.APPROVED) {
      throw new ApiError(400, 'Leave request is already approved')
    }

    // Employee cannot review/approve own leave request
    if (leave.employee.userId === auth.userId) {
      throw new ApiError(403, 'Employees cannot approve their own leave request')
    }

    // Enforce authorization against the actual leave company AND active employee-company assignment
    const leaveCompanyId =
      leave.leaveType.companyId ?? leave.employee.assignments[0]?.companyId
    if (!leaveCompanyId) {
      throw new ApiError(400, 'Leave company could not be resolved')
    }
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(leaveCompanyId, administeredIds)

    const hasActiveAssignment = leave.employee.assignments.some(
      (a) => a.companyId === leaveCompanyId && a.isActive !== false
    )
    if (!hasActiveAssignment) {
      throw new ApiError(
        400,
        'Employee no longer has an active assignment in the leave request company'
      )
    }

    // Role-based leave approval routing
    const requesterRole = leave.employee.user?.role ?? ROLES.EMPLOYEE
    if (requesterRole === ROLES.COMPANY_ADMIN || requesterRole === ROLES.SUPER_ADMIN) {
      if (auth.role !== ROLES.SUPER_ADMIN) {
        throw new ApiError(
          403,
          'Forbidden: Company Admin and Super Admin leave requests can only be reviewed by Super Admin'
        )
      }
    } else if (auth.role !== ROLES.COMPANY_ADMIN && auth.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(
        403,
        'Forbidden: only Company Admin or Super Admin can review leave requests'
      )
    }

    const updated = await db.$transaction((tx) =>
      executeLeaveReviewTransition(tx, {
        leaveId: id,
        employeeId: leave.employeeId,
        leaveCompanyId,
        actorUserId: auth.userId,
        status,
        comment: body.comment,
        cancelReason,
        confirmRevisedDeduction: body.confirmRevisedDeduction,
        expectedBreakdownHash: body.expectedBreakdownHash,
      })
    )

    if (
      leave.employee.user?.email &&
      (status === LEAVE_STATUS.APPROVED || status === LEAVE_STATUS.REJECTED)
    ) {
      sendLeaveStatusEmail(leave.employee.user.email, {
        name: leave.employee.user.name || 'Employee',
        leaveType: leave.leaveType?.name || 'Leave',
        startDate: new Date(leave.startDate).toISOString().split('T')[0],
        endDate: new Date(leave.endDate).toISOString().split('T')[0],
        status,
        reviewerComment: body.comment,
      }).catch((err) => console.error('[EMAIL:LEAVE_STATUS_ERROR]', redactErrorForLog(err)))
    }

    return Response.json({
      ok: true,
      data: updated
        ? {
            ...updated,
            deductibleDays: formatLeaveDays(updated.deductibleDays),
            sandwichDays: formatLeaveDays(updated.sandwichDays),
            lopSandwichDays: formatLeaveDays(updated.lopSandwichDays),
          }
        : updated,
    })
  })
}
