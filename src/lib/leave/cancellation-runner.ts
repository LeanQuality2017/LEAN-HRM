import { Prisma } from '@prisma/client'
import { ATTENDANCE_STATUS, AUDIT_ACTIONS, LEAVE_STATUS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { assertAttendanceNotLocked, lockPayrollRunForDate } from '@/lib/attendance/lock'
import { classifyDay, resolveShiftForDate } from '@/lib/attendance'
import { getCompanyDayStatus } from '@/lib/calendar/resolver'
import { dateKeyToUtcDate, normalizeDateKey } from '@/lib/shared/timezone'
import { getLeaveYear } from './accrual'
import {
  addDaysToDateKey,
  formatLeaveDays,
  parseDeductionPayload,
  reconcileNeighborBreakdown,
  serializeDeductionPayload,
} from './calendar'

export interface ApprovedLeaveCancellationParams {
  freshLeave: {
    id: string
    employeeId: string
    leaveTypeId: string
    startDate: Date
    endDate: Date
    deductibleDays: Prisma.Decimal
    deductionBreakdown: Prisma.JsonValue | null
    leaveType: { isUnpaid: boolean } | null
  }
  leaveCompanyId: string
  timeZone: string
  actorUserId: string
}

/**
 * Shared L01.4 + L03 cancellation reconciliation runner.
 *
 * Inside an already-locked transaction:
 * 1. Refunds the cancelled/rejected leave's own deductibleDays and externalDeductions.
 * 2. Clears sandwichAttributedDates on the target leave.
 * 3. Reconciles ONLY affected sandwich dates on neighboring APPROVED leaves
 *    using remainingApprovedRanges + persisted snapshots + payroll lock checks.
 * 4. Reconciles attendance rows for the leave dates without overwriting genuine punches.
 */
export async function executeApprovedLeaveCancellationReconciliation(
  tx: Prisma.TransactionClient,
  params: ApprovedLeaveCancellationParams
): Promise<void> {
  const { freshLeave, leaveCompanyId, timeZone, actorUserId } = params
  const year = getLeaveYear(freshLeave.startDate)
  const isUnpaid = freshLeave.leaveType?.isUnpaid ?? false
  const leaveStart = new Date(freshLeave.startDate)
  const leaveEnd = new Date(freshLeave.endDate)

  // 1. Refund own leaveType balance
  const freshDecDays = new Prisma.Decimal(freshLeave.deductibleDays.toString())
  if (!isUnpaid && freshDecDays.greaterThan(0)) {
    const leaveBalance = await tx.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: {
          employeeId: freshLeave.employeeId,
          leaveTypeId: freshLeave.leaveTypeId,
          year,
        },
      },
    })
    if (leaveBalance) {
      await tx.$executeRaw`
        UPDATE "LeaveBalance"
        SET "used" = GREATEST("used" - ${freshDecDays}, 0)
        WHERE "id" = ${leaveBalance.id}
      `
    }
  }

  // 2. Refund any persisted external leaveType sandwich deductions
  const parsedStored = parseDeductionPayload(freshLeave.deductionBreakdown)
  for (const ext of parsedStored?.externalDeductions ?? []) {
    const extDays = new Prisma.Decimal(ext.days)
    if (extDays.lessThanOrEqualTo(0)) continue
    const extLt = await tx.leaveType.findUnique({
      where: { id: ext.leaveTypeId },
      select: { isUnpaid: true },
    })
    if (extLt?.isUnpaid) continue
    const extBal = await tx.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: {
          employeeId: freshLeave.employeeId,
          leaveTypeId: ext.leaveTypeId,
          year,
        },
      },
    })
    if (extBal) {
      await tx.$executeRaw`
        UPDATE "LeaveBalance"
        SET "used" = GREATEST("used" - ${extDays}, 0)
        WHERE "id" = ${extBal.id}
      `
    }
  }

  // 3. Clear attributed dates on the cancelled/rejected request
  await tx.leaveRequest.update({
    where: { id: freshLeave.id },
    data: { sandwichAttributedDates: [] },
  })

  // 4. Reconcile ONLY affected sandwich dates on neighboring APPROVED requests
  const cancelledStartKey = normalizeDateKey(leaveStart, timeZone)
  const cancelledEndKey = normalizeDateKey(leaveEnd, timeZone)
  const winStartKey = addDaysToDateKey(cancelledStartKey, -14)
  const winEndKey = addDaysToDateKey(cancelledEndKey, 14)
  const scanStartKey = addDaysToDateKey(cancelledStartKey, -45)
  const scanEndKey = addDaysToDateKey(cancelledEndKey, 45)

  const remainingApproved = await tx.leaveRequest.findMany({
    where: {
      id: { not: freshLeave.id },
      employeeId: freshLeave.employeeId,
      leaveType: { companyId: leaveCompanyId },
      status: LEAVE_STATUS.APPROVED,
      startDate: { lte: new Date(`${scanEndKey}T23:59:59.999Z`) },
      endDate: { gte: new Date(`${scanStartKey}T00:00:00.000Z`) },
    },
    include: {
      leaveType: { select: { isUnpaid: true } },
    },
    orderBy: { createdAt: 'asc' },
  })

  const remainingRanges = remainingApproved.map((r) => ({
    id: r.id,
    startKey: normalizeDateKey(r.startDate, timeZone),
    endKey: normalizeDateKey(r.endDate, timeZone),
  }))

  const neighbors = remainingApproved.filter((r) => {
    const rStart = normalizeDateKey(r.startDate, timeZone)
    const rEnd = normalizeDateKey(r.endDate, timeZone)
    return rStart <= winEndKey && rEnd >= winStartKey
  })

  for (const neighbor of neighbors) {
    const nStartKey = normalizeDateKey(neighbor.startDate, timeZone)
    const nEndKey = normalizeDateKey(neighbor.endDate, timeZone)
    const reconciled = reconcileNeighborBreakdown({
      cancelledStartKey,
      cancelledEndKey,
      neighborStartKey: nStartKey,
      neighborEndKey: nEndKey,
      deductibleDays: neighbor.deductibleDays,
      sandwichDays: neighbor.sandwichDays,
      lopSandwichDays: neighbor.lopSandwichDays,
      deductionBreakdown: neighbor.deductionBreakdown,
      sandwichAttributedDates: neighbor.sandwichAttributedDates ?? [],
      remainingApprovedRanges: remainingRanges.filter((r) => r.id !== neighbor.id),
    })

    if (!reconciled.changed) continue

    for (
      let nd = new Date(neighbor.startDate);
      nd <= new Date(neighbor.endDate);
      nd = new Date(nd.getTime() + 86400000)
    ) {
      const nDay = dateKeyToUtcDate(normalizeDateKey(nd, timeZone))
      await lockPayrollRunForDate(tx, leaveCompanyId, nDay)
      await assertAttendanceNotLocked(leaveCompanyId, nDay, tx)
    }
    for (const affKey of reconciled.affectedDates) {
      const affDay = dateKeyToUtcDate(affKey)
      await lockPayrollRunForDate(tx, leaveCompanyId, affDay)
      await assertAttendanceNotLocked(leaveCompanyId, affDay, tx)
    }

    const nYear = getLeaveYear(neighbor.startDate)
    if (reconciled.ownRefund.greaterThan(0) && !neighbor.leaveType.isUnpaid) {
      const nBal = await tx.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId: neighbor.employeeId,
            leaveTypeId: neighbor.leaveTypeId,
            year: nYear,
          },
        },
      })
      if (nBal) {
        await tx.$executeRaw`
          UPDATE "LeaveBalance"
          SET "used" = GREATEST("used" - ${reconciled.ownRefund}, 0)
          WHERE "id" = ${nBal.id}
        `
      }
    }

    for (const ext of reconciled.externalRefunds) {
      if (ext.days.lessThanOrEqualTo(0)) continue
      const extLt = await tx.leaveType.findUnique({
        where: { id: ext.leaveTypeId },
        select: { isUnpaid: true },
      })
      if (!extLt?.isUnpaid) {
        const extBal = await tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: neighbor.employeeId,
              leaveTypeId: ext.leaveTypeId,
              year: nYear,
            },
          },
        })
        if (extBal) {
          await tx.$executeRaw`
            UPDATE "LeaveBalance"
            SET "used" = GREATEST("used" - ${ext.days}, 0)
            WHERE "id" = ${extBal.id}
          `
        }
      }
    }

    await tx.leaveRequest.update({
      where: { id: neighbor.id },
      data: {
        deductibleDays: reconciled.nextDeductibleDays,
        sandwichDays: reconciled.nextSandwichDays,
        lopSandwichDays: reconciled.nextLopSandwichDays,
        deductionBreakdown: serializeDeductionPayload(
          reconciled.nextBreakdown,
          reconciled.nextExternalDeductions
        ) as unknown as Prisma.InputJsonValue,
        sandwichAttributedDates: reconciled.nextAttributedDates,
      },
    })

    await logAudit(tx, actorUserId, AUDIT_ACTIONS.LEAVE_APPROVE, 'LeaveRequest', neighbor.id, {
      reconciledAfterSiblingChange: true,
      siblingLeaveId: freshLeave.id,
      affectedDates: reconciled.affectedDates,
      preservedMixedPolicySnapshot: neighbor.mixedPolicySnapshot,
      previousDeductibleDays: formatLeaveDays(neighbor.deductibleDays),
      newDeductibleDays: formatLeaveDays(reconciled.nextDeductibleDays),
      ownRefund: formatLeaveDays(reconciled.ownRefund),
      lopRefund: formatLeaveDays(reconciled.lopRefund),
      externalRefunds: reconciled.externalRefunds.map((e) => ({
        leaveTypeId: e.leaveTypeId,
        days: formatLeaveDays(e.days),
      })),
      companyId: leaveCompanyId,
    })
  }

  // 5. Reconcile attendance without overwriting genuine punches
  for (let d = new Date(leaveStart); d <= leaveEnd; d = new Date(d.getTime() + 86400000)) {
    const dk = normalizeDateKey(d, timeZone)
    const day = dateKeyToUtcDate(dk)

    // Delete pure leave-created rows (no check-in and no check-out)
    await tx.attendance.deleteMany({
      where: {
        employeeId: freshLeave.employeeId,
        companyId: leaveCompanyId,
        date: day,
        status: ATTENDANCE_STATUS.LEAVE,
        checkIn: null,
        checkOut: null,
      },
    })

    // If a row still exists with status LEAVE AND genuine punches, reclassify from punches
    const punchedLeaveRow = await tx.attendance.findUnique({
      where: {
        employeeId_companyId_date: {
          employeeId: freshLeave.employeeId,
          companyId: leaveCompanyId,
          date: day,
        },
      },
    })
    if (
      punchedLeaveRow &&
      punchedLeaveRow.status === ATTENDANCE_STATUS.LEAVE &&
      (punchedLeaveRow.checkIn !== null || punchedLeaveRow.checkOut !== null)
    ) {
      const resolvedShift = await resolveShiftForDate(
        freshLeave.employeeId,
        leaveCompanyId,
        day,
        tx
      ).catch(() => null)
      if (resolvedShift?.shift) {
        const dayStatus = await getCompanyDayStatus(leaveCompanyId, day, tx)
        const classified = classifyDay({
          dateKey: dk,
          isHoliday: dayStatus === 'HOLIDAY',
          isWeekoff: dayStatus === 'WEEK_OFF',
          punches: punchedLeaveRow.checkIn
            ? {
                checkInUtc: punchedLeaveRow.checkIn.toISOString(),
                checkOutUtc: punchedLeaveRow.checkOut ? punchedLeaveRow.checkOut.toISOString() : null,
                source: punchedLeaveRow.source,
              }
            : null,
          shift: resolvedShift.shift,
          timeZone,
        })
        await tx.attendance.update({
          where: { id: punchedLeaveRow.id },
          data: {
            status: classified.status,
            lateMinutes: classified.lateMinutes.toNumber(),
            earlyExitMinutes: classified.earlyExitMinutes.toNumber(),
            otMinutes: Math.round(classified.otHours.mul(60).toNumber()),
            isLop: classified.isLop,
            shiftId: resolvedShift.shift.id,
            classifiedAt: new Date(),
            note: 'Reconciled after leave cancellation',
          },
        })
      } else {
        await tx.attendance.update({
          where: { id: punchedLeaveRow.id },
          data: {
            status: ATTENDANCE_STATUS.PRESENT,
            isLop: false,
            note: 'Reconciled after leave cancellation',
          },
        })
      }
    }
  }
}
