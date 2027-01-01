import { pendingEncashments } from '@/lib/leave/reservations-runner'
import { Prisma, type LeaveRequest } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { assertAttendanceNotLocked, lockPayrollRunForDate } from '@/lib/attendance/lock'
import { ATTENDANCE_STATUS, AUDIT_ACTIONS, LEAVE_STATUS } from '@/lib/constants'
import { resolveDisplayName } from '@/lib/display-name'
import { dateKeyToUtcDate, DEFAULT_TIMEZONE, normalizeDateKey } from '@/lib/shared/timezone'
import { assertCanApply, computeAvailableBalance, getLeaveYear, getLeaveYearBoundaries } from './accrual'
import {
  formatLeaveDays,
  hasDeductionDrift,
  parseDeductionPayload,
  serializeDeductionPayload,
} from './calendar'
import { executeApprovedLeaveCancellationReconciliation } from './cancellation-runner'
import { LeaveBalanceError } from './errors'
import { computeLeavePreview } from './preview-runner'

export type LeaveReviewTargetStatus = 'APPROVED' | 'REJECTED' | 'CANCELLED'

export interface LeaveReviewTransitionParams {
  leaveId: string
  employeeId: string
  leaveCompanyId: string
  actorUserId: string
  status: LeaveReviewTargetStatus
  comment?: string | null
  cancelReason: string
  confirmRevisedDeduction?: boolean
  expectedBreakdownHash?: string
}

/**
 * Transactional leave review runner (ARCH-03).
 *
 * Inside an active Prisma transaction:
 * 1. Acquires the per-(employee, company) advisory lock (`pg_advisory_xact_lock`).
 * 2. Re-reads the target `LeaveRequest` and atomically claims the transition.
 * 3. Verifies payroll lock status for the leave date range when required.
 * 4. On `APPROVED`, runs `computeLeavePreview(..., mode: 'APPROVAL')`, checks
 *    unconfigured Saturdays, mixed-leave policy blocks, working-day presence,
 *    and deduction drift, persists snapshots, deducts own + external leave
 *    balances atomically, and upserts `Attendance` rows as `LEAVE`.
 * 5. On `REJECTED`/`CANCELLED` from `APPROVED`, delegates balance/neighbor/attendance
 *    reconciliation to `executeApprovedLeaveCancellationReconciliation`.
 * 6. Emits employee notifications and `AuditLog` entries.
 */
