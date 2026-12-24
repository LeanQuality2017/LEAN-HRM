import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { MIXED_LEAVE_SANDWICH_POLICY, type MixedLeaveSandwichPolicy } from '@/lib/constants'

/**
 * L01 - Leave & Holiday Management.
 *
 * Pure (DB-free) working-calendar helpers shared by leave preview, submission,
 * approval and attendance marking. Every function in this module is deterministic
 * and side-effect free so it can be unit tested without a database.
 *
 * Owner-approved rules encoded here:
 * - Sunday is the default weekly off (see src/lib/calendar/week-off.ts).
 * - Saturday working/holiday status is configured month by month by SUPER_ADMIN;
 *   no Saturday pattern is ever hardcoded.
 * - Sandwich leave: weekly offs and public holidays that are *enclosed* between
 *   eligible (working) leave days count towards the deduction.
 */

export const LEAVE_DAY_STATUS = {
  WORKING_DAY: 'WORKING_DAY',
  WEEK_OFF: 'WEEK_OFF',
  HOLIDAY: 'HOLIDAY',
} as const

export type LeaveDayStatus = (typeof LEAVE_DAY_STATUS)[keyof typeof LEAVE_DAY_STATUS]

export const LEAVE_DAY_COUNT_REASON = {
  /** A working day inside the requested range: always deducted. */
  WORKING_LEAVE_DAY: 'WORKING_LEAVE_DAY',
  /** A weekly off / public holiday enclosed between two working leave days: deducted. */
  SANDWICH_DAY: 'SANDWICH_DAY',
  /** A non-working day enclosed between this request and an adjacent leave request: deducted. */
  CROSS_REQUEST_SANDWICH: 'CROSS_REQUEST_SANDWICH',
  /** A non-working day before the first working leave day: not deducted. */
  LEADING_NON_WORKING: 'LEADING_NON_WORKING',
  /** A non-working day after the last working leave day: not deducted. */
  TRAILING_NON_WORKING: 'TRAILING_NON_WORKING',
  /** The range contains no working day at all: nothing is deducted. */
  NO_WORKING_DAY: 'NO_WORKING_DAY',
} as const

export type LeaveDayCountReason = (typeof LEAVE_DAY_COUNT_REASON)[keyof typeof LEAVE_DAY_COUNT_REASON]

export interface LeaveCalendarDay {
  /** Calendar date in `YYYY-MM-DD` form. */
  dateKey: string
  status: LeaveDayStatus
  /** Optional display label (public holiday name). */
  label?: string | null
}

export interface LeaveDayBreakdown extends LeaveCalendarDay {
  counted: boolean
  reason: LeaveDayCountReason
  chargeTarget?: 'SELF' | 'OTHER_LEAVE_TYPE' | 'LOP' | 'EXEMPT'
}

export interface AdjacentLeaveGap {
  nonWorkingDays: LeaveCalendarDay[]
  adjacentLeaveTypeId: string
  adjacentLeaveTypeName: string
}

export interface ExternalLeaveDeduction {
  leaveTypeId: string
  leaveTypeName: string
  days: Prisma.Decimal
  dates: string[]
}

export interface CrossRequestSandwichResult {
  breakdown: LeaveDayBreakdown[]
  ownSandwichDays: Prisma.Decimal
  totalDeductibleDays: Prisma.Decimal
  lopSandwichDays: Prisma.Decimal
  externalDeductions: ExternalLeaveDeduction[]
  attributedDates: string[]
  mixedTypeInvolved: boolean
  mixedPolicyBlocked: boolean
  mixedPolicyBlockReason: string | null
  breakdownHash: string
}

