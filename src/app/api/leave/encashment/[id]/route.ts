import { pendingEncashments } from '@/lib/leave/reservations-runner'
import { Prisma } from '@prisma/client'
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
  LEAVE_ACCRUAL_ENTRY_TYPE,
  LEAVE_ENCASHMENT_STATUS,
  LEAVE_STATUS,
  ROLES,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { assertAttendanceNotLocked } from '@/lib/attendance/lock'
import { validateBody, leaveEncashmentReviewSchema } from '@/lib/validation'
import {
  computeAvailableBalance,
  formatLeaveDays,
  getLeaveYearBoundaries,
  toDecimal,
} from '@/lib/leave'

// PATCH /api/leave/encashment/:id - approve or reject encashment request (COMPANY_ADMIN or SUPER_ADMIN)
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const body = validateBody(leaveEncashmentReviewSchema, await req.json())

    const existing = await db.leaveEncashmentRequest.findUnique({
      where: { id },
      include: {
        employee: {
          include: {
            assignments: { where: { isActive: true } },
            user: { select: { id: true, role: true } },
          },
        },
        leaveType: { select: { id: true, name: true, isUnpaid: true, isEncashable: true } },
      },
    })
    if (!existing) throw new ApiError(404, 'Encashment request not found')

    if (existing.employee.userId === auth.userId) {
      throw new ApiError(403, 'Employees cannot approve their own encashment request')
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(existing.companyId, administeredIds)

    const requesterRole = existing.employee.user?.role ?? ROLES.EMPLOYEE
    if (requesterRole === ROLES.COMPANY_ADMIN || requesterRole === ROLES.SUPER_ADMIN) {
      if (auth.role !== ROLES.SUPER_ADMIN) {
        throw new ApiError(
          403,
          'Forbidden: Company Admin and Super Admin encashment requests can only be reviewed by Super Admin'
        )
      }
    }

    const updated = await db.$transaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        const lockKey = `leave_emp_${existing.employeeId}_${existing.companyId}`
        await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`
      }

      const fresh = await tx.leaveEncashmentRequest.findUnique({
        where: { id },
        include: {
          company: { select: { id: true, isActive: true, timezone: true } },
          employee: {
            select: {
              id: true,
              userId: true,
              status: true,
              assignments: { where: { companyId: existing.companyId, isActive: true }, select: { id: true } },
            },
          },
          leaveType: { select: { id: true, name: true, isActive: true, isUnpaid: true, isEncashable: true } },
        },
      })
      if (!fresh) throw new ApiError(404, 'Encashment request not found')

      if (fresh.status !== LEAVE_ENCASHMENT_STATUS.PENDING) {
        throw new ApiError(409, 'Already processed')
      }

      if (fresh.employee.userId === auth.userId) {
        throw new ApiError(403, 'Employees cannot approve their own encashment request')
      }

      const freshAdministeredIds = await getAdministeredCompanyIds(auth)
      assertCompanyInScope(fresh.companyId, freshAdministeredIds)

      const now = new Date()

      if (body.action === 'REJECT') {
        const rec = await tx.leaveEncashmentRequest.update({
          where: { id },
          data: {
            status: LEAVE_ENCASHMENT_STATUS.REJECTED,
            reviewedById: auth.userId,
            reviewedAt: now,
            reviewComment: body.comment ?? null,
          },
        })

        await tx.notification.create({
          data: {
            userId: fresh.employee.userId,
            title: 'Leave encashment rejected',
            message: body.comment || 'Your leave encashment request was rejected.',
            link: '/leaves',
          },
        })

        await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_ENCASHMENT_REJECT, 'LeaveEncashmentRequest', id, {
          companyId: fresh.companyId,
          employeeId: fresh.employeeId,
          days: formatLeaveDays(fresh.days),
        })

        return rec
      }

      if (!fresh.company.isActive) {
        throw new ApiError(400, 'Company is inactive')
      }
      if (fresh.employee.status !== 'ACTIVE' || fresh.employee.assignments.length === 0) {
        throw new ApiError(400, 'Employee no longer has an active assignment in this company')
      }
      if (!fresh.leaveType.isActive || fresh.leaveType.isUnpaid || !fresh.leaveType.isEncashable) {
        throw new ApiError(400, 'Leave type is no longer eligible for encashment')
      }

      await assertAttendanceNotLocked(fresh.companyId, now, tx, fresh.company.timezone || undefined)

      const { yearStart, yearEnd } = getLeaveYearBoundaries(fresh.year)
      const [balance, pendingLeaves, reservations] = await Promise.all([
        tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: fresh.employeeId,
              leaveTypeId: fresh.leaveTypeId,
              year: fresh.year,
            },
          },
        }),
        tx.leaveRequest.findMany({
          where: {
            employeeId: fresh.employeeId,
            leaveTypeId: fresh.leaveTypeId,
            status: LEAVE_STATUS.PENDING,
            startDate: { gte: yearStart, lte: yearEnd },
          },
          select: { deductibleDays: true },
        }),
        pendingEncashments(tx, fresh.employeeId, fresh.year, {
          companyId: fresh.companyId, leaveTypeId: fresh.leaveTypeId, excludeId: fresh.id,
        }),
      ])

      const pendingDays = pendingLeaves.reduce(
        (sum, r) => sum.add(toDecimal(r.deductibleDays)),
        reservations.get(fresh.leaveTypeId) ?? new Prisma.Decimal(0)
      )
      const reqDays = toDecimal(fresh.days)

      const available = computeAvailableBalance({
        credited: balance?.credited ?? 0,
        carriedForward: balance?.carriedForward ?? 0,
        used: balance?.used ?? 0,
        encashed: balance?.encashed ?? 0,
        lapsed: balance?.lapsed ?? 0,
        pending: pendingDays,
      }).available

      if (!balance || reqDays.greaterThan(available)) {
        throw new ApiError(400, 'Insufficient leave balance for encashment')
      }

      const minRequiredRemaining = reqDays.add(pendingDays)
      const updatedCount = await tx.$executeRaw`
        UPDATE "LeaveBalance"
        SET "encashed" = "encashed" + ${reqDays}
        WHERE "id" = ${balance.id}
          AND ("credited" + "carriedForward" - "lapsed" - "used" - "encashed") >= ${minRequiredRemaining}
      `
      if (updatedCount === 0) {
        throw new ApiError(400, 'Insufficient leave balance for encashment')
      }

      const rec = await tx.leaveEncashmentRequest.update({
        where: { id },
        data: {
          status: LEAVE_ENCASHMENT_STATUS.APPROVED,
          reviewedById: auth.userId,
          reviewedAt: now,
          reviewComment: body.comment ?? null,
        },
      })

      await tx.leaveAccrualLedger.create({
        data: {
          companyId: fresh.companyId,
          employeeId: fresh.employeeId,
          leaveTypeId: fresh.leaveTypeId,
          year: fresh.year,
          month: now.getUTCMonth() + 1,
          entryType: LEAVE_ACCRUAL_ENTRY_TYPE.ENCASHMENT,
          deltaDays: reqDays.neg(),
          reason: `Encashment approved (${reqDays.toFixed(2)} day(s))`,
          actorUserId: auth.userId,
        },
      })

      await tx.notification.create({
        data: {
          userId: fresh.employee.userId,
          title: 'Leave encashment approved',
          message: `Your leave encashment (${reqDays.toFixed(2)} day(s)) was approved.`,
          link: '/leaves',
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_ENCASHMENT_APPROVE, 'LeaveEncashmentRequest', id, {
        companyId: fresh.companyId,
        employeeId: fresh.employeeId,
        leaveTypeId: fresh.leaveTypeId,
        days: reqDays.toFixed(2),
      })

      return rec
    })

    return Response.json({
      ok: true,
      data: { ...updated, days: formatLeaveDays(updated.days) },
    })
  })
}