export async function executeLeaveReviewTransition(
  tx: Prisma.TransactionClient,
  params: LeaveReviewTransitionParams
): Promise<LeaveRequest | null> {
  const {
    leaveId,
    employeeId,
    leaveCompanyId,
    actorUserId,
    status,
    comment,
    cancelReason,
    confirmRevisedDeduction,
    expectedBreakdownHash,
  } = params

  // Serialize concurrent leave approvals/rejections/cancellations for this employee+company
  if (typeof tx.$queryRaw === 'function') {
    const lockKey = `leave_emp_${employeeId}_${leaveCompanyId}`
    await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`
  }

  // Re-read the target leave inside the lock so status, deductions, external allocations,
  // and snapshots are always fresh from PostgreSQL.
  const freshLeave = await tx.leaveRequest.findUnique({
    where: { id: leaveId },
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
  if (!freshLeave) {
    throw new ApiError(404, 'Leave not found')
  }
  if (
    freshLeave.status !== LEAVE_STATUS.PENDING &&
    freshLeave.status !== LEAVE_STATUS.APPROVED
  ) {
    throw new ApiError(409, 'Already processed')
  }
  if (freshLeave.status === LEAVE_STATUS.APPROVED && status === LEAVE_STATUS.APPROVED) {
    throw new ApiError(409, 'Already processed')
  }

  const requesterDisplayName = resolveDisplayName({
    preferredName: freshLeave.employee.preferredName,
    firstName: freshLeave.employee.firstName,
    name: freshLeave.employee.user?.name ?? null,
    email: freshLeave.employee.user?.email ?? null,
  })

  const year = getLeaveYear(freshLeave.startDate)
  const isUnpaid = freshLeave.leaveType?.isUnpaid ?? false
  const expectedStatus = status === LEAVE_STATUS.APPROVED ? LEAVE_STATUS.PENDING : freshLeave.status

  const updateRes = await tx.leaveRequest.updateMany({
    where: { id: leaveId, status: expectedStatus },
    data: {
      status,
      reviewComment: comment ?? null,
      reviewedById: actorUserId,
      reviewedAt: new Date(),
      ...(status === LEAVE_STATUS.CANCELLED
        ? {
            cancellationStatus: LEAVE_STATUS.CANCELLED,
            cancellationReason: cancelReason,
            cancellationRequestedAt: new Date(),
            cancellationReviewedById: actorUserId,
            cancellationReviewedAt: new Date(),
            cancellationReviewComment: comment ?? cancelReason,
          }
        : {}),
    },
  })

  if (updateRes.count === 0) {
    throw new ApiError(409, 'Already processed')
  }

  // Never fall back to another company for attendance updates
  const attendanceCompanyId = leaveCompanyId
  const leaveStart = new Date(freshLeave.startDate)
  const leaveEnd = new Date(freshLeave.endDate)

  const company = await tx.company.findUnique({
    where: { id: attendanceCompanyId },
    select: { timezone: true },
  })
  const timeZone = company?.timezone || DEFAULT_TIMEZONE

  // Lock coverage: verify dates are not inside a locked payroll month (deduplicated & sorted per month)
  const checkedMonths = new Set<string>()
  if (
    status === LEAVE_STATUS.APPROVED ||
    ((status === LEAVE_STATUS.REJECTED || status === LEAVE_STATUS.CANCELLED) &&
      expectedStatus === LEAVE_STATUS.APPROVED)
  ) {
    const lockMonthKeys = new Set<string>()
    for (let d = new Date(leaveStart); d <= leaveEnd; d = new Date(d.getTime() + 86400000)) {
      lockMonthKeys.add(normalizeDateKey(d, timeZone).slice(0, 7))
    }
    if (status !== LEAVE_STATUS.APPROVED && expectedStatus === LEAVE_STATUS.APPROVED) {
      for (const dk of freshLeave.sandwichAttributedDates ?? []) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(dk)) {
          lockMonthKeys.add(dk.slice(0, 7))
        }
      }
      const storedForLock = parseDeductionPayload(freshLeave.deductionBreakdown)
      for (const row of storedForLock?.days ?? []) {
        if (row.counted && row.chargeTarget === 'LOP' && /^\d{4}-\d{2}-\d{2}$/.test(row.dateKey)) {
          lockMonthKeys.add(row.dateKey.slice(0, 7))
        }
      }
    }
    for (const monthKey of Array.from(lockMonthKeys).sort()) {
      checkedMonths.add(monthKey)
      const checkDateKey = `${monthKey}-01`
      try {
        await lockPayrollRunForDate(tx, attendanceCompanyId, checkDateKey, timeZone)
        await assertAttendanceNotLocked(attendanceCompanyId, checkDateKey, tx, timeZone)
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

  let approvalPreview: Awaited<ReturnType<typeof computeLeavePreview>> | null = null
  let finalDeductibleDays = new Prisma.Decimal(freshLeave.deductibleDays.toString())
  let driftConfirmed = false

  if (status === LEAVE_STATUS.APPROVED) {
    const preview = await computeLeavePreview({
      employeeId: freshLeave.employeeId,
      leaveTypeId: freshLeave.leaveTypeId,
      startKey: normalizeDateKey(freshLeave.startDate, timeZone),
      endKey: normalizeDateKey(freshLeave.endDate, timeZone),
      excludeRequestId: leaveId,
      mode: 'APPROVAL',
      tx,
    })
    approvalPreview = preview

    if (preview.unconfiguredSaturdays.length > 0) {
      throw new ApiError(
        409,
        `Cannot approve leave: unconfigured Saturday(s) in range (${preview.unconfiguredSaturdays.join(', ')}). Super Admin must configure them on the Working Calendar first.`,
        {
          code: 'UNCONFIGURED_SATURDAYS',
          unconfiguredSaturdays: preview.unconfiguredSaturdays,
        }
      )
    }

    if (preview.mixedPolicyBlocked) {
      throw new ApiError(
        409,
        preview.mixedPolicyBlockReason ??
          'Mixed leave type sandwich policy is not configured for this company.',
        { code: 'MIXED_POLICY_UNCONFIGURED' }
      )
    }

    if (!preview.hasWorkingDay) {
      throw new ApiError(
        409,
        'The working calendar changed after this request was submitted: the range no longer contains working days. Reject and re-apply the request.'
      )
    }

    // Lock & verify any additional months touched by cross-request sandwich dates (sorted deterministically)
    const extraMonths = new Set<string>()
    for (const dk of preview.attributedDates) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dk)) {
        extraMonths.add(dk.slice(0, 7))
      }
    }
    for (const row of preview.breakdown) {
      if (row.counted && row.chargeTarget === 'LOP' && /^\d{4}-\d{2}-\d{2}$/.test(row.dateKey)) {
        extraMonths.add(row.dateKey.slice(0, 7))
      }
    }
    const sortedExtraMonths = Array.from(extraMonths)
      .filter((mk) => !checkedMonths.has(mk))
      .sort()
    for (const monthKey of sortedExtraMonths) {
      checkedMonths.add(monthKey)
      const checkDateKey = `${monthKey}-01`
      try {
        await lockPayrollRunForDate(tx, attendanceCompanyId, checkDateKey, timeZone)
        await assertAttendanceNotLocked(attendanceCompanyId, checkDateKey, tx, timeZone)
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          throw new ApiError(
            409,
            'Cannot process leave: attendance for an affected sandwich pay period is locked by a processed payroll run. Please ask Super Admin to revert the payroll run first.'
          )
        }
        throw err
      }
    }

    const parsedStored = parseDeductionPayload(freshLeave.deductionBreakdown)
    const storedBreakdown = parsedStored?.days ?? null

    const drifted = hasDeductionDrift({
      storedDeductibleDays: formatLeaveDays(freshLeave.deductibleDays),
      storedLopSandwichDays: formatLeaveDays(freshLeave.lopSandwichDays),
      storedBreakdown,
      revised: {
        breakdown: preview.breakdown,
        ownSandwichDays: new Prisma.Decimal(preview.sandwichDays),
        totalDeductibleDays: new Prisma.Decimal(preview.totalDeductibleDays),
        lopSandwichDays: new Prisma.Decimal(preview.lopSandwichDays),
        externalDeductions: preview.externalDeductions.map((e) => ({
          leaveTypeId: e.leaveTypeId,
          leaveTypeName: e.leaveTypeName,
          days: new Prisma.Decimal(e.days),
          dates: e.dates,
        })),
        attributedDates: preview.attributedDates,
        mixedTypeInvolved: preview.mixedTypeInvolved,
        mixedPolicyBlocked: preview.mixedPolicyBlocked,
        mixedPolicyBlockReason: preview.mixedPolicyBlockReason,
        breakdownHash: preview.breakdownHash,
      },
    })

    if (drifted) {
      if (
        confirmRevisedDeduction !== true ||
        expectedBreakdownHash !== preview.breakdownHash
      ) {
        throw new ApiError(
          409,
          'The working calendar or adjacent leave deductions changed since submission. Review the original vs revised breakdown and confirm to approve.',
          {
            code: 'DEDUCTION_DRIFT_CONFIRMATION_REQUIRED',
            original: {
              deductibleDays: formatLeaveDays(freshLeave.deductibleDays),
              sandwichDays: formatLeaveDays(freshLeave.sandwichDays),
              lopSandwichDays: formatLeaveDays(freshLeave.lopSandwichDays),
              breakdown: storedBreakdown ?? [],
            },
            revised: {
              deductibleDays: preview.totalDeductibleDays,
              sandwichDays: preview.sandwichDays,
              lopSandwichDays: preview.lopSandwichDays,
              breakdown: preview.breakdown,
              breakdownHash: preview.breakdownHash,
              externalDeductions: preview.externalDeductions,
            },
          }
        )
      }
      driftConfirmed = true
    }

    finalDeductibleDays = new Prisma.Decimal(preview.totalDeductibleDays)

    // Persist revised breakdown, attributed dates, and policy snapshot
    await tx.leaveRequest.update({
      where: { id: leaveId },
      data: {
        deductibleDays: finalDeductibleDays,
        sandwichDays: new Prisma.Decimal(preview.sandwichDays),
        lopSandwichDays: new Prisma.Decimal(preview.lopSandwichDays),
        deductionBreakdown: serializeDeductionPayload(
          preview.breakdown,
          preview.externalDeductions
        ) as unknown as Prisma.InputJsonValue,
        mixedPolicySnapshot: preview.mixedTypeInvolved
          ? preview.mixedLeaveSandwichPolicy
          : null,
        sandwichAttributedDates: preview.attributedDates,
      },
    })

    // Deduct from request's own leaveType balance
    if (!isUnpaid && finalDeductibleDays.greaterThan(0)) {
      const leaveBalance = await tx.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId: freshLeave.employeeId,
            leaveTypeId: freshLeave.leaveTypeId,
            year,
          },
        },
      })

      const available = new Prisma.Decimal(preview.availableBalance)
      try {
        assertCanApply({
          available,
          requestedDays: finalDeductibleDays,
          isUnpaid,
        })
      } catch (err) {
        if (err instanceof LeaveBalanceError) {
          throw new ApiError(400, err.message)
        }
        throw err
      }

      const otherPendingDays = new Prisma.Decimal(preview.pending)
      if (leaveBalance) {
        const minRequiredRemaining = finalDeductibleDays.add(otherPendingDays).add(preview.pendingEncashment)
        const updatedCount = await tx.$executeRaw`
          UPDATE "LeaveBalance"
          SET "used" = "used" + ${finalDeductibleDays}
          WHERE "id" = ${leaveBalance.id}
            AND ("credited" + "carriedForward" - "lapsed" - "encashed") - "used" >= ${minRequiredRemaining}
        `
        if (updatedCount === 0) {
          throw new ApiError(400, 'Insufficient leave balance')
        }
      } else {
        await tx.leaveBalance.create({
          data: {
            employeeId: freshLeave.employeeId,
            leaveTypeId: freshLeave.leaveTypeId,
            year,
            credited: new Prisma.Decimal('0.00'),
            used: finalDeductibleDays,
          },
        })
      }
    }

    // Deduct any external leave type sandwich days (e.g. mixed policy PRECEDING/FOLLOWING)
    const { yearStart, yearEnd } = getLeaveYearBoundaries(year)
    for (const ext of preview.externalDeductions) {
      const extDays = new Prisma.Decimal(ext.days)
      if (extDays.lessThanOrEqualTo(0)) continue
      const extLt = await tx.leaveType.findUnique({
        where: { id: ext.leaveTypeId },
        select: { isUnpaid: true },
      })
      if (extLt?.isUnpaid) continue

      const [extBal, extPending, extReservations] = await Promise.all([
        tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: freshLeave.employeeId,
              leaveTypeId: ext.leaveTypeId,
              year,
            },
          },
        }),
        tx.leaveRequest.findMany({
          where: {
            employeeId: freshLeave.employeeId,
            leaveTypeId: ext.leaveTypeId,
            status: LEAVE_STATUS.PENDING,
            startDate: { gte: yearStart, lte: yearEnd },
          },
          select: { deductibleDays: true },
        }),
        pendingEncashments(tx, freshLeave.employeeId, year, {
          companyId: leaveCompanyId, leaveTypeId: ext.leaveTypeId,
        }),
      ])
      const extPendingSum = extPending.reduce(
        (sum, r) => sum.add(new Prisma.Decimal(r.deductibleDays.toString())),
        extReservations.get(ext.leaveTypeId) ?? new Prisma.Decimal(0)
      )
      const extAvailable = computeAvailableBalance({
        credited: extBal?.credited ?? 0,
        carriedForward: extBal?.carriedForward ?? 0,
        used: extBal?.used ?? 0,
        encashed: extBal?.encashed ?? 0,
        lapsed: extBal?.lapsed ?? 0,
        pending: extPendingSum,
      }).available

      if (extAvailable.lessThan(extDays)) {
        throw new ApiError(
          400,
          `Insufficient balance in ${ext.leaveTypeName} for mixed-leave sandwich deduction (${ext.days} day(s)).`
        )
      }

      if (extBal) {
        const minReq = extDays.add(extPendingSum)
        const upd = await tx.$executeRaw`
          UPDATE "LeaveBalance"
          SET "used" = "used" + ${extDays}
          WHERE "id" = ${extBal.id}
            AND ("credited" + "carriedForward" - "lapsed" - "encashed") - "used" >= ${minReq}
        `
        if (upd === 0) {
          throw new ApiError(400, `Insufficient balance in ${ext.leaveTypeName}`)
        }
      }
    }
  } else if (
    (status === LEAVE_STATUS.REJECTED || status === LEAVE_STATUS.CANCELLED) &&
    expectedStatus === LEAVE_STATUS.APPROVED
  ) {
    await executeApprovedLeaveCancellationReconciliation(tx, {
      freshLeave,
      leaveCompanyId: attendanceCompanyId,
      timeZone,
      actorUserId,
    })
  }

  const rec = await tx.leaveRequest.findUnique({ where: { id: leaveId } })

  // On approval, mark attendance as LEAVE for the working days of the range.
  if (status === LEAVE_STATUS.APPROVED) {
    const workingDays = (approvalPreview?.breakdown ?? []).filter(
      (day) => day.status === 'WORKING_DAY' && day.reason === 'WORKING_LEAVE_DAY'
    )
    for (const workingDay of workingDays) {
      const day = dateKeyToUtcDate(workingDay.dateKey)
      const existing = await tx.attendance.findUnique({
        where: {
          employeeId_companyId_date: {
            employeeId: freshLeave.employeeId,
            companyId: attendanceCompanyId,
            date: day,
          },
        },
      })
      if (existing) {
        await tx.attendance.update({
          where: {
            employeeId_companyId_date: {
              employeeId: freshLeave.employeeId,
              companyId: attendanceCompanyId,
              date: day,
            },
          },
          // Leave supersedes the prior classification. Keep punches for cancellation.
          data: {
            status: ATTENDANCE_STATUS.LEAVE,
            isLop: false,
            lateMinutes: 0,
            earlyExitMinutes: 0,
            otMinutes: 0,
            note: 'Approved leave',
          },
        })
      } else {
        await tx.attendance.create({
          data: {
            employeeId: freshLeave.employeeId,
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
      data: {
        userId: freshLeave.employee.userId,
        title: 'Leave approved',
        message: `${requesterDisplayName}, your leave (${finalDeductibleDays.toFixed(2)} day(s)) was approved.`,
        link: '/leaves',
      },
    })
  } else if (status === LEAVE_STATUS.REJECTED) {
    await tx.notification.create({
      data: {
        userId: freshLeave.employee.userId,
        title: 'Leave rejected',
        message: comment
          ? `${requesterDisplayName}, ${comment}`
          : `${requesterDisplayName}, your leave request was rejected.`,
        link: '/leaves',
      },
    })
  }

  const auditAction =
    status === LEAVE_STATUS.APPROVED ? AUDIT_ACTIONS.LEAVE_APPROVE : AUDIT_ACTIONS.LEAVE_REJECT
  await logAudit(tx, actorUserId, auditAction, 'LeaveRequest', leaveId, {
    deductibleDays: finalDeductibleDays.toFixed(2),
    originalDeductibleDays: formatLeaveDays(freshLeave.deductibleDays),
    driftConfirmed,
    employeeId: freshLeave.employeeId,
    companyId: leaveCompanyId,
    status,
  })

  return rec
}