export interface LeaveComputation {
  /** Number of calendar days in the requested range. */
  totalCalendarDays: number
  /** Working days inside the range. These are the directly eligible leave days. */
  workingLeaveDays: Prisma.Decimal
  /** Weekly off days inside the range (a subset of non-working days). */
  weeklyOffDays: Prisma.Decimal
  /** Public holiday days inside the range (a subset of non-working days). */
  publicHolidayDays: Prisma.Decimal
  /** Non-working days enclosed between working leave days. These are deducted. */
  sandwichDays: Prisma.Decimal
  /** workingLeaveDays + sandwichDays - the amount deducted from the leave balance. */
  totalDeductibleDays: Prisma.Decimal
  /** False when the range contains no working day at all. */
  hasWorkingDay: boolean
  /** Per-day explanation, ordered by date. */
  breakdown: LeaveDayBreakdown[]
}

const ZERO = new Prisma.Decimal('0.00')

function countToDecimal(count: number): Prisma.Decimal {
  return new Prisma.Decimal(count).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

/**
 * Computes the leave deduction for a range of calendar days.
 *
 * Pure function: the caller supplies the resolved day status for every date in
 * the range (see src/lib/leave/calendar-runner.ts for the DB-backed loader).
 *
 * Sandwich rule: a non-working day (weekly off or public holiday) is deducted
 * only when it sits *between* two working leave days of the same request.
 * Leading and trailing non-working days are never deducted.
 */
export function computeLeaveDays(days: readonly LeaveCalendarDay[]): LeaveComputation {
  const ordered = [...days].sort((a, b) => a.dateKey.localeCompare(b.dateKey))

  const workingIndexes: number[] = []
  for (let i = 0; i < ordered.length; i += 1) {
    if (ordered[i].status === LEAVE_DAY_STATUS.WORKING_DAY) {
      workingIndexes.push(i)
    }
  }

  const hasWorkingDay = workingIndexes.length > 0
  const firstWorking = hasWorkingDay ? workingIndexes[0] : -1
  const lastWorking = hasWorkingDay ? workingIndexes[workingIndexes.length - 1] : -1

  let workingCount = 0
  let weeklyOffCount = 0
  let publicHolidayCount = 0
  let sandwichCount = 0

  const breakdown: LeaveDayBreakdown[] = ordered.map((day, index) => {
    let counted = false
    let reason: LeaveDayCountReason

    if (day.status === LEAVE_DAY_STATUS.WEEK_OFF) {
      weeklyOffCount += 1
    } else if (day.status === LEAVE_DAY_STATUS.HOLIDAY) {
      publicHolidayCount += 1
    }

    if (!hasWorkingDay) {
      reason = LEAVE_DAY_COUNT_REASON.NO_WORKING_DAY
    } else if (day.status === LEAVE_DAY_STATUS.WORKING_DAY) {
      counted = true
      reason = LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY
      workingCount += 1
    } else if (index < firstWorking) {
      reason = LEAVE_DAY_COUNT_REASON.LEADING_NON_WORKING
    } else if (index > lastWorking) {
      reason = LEAVE_DAY_COUNT_REASON.TRAILING_NON_WORKING
    } else {
      counted = true
      reason = LEAVE_DAY_COUNT_REASON.SANDWICH_DAY
      sandwichCount += 1
    }

    return { ...day, counted, reason }
  })

  const workingLeaveDays = countToDecimal(workingCount)
  const sandwichDays = countToDecimal(sandwichCount)

  return {
    totalCalendarDays: ordered.length,
    workingLeaveDays,
    weeklyOffDays: countToDecimal(weeklyOffCount),
    publicHolidayDays: countToDecimal(publicHolidayCount),
    sandwichDays,
    totalDeductibleDays: workingLeaveDays.add(sandwichDays).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    hasWorkingDay,
    breakdown,
  }
}

/**
 * Enumerates every `YYYY-MM-DD` date key between two inclusive bounds.
 * Pure: UTC arithmetic on date-only keys, no timezone or clock dependency.
 */
export function enumerateDateKeys(startKey: string, endKey: string): string[] {
  const [sy, sm, sd] = startKey.split('-').map(Number)
  const [ey, em, ed] = endKey.split('-').map(Number)
  const start = Date.UTC(sy, sm - 1, sd)
  const end = Date.UTC(ey, em - 1, ed)
  if (end < start) return []

  const keys: string[] = []
  for (let t = start; t <= end; t += 86400000) {
    const d = new Date(t)
    const y = d.getUTCFullYear()
    const m = String(d.getUTCMonth() + 1).padStart(2, '0')
    const day = String(d.getUTCDate()).padStart(2, '0')
    keys.push(`${y}-${m}-${day}`)
  }
  return keys
}

/**
 * Returns every Saturday date key of a calendar month (UTC date arithmetic).
 */
export function enumerateSaturdaysOfMonth(year: number, month: number): string[] {
  if (month < 1 || month > 12) return []
  const first = new Date(Date.UTC(year, month - 1, 1))
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const keys: string[] = []
  for (let day = 1; day <= daysInMonth; day += 1) {
    const d = new Date(Date.UTC(year, month - 1, day))
    if (d.getUTCDay() === 6) {
      const dd = String(day).padStart(2, '0')
      keys.push(`${year}-${String(month).padStart(2, '0')}-${dd}`)
    }
  }
  return keys
}

/**
 * Returns the first and last calendar date keys of a month.
 */
export function monthDateKeyBounds(year: number, month: number): { startKey: string; endKey: string } {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    startKey: `${year}-${String(month).padStart(2, '0')}-01`,
    endKey: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  }
}

