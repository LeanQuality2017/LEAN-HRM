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
    sandwichAttributedDates?: string[] | null
    leaveType: { isUnpaid: boolean } | null
  }
  leaveCompanyId: string
  timeZone: string
  actorUserId: string
}

const ISO_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

export interface LeaveLockMonthSource {
  startDate: Date
  endDate: Date
  sandwichAttributedDates?: readonly string[] | null
  deductionBreakdown?: Prisma.JsonValue | null
}

/**
 * Pure helper collecting all `YYYY-MM` months touched by a leave request's own range,
 * `sandwichAttributedDates`, and counted `chargeTarget === 'LOP'` breakdown rows.
 */
export function collectLeaveLockMonths(
  leave: LeaveLockMonthSource,
  timeZone: string
): Set<string> {
  const monthKeys = new Set<string>()
  for (
    let d = new Date(leave.startDate);
    d <= new Date(leave.endDate);
    d = new Date(d.getTime() + 86400000)
  ) {
    monthKeys.add(normalizeDateKey(d, timeZone).slice(0, 7))
  }
  for (const dk of leave.sandwichAttributedDates ?? []) {
    if (ISO_DATE_KEY_RE.test(dk)) {
      monthKeys.add(dk.slice(0, 7))
    }
  }
  const parsed = parseDeductionPayload(leave.deductionBreakdown)
  for (const row of parsed?.days ?? []) {
    if (row.counted && row.chargeTarget === 'LOP' && ISO_DATE_KEY_RE.test(row.dateKey)) {
      monthKeys.add(row.dateKey.slice(0, 7))
    }
  }
  return monthKeys
}

/**
 * Locks and asserts payroll is not LOCKED/PROCESSED/PAID for each unique `YYYY-MM` key
 * in deterministic ascending order using `${monthKey}-01` (immune to negative UTC offsets).
 */
export async function lockLeaveMonthKeys(
  tx: Prisma.TransactionClient,
  companyId: string,
  monthKeys: Iterable<string>,
  timeZone: string
): Promise<string[]> {
  const sorted = Array.from(new Set(monthKeys)).sort()
  for (const monthKey of sorted) {
    const checkDateKey = `${monthKey}-01`
    await lockPayrollRunForDate(tx, companyId, checkDateKey, timeZone)
    await assertAttendanceNotLocked(companyId, checkDateKey, tx, timeZone)
  }
  return sorted
}

type RemainingApprovedNeighbor = Prisma.LeaveRequestGetPayload<{
  include: { leaveType: { select: { isUnpaid: true } } }
}>

export interface AffectedNeighborReconciliation {
  neighbor: RemainingApprovedNeighbor
  reconciled: ReturnType<typeof reconcileNeighborBreakdown>
}

export interface LeaveNeighborLockParams {
  freshLeave: {
    id: string
    employeeId: string
    startDate: Date
    endDate: Date
    sandwichAttributedDates?: readonly string[] | null
    deductionBreakdown?: Prisma.JsonValue | null
  }
  leaveCompanyId: string
  timeZone: string
}

/**
 * Scans neighboring APPROVED leaves in the same company using the canonical
 * `win ±14d` / `scan ±45d` + `reconcileNeighborBreakdown` rules, and returns ONLY
 * neighbors whose breakdown actually changes plus the months they touch.
 * Unrelated locked months are never included.
 */
export async function findAffectedNeighborLockMonths(
  tx: Prisma.TransactionClient,
  params: LeaveNeighborLockParams
): Promise<{
  monthKeys: Set<string>
  affectedNeighbors: AffectedNeighborReconciliation[]
}> {
  const { freshLeave, leaveCompanyId, timeZone } = params
  const cancelledStartKey = normalizeDateKey(new Date(freshLeave.startDate), timeZone)
  const cancelledEndKey = normalizeDateKey(new Date(freshLeave.endDate), timeZone)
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

  const monthKeys = new Set<string>()
  const affectedNeighbors: AffectedNeighborReconciliation[] = []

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

    affectedNeighbors.push({ neighbor, reconciled })
    for (
      let nd = new Date(neighbor.startDate);
      nd <= new Date(neighbor.endDate);
      nd = new Date(nd.getTime() + 86400000)
    ) {
      monthKeys.add(normalizeDateKey(nd, timeZone).slice(0, 7))
    }
    for (const affKey of reconciled.affectedDates) {
      if (ISO_DATE_KEY_RE.test(affKey)) {
        monthKeys.add(affKey.slice(0, 7))
      }
    }
    const nextLopKeys = new Set(
      reconciled.nextBreakdown
        .filter((row) => row.counted && row.chargeTarget === 'LOP' && ISO_DATE_KEY_RE.test(row.dateKey))
        .map((row) => row.dateKey)
    )
    const prevParsed = parseDeductionPayload(neighbor.deductionBreakdown)
    for (const row of prevParsed?.days ?? []) {
      if (
        row.counted &&
        row.chargeTarget === 'LOP' &&
        ISO_DATE_KEY_RE.test(row.dateKey) &&
        !nextLopKeys.has(row.dateKey)
      ) {
        monthKeys.add(row.dateKey.slice(0, 7))
      }
    }
  }

  return { monthKeys, affectedNeighbors }
}

/**
 * Merges the target leave's own affected months and any changed neighboring leaves'
 * affected months into ONE deduplicated, ascending-sorted set, then locks and verifies
 * none of those payroll runs are LOCKED/PROCESSED/PAID.
 */
export async function lockLeaveAndNeighborMonthsForCancel(
  tx: Prisma.TransactionClient,
  params: LeaveNeighborLockParams
): Promise<{
  lockedMonths: string[]
  affectedNeighbors: AffectedNeighborReconciliation[]
}> {
  const ownMonths = collectLeaveLockMonths(params.freshLeave, params.timeZone)
  const { monthKeys: neighborMonths, affectedNeighbors } = await findAffectedNeighborLockMonths(
    tx,
    params
  )
  const allMonths = new Set<string>([...ownMonths, ...neighborMonths])
  const lockedMonths = await lockLeaveMonthKeys(
    tx,
    params.leaveCompanyId,
    allMonths,
    params.timeZone
  )
  return { lockedMonths, affectedNeighbors }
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
  const parsedStored = parseDeductionPayload(freshLeave.deductionBreakdown)

  // 0. Lock & verify payroll status for the cancelled leave AND all affected neighboring sandwich months
  //    in one deduplicated, ascending-sorted pass before mutating balances or records.
  const { affectedNeighbors } = await lockLeaveAndNeighborMonthsForCancel(tx, {
    freshLeave,
    leaveCompanyId,
    timeZone,
  })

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

  // 4. Reconcile ONLY affected sandwich dates on neighboring APPROVED requests (already locked in step 0)
  for (const { neighbor, reconciled } of affectedNeighbors) {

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
