import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import {
  ADMIN_ROLES,
  AUDIT_ACTIONS,
  LEAVE_CANCELLATION_STATUS,
  LEAVE_STATUS,
  ROLES,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, leaveCancelRequestSchema, leaveCancelReviewSchema } from '@/lib/validation'
import { assertAttendanceNotLocked, lockPayrollRunForDate } from '@/lib/attendance/lock'
import { formatLeaveDays } from '@/lib/leave'
import { executeApprovedLeaveCancellationReconciliation } from '@/lib/leave/cancellation-runner'
import { dateKeyToUtcDate, DEFAULT_TIMEZONE, normalizeDateKey } from '@/lib/shared/timezone'

// POST /api/leaves/:id/cancel - Employee cancels PENDING leave or requests cancellation of APPROVED leave
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const body = validateBody(leaveCancelRequestSchema, await req.json())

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

    const isOwner = leave.employee.userId === auth.userId && !isOwnerRole(auth.role)
    const leaveCompanyId =
      leave.leaveType.companyId ?? leave.employee.assignments[0]?.companyId
    if (!leaveCompanyId) {
      throw new ApiError(400, 'Leave company could not be resolved')
    }

    if (!isOwner) {
      if (!ADMIN_ROLES.includes(auth.role)) {
        throw new ApiError(403, 'Forbidden: you can only cancel your own leave requests')
      }
      const administeredIds = await getAdministeredCompanyIds(auth)
      assertCompanyInScope(leaveCompanyId, administeredIds)
    }

    const updated = await db.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        const lockKey = `leave_emp_${leave.employeeId}_${leaveCompanyId}`
        await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`
      }

      const freshLeave = await tx.leaveRequest.findUnique({
        where: { id },
        include: {
          leaveType: { select: { name: true, isUnpaid: true, companyId: true } },
        },
      })
      if (!freshLeave) throw new ApiError(404, 'Leave not found')

      if (freshLeave.status === LEAVE_STATUS.PENDING) {
        const now = new Date()
        const rec = await tx.leaveRequest.update({
          where: { id },
          data: {
            status: LEAVE_STATUS.CANCELLED,
            cancellationStatus: LEAVE_CANCELLATION_STATUS.CANCELLED,
            cancellationReason: body.reason,
            cancellationRequestedAt: now,
            cancellationReviewedById: auth.userId,
            cancellationReviewedAt: now,
          },
        })

        await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_CANCEL, 'LeaveRequest', id, {
          employeeId: freshLeave.employeeId,
          companyId: leaveCompanyId,
          previousStatus: LEAVE_STATUS.PENDING,
          reason: body.reason,
        })

        return rec
      }

      if (freshLeave.status === LEAVE_STATUS.APPROVED) {
        if (freshLeave.cancellationStatus === LEAVE_CANCELLATION_STATUS.PENDING_CANCEL) {
          throw new ApiError(409, 'Cancellation request is already pending review')
        }

        const company = await tx.company.findUnique({
          where: { id: leaveCompanyId },
          select: { timezone: true },
        })
        const tz = company?.timezone || DEFAULT_TIMEZONE

        for (
          let d = new Date(freshLeave.startDate);
          d <= new Date(freshLeave.endDate);
          d = new Date(d.getTime() + 86400000)
        ) {
          const day = dateKeyToUtcDate(normalizeDateKey(d, tz))
          await lockPayrollRunForDate(tx, leaveCompanyId, day)
          await assertAttendanceNotLocked(leaveCompanyId, day, tx)
        }

        const now = new Date()
        const rec = await tx.leaveRequest.update({
          where: { id },
          data: {
            cancellationStatus: LEAVE_CANCELLATION_STATUS.PENDING_CANCEL,
            cancellationReason: body.reason,
            cancellationRequestedAt: now,
          },
        })

        await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_CANCEL_REQUEST, 'LeaveRequest', id, {
          employeeId: freshLeave.employeeId,
          companyId: leaveCompanyId,
          reason: body.reason,
        })

        return rec
      }

      throw new ApiError(400, 'Leave requests in terminal status cannot be cancelled')
    })

    return Response.json({
      ok: true,
      data: {
        ...updated,
        deductibleDays: formatLeaveDays(updated.deductibleDays),
        sandwichDays: formatLeaveDays(updated.sandwichDays),
        lopSandwichDays: formatLeaveDays(updated.lopSandwichDays),
      },
    })
  })
}

// PATCH /api/leaves/:id/cancel - Authorized reviewer approves or rejects APPROVED leave cancellation
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const body = validateBody(leaveCancelReviewSchema, await req.json())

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

    if (leave.employee.userId === auth.userId) {
      throw new ApiError(403, 'Employees cannot approve their own cancellation request')
    }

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

    const requesterRole = leave.employee.user?.role ?? ROLES.EMPLOYEE
    if (requesterRole === ROLES.COMPANY_ADMIN || requesterRole === ROLES.SUPER_ADMIN) {
      if (auth.role !== ROLES.SUPER_ADMIN) {
        throw new ApiError(
          403,
          'Forbidden: Company Admin and Super Admin leave cancellations can only be reviewed by Super Admin'
        )
      }
    }

    const updated = await db.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        const lockKey = `leave_emp_${leave.employeeId}_${leaveCompanyId}`
        await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`
      }

      const freshLeave = await tx.leaveRequest.findUnique({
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
      if (!freshLeave) throw new ApiError(404, 'Leave not found')

      if (
        freshLeave.status !== LEAVE_STATUS.APPROVED ||
        freshLeave.cancellationStatus !== LEAVE_CANCELLATION_STATUS.PENDING_CANCEL
      ) {
        throw new ApiError(409, 'Already processed')
      }

      const now = new Date()

      if (body.action === 'REJECT') {
        const rec = await tx.leaveRequest.update({
          where: { id },
          data: {
            cancellationStatus: LEAVE_CANCELLATION_STATUS.REJECTED_CANCEL,
            cancellationReviewedById: auth.userId,
            cancellationReviewedAt: now,
            cancellationReviewComment: body.comment ?? null,
          },
        })

        await tx.notification.create({
          data: {
            userId: freshLeave.employee.userId,
            title: 'Leave cancellation rejected',
            message: body.comment || 'Your leave cancellation request was rejected.',
            link: '/leaves',
          },
        })

        await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_CANCEL_REJECT, 'LeaveRequest', id, {
          employeeId: freshLeave.employeeId,
          companyId: leaveCompanyId,
        })

        return rec
      }

      const company = await tx.company.findUnique({
        where: { id: leaveCompanyId },
        select: { timezone: true },
      })
      const tz = company?.timezone || DEFAULT_TIMEZONE

      for (
        let d = new Date(freshLeave.startDate);
        d <= new Date(freshLeave.endDate);
        d = new Date(d.getTime() + 86400000)
      ) {
        const day = dateKeyToUtcDate(normalizeDateKey(d, tz))
        await lockPayrollRunForDate(tx, leaveCompanyId, day)
        await assertAttendanceNotLocked(leaveCompanyId, day, tx)
      }

      await tx.leaveRequest.update({
        where: { id },
        data: {
          status: LEAVE_STATUS.CANCELLED,
          cancellationStatus: LEAVE_CANCELLATION_STATUS.CANCELLED,
          cancellationReviewedById: auth.userId,
          cancellationReviewedAt: now,
          cancellationReviewComment: body.comment ?? null,
          reviewedById: auth.userId,
          reviewedAt: now,
        },
      })

      await executeApprovedLeaveCancellationReconciliation(tx, {
        freshLeave,
        leaveCompanyId,
        timeZone: tz,
        actorUserId: auth.userId,
      })

      await tx.notification.create({
        data: {
          userId: freshLeave.employee.userId,
          title: 'Leave cancellation approved',
          message: `Your leave cancellation (${formatLeaveDays(freshLeave.deductibleDays)} day(s)) was approved.`,
          link: '/leaves',
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_CANCEL_APPROVE, 'LeaveRequest', id, {
        employeeId: freshLeave.employeeId,
        companyId: leaveCompanyId,
        refundedDeductibleDays: formatLeaveDays(freshLeave.deductibleDays),
      })

      return tx.leaveRequest.findUniqueOrThrow({ where: { id } })
    })

    return Response.json({
      ok: true,
      data: {
        ...updated,
        deductibleDays: formatLeaveDays(updated.deductibleDays),
        sandwichDays: formatLeaveDays(updated.sandwichDays),
        lopSandwichDays: formatLeaveDays(updated.lopSandwichDays),
      },
    })
  })
}