/**
 * True when the given date key is a Saturday.
 */
export function isSaturdayKey(dateKey: string): boolean {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 6
}

/**
 * Serialises a leave day or balance value with a stable two-decimal
 * representation so the API never emits "2" where "2.00" is expected.
 */
export function formatLeaveDays(
  value: Prisma.Decimal | string | number | null | undefined
): string {
  return toLeaveDecimal(value).toFixed(2)
}

/**
 * Zero-safe decimal helper for leave day values coming from the API layer.
 */
export function toLeaveDecimal(value: Prisma.Decimal | string | number | null | undefined): Prisma.Decimal {
  if (value == null || value === '') return ZERO
  try {
    const d = value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value.toString())
    if (d.isNaN()) return ZERO
    return d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  } catch {
    return ZERO
  }
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export function computeBreakdownHash(input: {
  totalDeductibleDays: string
  lopSandwichDays: string
  externalDeductions: Array<{ leaveTypeId: string; days: string }>
  breakdown: ReadonlyArray<{
    dateKey: string
    status: string
    counted: boolean
    reason: string
    chargeTarget?: string
  }>
}): string {
  const canonical = JSON.stringify({
    totalDeductibleDays: input.totalDeductibleDays,
    lopSandwichDays: input.lopSandwichDays,
    externalDeductions: [...input.externalDeductions].sort((a, b) =>
      a.leaveTypeId.localeCompare(b.leaveTypeId)
    ),
    breakdown: [...input.breakdown]
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
      .map((b) => ({
        d: b.dateKey,
        s: b.status,
        c: b.counted,
        r: b.reason,
        t: b.chargeTarget ?? 'SELF',
      })),
  })
  return createHash('sha256').update(canonical).digest('hex').slice(0, 24)
}

