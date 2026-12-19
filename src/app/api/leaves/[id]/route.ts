import { db } from '@/lib/db'
import { Prisma } from '@prisma/client'
import { requireAuth, handle, ApiError, getScopedCompanyIds } from '@/lib/api-auth'
import { ADMIN_ROLES, LEAVE_STATUS, ATTENDANCE_STATUS, AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, leavePatchSchema } from '@/lib/validation'
import { sendLeaveStatusEmail } from '@/lib/mail'
import {
  computeAvailableBalance,
  assertCanApply,
  getLeaveYear,
  getLeaveYearBoundaries,
  LeaveBalanceError,
} from '@/lib/leave'
import { resolveAttendanceCompanyId } from '@/lib/attendance'
import { assertAttendanceNotLocked } from '@/lib/attendance/lock'
import { normalizeDateKey, dateKeyToUtcDate, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'

// PATCH /api/leaves/:id - approve/reject/cancel (COMPANY_ADMIN or SUPER_ADMIN only; HR cannot approve/reject)
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')
    const body = validateBody(leavePatchSchema, await req.json())
    const status = body.status

    const leave = await db.leaveRequest.findUnique({
      where: { id },
      include: {
        employee: {
          include: {
            assignments: true,
            user: { select: { name: true, email: true, role: true } },
          },
        },
        leaveType: { select: { name: true, isUnpaid: true, companyId: true } },
      },
    })
    if (!leave) throw new ApiError(404, 'Leave not found')

    // State transition check:
    // PENDING can move to APPROVED, REJECTED, CANCELLED
    // APPROVED can move to REJECTED, CANCELLED
    // Terminal states (REJECTED, CANCELLED) cannot be modified
    if (leave.status !== LEAVE_STATUS.PENDING && leave.status !== LEAVE_STATUS.APPROVED) {
      throw new ApiError(400, 'Leave requests in terminal status (REJECTED/CANCELLED) cannot be modified')
    }
    if (leave.status === LEAVE_STATUS.APPROVED && status === LEAVE_STATUS.APPROVED) {
      throw new ApiError(400, 'Leave request is already approved')
    }

    // Employee cannot review/approve own leave request
    if (leave.employee.userId === auth.userId) {
      throw new ApiError(403, 'Employees cannot approve their own leave request')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    if (scopedIds) {
      const inScope = leave.employee.assignments.some((a) => scopedIds.includes(a.companyId))
      if (!inScope) {
        throw new ApiError(403, 'Forbidden: leave request out of scope')
      }
    }

    // Role-based leave approval routing (owner-confirmed policy):
    // - COMPANY_ADMIN and SUPER_ADMIN requests -> SUPER_ADMIN only
    // - EMPLOYEE, and HR requests -> assigned company COMPANY_ADMIN or SUPER_ADMIN
    // - HR may never independently approve or reject leave requests
    const requesterRole = leave.employee.user?.role ?? ROLES.EMPLOYEE
    if (requesterRole === ROLES.COMPANY_ADMIN || requesterRole === ROLES.SUPER_ADMIN) {
      if (auth.role !== ROLES.SUPER_ADMIN) {
        throw new ApiError(403, 'Forbidden: Company Admin and Super Admin leave requests can only be reviewed by Super Admin')
      }
    } else if (auth.role !== ROLES.COMPANY_ADMIN && auth.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, 'Forbidden: only Company Admin or Super Admin can review leave requests')
    }

    const updated = await db.$transaction(async (tx) => {
      const year = getLeaveYear(leave.startDate)
      const { yearStart, yearEnd } = getLeaveYearBoundaries(year)
      const isUnpaid = leave.leaveType?.isUnpaid ?? false

      // Conditional update guard: Prevents race conditions by ensuring the record is still in expected status
      const expectedStatus = status === LEAVE_STATUS.APPROVED ? LEAVE_STATUS.PENDING : leave.status

      const updateRes = await tx.leaveRequest.updateMany({
        where: { id, status: expectedStatus },
        data: {
          status,
          reviewComment: body.comment ?? null,
          reviewedById: auth.userId,
          reviewedAt: new Date(),
        },
      })

      if (updateRes.count === 0) {
        throw new ApiError(409, 'Already processed')
      }

      // Resolve company assignment: use leave type's company if employee assigned to it, else primary/earliest
      let attendanceCompanyId: string
      try {
        attendanceCompanyId = await resolveAttendanceCompanyId(
          leave.employeeId,
          leave.leaveType?.companyId,
          tx
        )
      } catch (err) {
        console.error(
          `[attendance-scope] Failed to resolve company for leave approval: leaveId=${id}, employeeId=${leave.employeeId}`,
          err
        )
        if (err instanceof ApiError) throw err
        throw new ApiError(400, err instanceof Error ? err.message : 'No company assignment found')
      }

      const leaveStart = new Date(leave.startDate)
      const leaveEnd = new Date(leave.endDate)

      const company = await tx.company.findUnique({
        where: { id: attendanceCompanyId },
        select: { timezone: true },
      })
      const timeZone = company?.timezone || DEFAULT_TIMEZONE

      // Lock coverage: verify dates are not inside a locked payroll month
      if (
        status === LEAVE_STATUS.APPROVED ||
        ((status === LEAVE_STATUS.REJECTED || status === LEAVE_STATUS.CANCELLED) &&
          expectedStatus === LEAVE_STATUS.APPROVED)
      ) {
        for (let d = new Date(leaveStart); d <= leaveEnd; d = new Date(d.getTime() + 86400000)) {
          const day = dateKeyToUtcDate(normalizeDateKey(d, timeZone))
          try {
            await assertAttendanceNotLocked(attendanceCompanyId, day, tx)
          } catch (err) {
            if (err instanceof ApiError && err.status === 409) {
              throw new ApiError(
                409,
                'Cannot process leave: attendance for this pay period is locked by a processed payroll run. Please ask Super Admin to revert the payroll run first.'
              )
            }
            throw err
          }
        }
      }

      // 1. Balance management (only performed after atomic state transition succeeds)
      if (status === LEAVE_STATUS.APPROVED) {
        if (!isUnpaid) {
          const leaveBalance = await tx.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: leave.employeeId,
                leaveTypeId: leave.leaveTypeId,
                year,
              },
            },
          })

          // Calculate remaining pending requests excluding this request
          const otherPendingRequests = await tx.leaveRequest.findMany({
            where: {
              id: { not: leave.id },
              employeeId: leave.employeeId,
              leaveTypeId: leave.leaveTypeId,
              status: LEAVE_STATUS.PENDING,
              startDate: { gte: yearStart, lte: yearEnd },
            },
            select: { days: true },
          })
          const otherPendingDays = otherPendingRequests.reduce(
            (sum, r) => sum.add(new Prisma.Decimal(r.days.toString())),
            new Prisma.Decimal('0.00')
          )

          const available = computeAvailableBalance({
            credited: leaveBalance?.credited ?? 0,
            carriedForward: leaveBalance?.carriedForward ?? 0,
            used: leaveBalance?.used ?? 0,
            pending: otherPendingDays,
          }).available

          try {
            assertCanApply({
              available,
              requestedDays: leave.days,
              isUnpaid,
            })
          } catch (err) {
            if (err instanceof LeaveBalanceError) {
              throw new ApiError(400, err.message)
            }
            throw err
          }

          const incDays = new Prisma.Decimal(leave.days.toString())
          if (leaveBalance) {
            const minRequiredRemaining = incDays.add(otherPendingDays)
            const updatedCount = await tx.$executeRaw`
              UPDATE "LeaveBalance"
              SET "used" = "used" + ${incDays}
              WHERE "id" = ${leaveBalance.id}
                AND ("credited" + "carriedForward" - "lapsed") - "used" >= ${minRequiredRemaining}
            `
            if (updatedCount === 0) {
              throw new ApiError(400, 'Insufficient leave balance')
            }
          } else {
            await tx.leaveBalance.create({
              data: {
                employeeId: leave.employeeId,
                leaveTypeId: leave.leaveTypeId,
                year,
                credited: new Prisma.Decimal('0.00'),
                used: incDays,
              },
            })
          }
        }
      } else if (
        (status === LEAVE_STATUS.REJECTED || status === LEAVE_STATUS.CANCELLED) &&
        expectedStatus === LEAVE_STATUS.APPROVED
      ) {
        // Decrement used when previously approved request is rejected or cancelled, floored at 0 via atomic SQL GREATEST
        if (!isUnpaid) {
          const leaveBalance = await tx.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: leave.employeeId,
                leaveTypeId: leave.leaveTypeId,
                year,
              },
            },
          })
          if (leaveBalance) {
            const decDays = new Prisma.Decimal(leave.days.toString())
            await tx.$executeRaw`
              UPDATE "LeaveBalance"
              SET "used" = GREATEST("used" - ${decDays}, 0)
              WHERE "id" = ${leaveBalance.id}
            `
          }
        }

        // C3: Remove the LEAVE attendance rows that leave created (only rows with status LEAVE and no punch data)
        for (let d = new Date(leaveStart); d <= leaveEnd; d = new Date(d.getTime() + 86400000)) {
          const day = dateKeyToUtcDate(normalizeDateKey(d, timeZone))
          await tx.attendance.deleteMany({
            where: {
              employeeId: leave.employeeId,
              companyId: attendanceCompanyId,
              date: day,
              status: ATTENDANCE_STATUS.LEAVE,
              checkIn: null,
              checkOut: null,
            },
          })
        }
      }

      const rec = await tx.leaveRequest.findUnique({ where: { id } })

      // On approval, mark attendance as LEAVE for the date range
      if (status === LEAVE_STATUS.APPROVED) {
        for (let d = new Date(leaveStart); d <= leaveEnd; d = new Date(d.getTime() + 86400000)) {
          const day = dateKeyToUtcDate(normalizeDateKey(d, timeZone))
          const existing = await tx.attendance.findUnique({
            where: {
              employeeId_companyId_date: {
                employeeId: leave.employeeId,
                companyId: attendanceCompanyId,
                date: day,
              },
            },
          })
          if (existing) {
            await tx.attendance.update({
              where: {
                employeeId_companyId_date: {
                  employeeId: leave.employeeId,
                  companyId: attendanceCompanyId,
                  date: day,
                },
              },
              data: { status: ATTENDANCE_STATUS.LEAVE, note: 'Approved leave' },
            })
          } else {
            await tx.attendance.create({
              data: {
                employeeId: leave.employeeId,
                companyId: attendanceCompanyId,
                date: day,
                status: ATTENDANCE_STATUS.LEAVE,
                source: 'MANUAL',
                note: 'Approved leave',
              },
            })
          }
        }
        await tx.notification.create({
          data: { userId: leave.employee.userId, title: 'Leave approved', message: `Your leave (${leave.days} day(s)) was approved.`, link: '/leaves' },
        })
      } else if (status === LEAVE_STATUS.REJECTED) {
        await tx.notification.create({
          data: { userId: leave.employee.userId, title: 'Leave rejected', message: body.comment || 'Your leave request was rejected.', link: '/leaves' },
        })
      }

      const auditAction = status === LEAVE_STATUS.APPROVED ? AUDIT_ACTIONS.LEAVE_APPROVE : AUDIT_ACTIONS.LEAVE_REJECT
      await logAudit(tx, auth.userId, auditAction, 'LeaveRequest', id, {
        days: leave.days,
        employeeId: leave.employeeId,
        status,
      })

      return rec
    })

    // Transactional email dispatch (no-op unless EMAIL_ENABLED=true)
    if (leave.employee.user?.email && (status === LEAVE_STATUS.APPROVED || status === LEAVE_STATUS.REJECTED)) {
      sendLeaveStatusEmail(leave.employee.user.email, {
        name: leave.employee.user.name || 'Employee',
        leaveType: leave.leaveType?.name || 'Leave',
        startDate: new Date(leave.startDate).toISOString().split('T')[0],
        endDate: new Date(leave.endDate).toISOString().split('T')[0],
        status,
        reviewerComment: body.comment,
      }).catch((err) => console.error('[EMAIL:LEAVE_STATUS_ERROR]', err))
    }

    return Response.json({ ok: true, data: updated })
  })
}