export function computeCrossRequestSandwich(params: {
  requestLeaveTypeId: string
  internalComputation: LeaveComputation
  precedingGap: AdjacentLeaveGap | null
  followingGap: AdjacentLeaveGap | null
  alreadyAttributedDates: ReadonlySet<string>
  mixedPolicy: MixedLeaveSandwichPolicy
}): CrossRequestSandwichResult {
  const {
    requestLeaveTypeId,
    internalComputation,
    precedingGap,
    followingGap,
    alreadyAttributedDates,
    mixedPolicy,
  } = params

  const baseBreakdown: LeaveDayBreakdown[] = internalComputation.breakdown.map((d) => ({
    ...d,
    chargeTarget: d.counted ? 'SELF' : 'EXEMPT',
  }))

  if (!internalComputation.hasWorkingDay) {
    const hash = computeBreakdownHash({
      totalDeductibleDays: '0.00',
      lopSandwichDays: '0.00',
      externalDeductions: [],
      breakdown: baseBreakdown,
    })
    return {
      breakdown: baseBreakdown,
      ownSandwichDays: ZERO,
      totalDeductibleDays: ZERO,
      lopSandwichDays: ZERO,
      externalDeductions: [],
      attributedDates: [],
      mixedTypeInvolved: false,
      mixedPolicyBlocked: false,
      mixedPolicyBlockReason: null,
      breakdownHash: hash,
    }
  }

  let ownCrossCount = 0
  let lopCount = 0
  let mixedTypeInvolved = false
  let mixedPolicyBlocked = false
  let mixedPolicyBlockReason: string | null = null
  const attributedDates: string[] = []
  const seenDates = new Set<string>(baseBreakdown.map((b) => b.dateKey))
  const externalMap = new Map<
    string,
    { leaveTypeId: string; leaveTypeName: string; dates: string[] }
  >()
  const extraRows: LeaveDayBreakdown[] = []

  const processGap = (
    gap: AdjacentLeaveGap | null,
    direction: 'PRECEDING' | 'FOLLOWING'
  ) => {
    if (!gap || gap.nonWorkingDays.length === 0) return
    const eligibleDays = gap.nonWorkingDays.filter(
      (d) => !alreadyAttributedDates.has(d.dateKey) && !seenDates.has(d.dateKey)
    )
    if (eligibleDays.length === 0) return

    const isMixed = gap.adjacentLeaveTypeId !== requestLeaveTypeId
    if (isMixed) {
      mixedTypeInvolved = true
    }

    if (isMixed && mixedPolicy === MIXED_LEAVE_SANDWICH_POLICY.UNCONFIGURED) {
      mixedPolicyBlocked = true
      mixedPolicyBlockReason =
        'Mixed leave type sandwich policy is not configured for this company. Ask Super Admin to configure it before proceeding.'
      for (const d of eligibleDays) {
        seenDates.add(d.dateKey)
        extraRows.push({
          ...d,
          counted: false,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'EXEMPT',
        })
      }
      return
    }

    if (isMixed && mixedPolicy === MIXED_LEAVE_SANDWICH_POLICY.EXEMPT) {
      for (const d of eligibleDays) {
        seenDates.add(d.dateKey)
        extraRows.push({
          ...d,
          counted: false,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'EXEMPT',
        })
      }
      return
    }

    if (isMixed && mixedPolicy === MIXED_LEAVE_SANDWICH_POLICY.LOP) {
      for (const d of eligibleDays) {
        seenDates.add(d.dateKey)
        attributedDates.push(d.dateKey)
        lopCount += 1
        extraRows.push({
          ...d,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'LOP',
        })
      }
      return
    }

    // Determine whether sandwich charges to SELF (requestLeaveTypeId) or OTHER_LEAVE_TYPE
    const chargesOther =
      isMixed &&
      ((direction === 'PRECEDING' && mixedPolicy === MIXED_LEAVE_SANDWICH_POLICY.PRECEDING) ||
        (direction === 'FOLLOWING' && mixedPolicy === MIXED_LEAVE_SANDWICH_POLICY.FOLLOWING))

    for (const d of eligibleDays) {
      seenDates.add(d.dateKey)
      attributedDates.push(d.dateKey)
      if (chargesOther) {
        const entry = externalMap.get(gap.adjacentLeaveTypeId) ?? {
          leaveTypeId: gap.adjacentLeaveTypeId,
          leaveTypeName: gap.adjacentLeaveTypeName,
          dates: [],
        }
        entry.dates.push(d.dateKey)
        externalMap.set(gap.adjacentLeaveTypeId, entry)
        extraRows.push({
          ...d,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'OTHER_LEAVE_TYPE',
        })
      } else {
        ownCrossCount += 1
        extraRows.push({
          ...d,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'SELF',
        })
      }
    }
  }

  processGap(precedingGap, 'PRECEDING')
  processGap(followingGap, 'FOLLOWING')

  const combinedBreakdown = [...baseBreakdown, ...extraRows].sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey)
  )
  const ownSandwichDays = internalComputation.sandwichDays
    .add(countToDecimal(ownCrossCount))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  const totalDeductibleDays = internalComputation.workingLeaveDays
    .add(ownSandwichDays)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  const lopSandwichDays = countToDecimal(lopCount)
  const externalDeductions: ExternalLeaveDeduction[] = Array.from(externalMap.values()).map(
    (entry) => ({
      leaveTypeId: entry.leaveTypeId,
      leaveTypeName: entry.leaveTypeName,
      days: countToDecimal(entry.dates.length),
      dates: entry.dates.sort(),
    })
  )

  const breakdownHash = computeBreakdownHash({
    totalDeductibleDays: formatLeaveDays(totalDeductibleDays),
    lopSandwichDays: formatLeaveDays(lopSandwichDays),
    externalDeductions: externalDeductions.map((e) => ({
      leaveTypeId: e.leaveTypeId,
      days: formatLeaveDays(e.days),
    })),
    breakdown: combinedBreakdown,
  })

  return {
    breakdown: combinedBreakdown,
    ownSandwichDays,
    totalDeductibleDays,
    lopSandwichDays,
    externalDeductions,
    attributedDates: attributedDates.sort(),
    mixedTypeInvolved,
    mixedPolicyBlocked,
    mixedPolicyBlockReason,
    breakdownHash,
  }
}

export interface StoredExternalDeduction {
  leaveTypeId: string
  leaveTypeName: string
  days: string
  dates: string[]
}

export interface StoredDeductionPayload {
  days: LeaveDayBreakdown[]
  externalDeductions: StoredExternalDeduction[]
}

export function serializeDeductionPayload(
  days: LeaveDayBreakdown[],
  externalDeductions: StoredExternalDeduction[]
): StoredDeductionPayload {
  return { days, externalDeductions }
}

export function parseDeductionPayload(raw: unknown): StoredDeductionPayload | null {
  if (!raw) return null
  if (Array.isArray(raw)) {
    return { days: raw as LeaveDayBreakdown[], externalDeductions: [] }
  }
  if (typeof raw === 'object' && raw !== null && 'days' in raw) {
    const obj = raw as { days?: unknown; externalDeductions?: unknown }
    return {
      days: Array.isArray(obj.days) ? (obj.days as LeaveDayBreakdown[]) : [],
      externalDeductions: Array.isArray(obj.externalDeductions)
        ? (obj.externalDeductions as StoredExternalDeduction[])
        : [],
    }
  }
  return null
}

export function hasDeductionDrift(params: {
  storedDeductibleDays: string
  storedLopSandwichDays: string
  storedBreakdown: ReadonlyArray<{
    dateKey: string
    status: string
    counted: boolean
    reason: string
    chargeTarget?: string
  }> | null
  revised: CrossRequestSandwichResult
}): boolean {
  if (params.storedDeductibleDays !== formatLeaveDays(params.revised.totalDeductibleDays)) {
    return true
  }
  if (params.storedLopSandwichDays !== formatLeaveDays(params.revised.lopSandwichDays)) {
    return true
  }
  if (!params.storedBreakdown) {
    return false
  }
  const origNorm = [...params.storedBreakdown]
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .map((b) => `${b.dateKey}:${b.status}:${b.counted}:${b.reason}:${b.chargeTarget ?? 'SELF'}`)
  const revNorm = [...params.revised.breakdown]
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .map((b) => `${b.dateKey}:${b.status}:${b.counted}:${b.reason}:${b.chargeTarget ?? 'SELF'}`)
  if (origNorm.length !== revNorm.length) return true
  for (let i = 0; i < origNorm.length; i += 1) {
    if (origNorm[i] !== revNorm[i]) return true
  }
  return false
}

export interface ReconcileNeighborResult {
  changed: boolean
  affectedDates: string[]
  ownRefund: Prisma.Decimal
  sandwichRefund: Prisma.Decimal
  lopRefund: Prisma.Decimal
  externalRefunds: Array<{ leaveTypeId: string; days: Prisma.Decimal }>
  nextDeductibleDays: Prisma.Decimal
  nextSandwichDays: Prisma.Decimal
  nextLopSandwichDays: Prisma.Decimal
  nextBreakdown: LeaveDayBreakdown[]
  nextExternalDeductions: StoredExternalDeduction[]
  nextAttributedDates: string[]
}

/**
 * Reconciles ONLY the affected cross-request sandwich dates on an approved neighbor
 * when an adjacent leave request is cancelled or rejected.
 *
 * Uses the neighbor's persisted `deductionBreakdown` and `sandwichAttributedDates`
 * directly so historical policy snapshots and unrelated deductions are never rewritten.
 */
export function reconcileNeighborBreakdown(params: {
  cancelledStartKey: string
  cancelledEndKey: string
  neighborStartKey: string
  neighborEndKey: string
  deductibleDays: Prisma.Decimal | string | number
  sandwichDays: Prisma.Decimal | string | number
  lopSandwichDays: Prisma.Decimal | string | number
  deductionBreakdown: unknown
  sandwichAttributedDates: ReadonlyArray<string>
  remainingApprovedRanges?: ReadonlyArray<{ startKey: string; endKey: string }>
}): ReconcileNeighborResult {
  const prevDeductible = toLeaveDecimal(params.deductibleDays)
  const prevSandwich = toLeaveDecimal(params.sandwichDays)
  const prevLop = toLeaveDecimal(params.lopSandwichDays)
  const parsed = parseDeductionPayload(params.deductionBreakdown)
  const days = parsed?.days ?? []
  const externalDeductions = parsed?.externalDeductions ?? []
  const attributed = [...params.sandwichAttributedDates]
  const remainingRanges = params.remainingApprovedRanges ?? []

  let direction: 'PRECEDING' | 'FOLLOWING' | null = null
  let gapStartExclusive = ''
  let gapEndExclusive = ''
  if (params.cancelledEndKey < params.neighborStartKey) {
    direction = 'PRECEDING'
    gapStartExclusive = params.cancelledEndKey
    gapEndExclusive = params.neighborStartKey
  } else if (params.neighborEndKey < params.cancelledStartKey) {
    direction = 'FOLLOWING'
    gapStartExclusive = params.neighborEndKey
    gapEndExclusive = params.cancelledStartKey
  } else {
    return {
      changed: false,
      affectedDates: [],
      ownRefund: ZERO,
      sandwichRefund: ZERO,
      lopRefund: ZERO,
      externalRefunds: [],
      nextDeductibleDays: prevDeductible,
      nextSandwichDays: prevSandwich,
      nextLopSandwichDays: prevLop,
      nextBreakdown: days,
      nextExternalDeductions: externalDeductions,
      nextAttributedDates: attributed,
    }
  }

  // A date in the gap is only affected if no remaining APPROVED leave lies between
  // the cancelled leave and that date (preserving intervening independent sandwiches).
  const isBrokenByCancellation = (d: string) => {
    if (!(d > gapStartExclusive && d < gapEndExclusive)) return false
    if (direction === 'PRECEDING') {
      return !remainingRanges.some(
        (other) => other.endKey > params.cancelledEndKey && other.endKey < d
      )
    }
    return !remainingRanges.some(
      (other) => other.startKey > d && other.startKey < params.cancelledStartKey
    )
  }

  const affectedDateSet = new Set<string>()
  for (const d of attributed) {
    if (isBrokenByCancellation(d)) affectedDateSet.add(d)
  }
  for (const row of days) {
    if (
      row.reason === LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH &&
      isBrokenByCancellation(row.dateKey)
    ) {
      affectedDateSet.add(row.dateKey)
    }
  }
  for (const ext of externalDeductions) {
    for (const d of ext.dates) {
      if (isBrokenByCancellation(d)) affectedDateSet.add(d)
    }
  }

  if (affectedDateSet.size === 0) {
    return {
      changed: false,
      affectedDates: [],
      ownRefund: ZERO,
      sandwichRefund: ZERO,
      lopRefund: ZERO,
      externalRefunds: [],
      nextDeductibleDays: prevDeductible,
      nextSandwichDays: prevSandwich,
      nextLopSandwichDays: prevLop,
      nextBreakdown: days,
      nextExternalDeductions: externalDeductions,
      nextAttributedDates: attributed,
    }
  }

  const ONE = new Prisma.Decimal('1.00')
  let ownRefund = ZERO
  let sandwichRefund = ZERO
  let lopRefund = ZERO
  const extRefundMap = new Map<string, Prisma.Decimal>()
  const handledDates = new Set<string>()
  const nextBreakdown: LeaveDayBreakdown[] = []

  for (const row of days) {
    if (
      affectedDateSet.has(row.dateKey) &&
      row.reason === LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH
    ) {
      handledDates.add(row.dateKey)
      if (row.counted) {
        if (row.chargeTarget === 'LOP') {
          lopRefund = lopRefund.add(ONE)
        } else if (row.chargeTarget === 'OTHER_LEAVE_TYPE') {
          // Handled via externalDeductions below
        } else {
          ownRefund = ownRefund.add(ONE)
          sandwichRefund = sandwichRefund.add(ONE)
        }
      }
      continue
    }
    nextBreakdown.push(row)
  }

  const nextExternalDeductions: StoredExternalDeduction[] = []
  for (const ext of externalDeductions) {
    const removedDates = ext.dates.filter((d) => affectedDateSet.has(d))
    const keptDates = ext.dates.filter((d) => !affectedDateSet.has(d))
    if (removedDates.length > 0) {
      const refund = countToDecimal(removedDates.length)
      extRefundMap.set(ext.leaveTypeId, (extRefundMap.get(ext.leaveTypeId) ?? ZERO).add(refund))
      for (const d of removedDates) handledDates.add(d)
    }
    if (keptDates.length > 0) {
      nextExternalDeductions.push({
        ...ext,
        days: formatLeaveDays(countToDecimal(keptDates.length)),
        dates: keptDates,
      })
    }
  }

  // Fallback for any attributed date not present in breakdown/externalDeductions
  for (const d of attributed) {
    if (!affectedDateSet.has(d) || handledDates.has(d)) continue
    if (prevSandwich.greaterThan(sandwichRefund)) {
      ownRefund = ownRefund.add(ONE)
      sandwichRefund = sandwichRefund.add(ONE)
    } else if (prevLop.greaterThan(lopRefund)) {
      lopRefund = lopRefund.add(ONE)
    }
  }

  const nextDeductibleDays = Prisma.Decimal.max(ZERO, prevDeductible.sub(ownRefund))
  const nextSandwichDays = Prisma.Decimal.max(ZERO, prevSandwich.sub(sandwichRefund))
  const nextLopSandwichDays = Prisma.Decimal.max(ZERO, prevLop.sub(lopRefund))
  const nextAttributedDates = attributed.filter((d) => !affectedDateSet.has(d))

  const externalRefunds = Array.from(extRefundMap.entries()).map(([leaveTypeId, daysCount]) => ({
    leaveTypeId,
    days: daysCount,
  }))

  return {
    changed: true,
    affectedDates: Array.from(affectedDateSet).sort(),
    ownRefund,
    sandwichRefund,
    lopRefund,
    externalRefunds,
    nextDeductibleDays,
    nextSandwichDays,
    nextLopSandwichDays,
    nextBreakdown,
    nextExternalDeductions,
    nextAttributedDates,
  }
}
