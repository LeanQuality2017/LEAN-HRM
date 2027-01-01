import { pendingEncashments } from '@/lib/leave/reservations-runner'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  LEAVE_STATUS,
  MIXED_LEAVE_SANDWICH_POLICY,
  type MixedLeaveSandwichPolicy,
} from '@/lib/constants'
import { DEFAULT_TIMEZONE, normalizeDateKey } from '@/lib/shared/timezone'
import { computeAvailableBalance, getLeaveYear, getLeaveYearBoundaries, toDecimal } from './accrual'
import {
  computeCompanyLeaveDays,
  findUnconfiguredSaturdays,
  loadCompanyCalendarDays,
  type CalendarClient,
} from './calendar-runner'
import {
  addDaysToDateKey,
  computeCrossRequestSandwich,
  formatLeaveDays,
  LEAVE_DAY_STATUS,
  type AdjacentLeaveGap,
  type LeaveDayBreakdown,
  type LeaveDayStatus,
} from './calendar'

/**
 * L01 / L01.1 shared leave calculation service.
 *
 * The exact same routine powers the leave preview, the leave submission and the
 * leave approval, so an employee always sees what the approver will deduct.
 * All balance figures are Prisma.Decimal and are serialised as strings by the API.
 */

export interface LeavePreviewBreakdownRow extends LeaveDayBreakdown {
  label: string | null
}

export interface LeavePreviewExternalDeduction {
  leaveTypeId: string
  leaveTypeName: string
  days: string
  dates: string[]
}

export interface LeavePreviewResult {
  leaveTypeId: string
  leaveTypeName: string
  companyId: string
  isUnpaid: boolean
  startDate: string
  endDate: string
  totalCalendarDays: number
  workingLeaveDays: string
  weeklyOffDays: string
  publicHolidayDays: string
  sandwichDays: string
  lopSandwichDays: string
  totalDeductibleDays: string
  hasWorkingDay: boolean
  credited: string
  carriedForward: string
  used: string
  pending: string
  pendingEncashment: string
  availableBalance: string
  remainingBalance: string
  isOverdrawn: boolean
  unconfiguredSaturdays: string[]
  mixedTypeInvolved: boolean
  mixedLeaveSandwichPolicy: MixedLeaveSandwichPolicy
  mixedPolicyBlocked: boolean
  mixedPolicyBlockReason: string | null
  externalDeductions: LeavePreviewExternalDeduction[]
  attributedDates: string[]
  breakdownHash: string
  breakdown: LeavePreviewBreakdownRow[]
}

export interface LeavePreviewParams {
  employeeId: string
  leaveTypeId: string
  startKey: string
  endKey: string
  /** Excludes a request from the pending-days aggregation and adjacency scan (used on approval). */
  excludeRequestId?: string
  /** 'APPROVAL' checks adjacent APPROVED requests only; 'PREVIEW' includes PENDING+APPROVED. */
  mode?: 'PREVIEW' | 'APPROVAL'
  tx?: CalendarClient
}

const ADJACENT_LOOKAROUND_DAYS = 14

/**
 * Computes the full leave calculation for an employee, leave type and date range,
 * including cross-request sandwich detection, mixed-leave-type policy, and
 * duplicate-deduction protection.
 */
export async function computeLeavePreview(params: LeavePreviewParams): Promise<LeavePreviewResult> {
  const { employeeId, leaveTypeId, startKey, endKey, mode = 'PREVIEW' } = params
  const client = params.tx ?? db

  const leaveType = await client.leaveType.findUnique({
    where: { id: leaveTypeId },
    select: {
      id: true,
      name: true,
      companyId: true,
      isUnpaid: true,
      company: {
        select: {
          timezone: true,
          mixedLeaveSandwichPolicy: true,
        },
      },
    },
  })
  if (!leaveType) {
    throw new Error('Leave type not found')
  }

  const timeZone = leaveType.company?.timezone || DEFAULT_TIMEZONE
  const mixedPolicy = (
    Object.values(MIXED_LEAVE_SANDWICH_POLICY).includes(
      leaveType.company?.mixedLeaveSandwichPolicy as MixedLeaveSandwichPolicy
    )
      ? leaveType.company?.mixedLeaveSandwichPolicy
      : MIXED_LEAVE_SANDWICH_POLICY.UNCONFIGURED
  ) as MixedLeaveSandwichPolicy

  const year = getLeaveYear(new Date(`${startKey}T00:00:00.000Z`))
  const { yearStart, yearEnd } = getLeaveYearBoundaries(year)

  const windowStartKey = addDaysToDateKey(startKey, -ADJACENT_LOOKAROUND_DAYS)
  const windowEndKey = addDaysToDateKey(endKey, ADJACENT_LOOKAROUND_DAYS)
  const windowStartDate = new Date(`${windowStartKey}T00:00:00.000Z`)
  const windowEndDate = new Date(`${windowEndKey}T23:59:59.999Z`)

  const adjacentStatuses =
    mode === 'APPROVAL'
      ? [LEAVE_STATUS.APPROVED]
      : [LEAVE_STATUS.APPROVED, LEAVE_STATUS.PENDING]

  const [computation, balance, reservations, pendingRequests, nearbyAllRequests, windowUnconfiguredSats] =
    await Promise.all([
      computeCompanyLeaveDays(leaveType.companyId, startKey, endKey, params.tx),
      client.leaveBalance.findUnique({
        where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
      }),
      pendingEncashments(client, employeeId, year, { companyId: leaveType.companyId, leaveTypeId }),
      client.leaveRequest.findMany({
        where: {
          employeeId,
          leaveTypeId,
          status: LEAVE_STATUS.PENDING,
          startDate: { gte: yearStart, lte: yearEnd },
          ...(params.excludeRequestId ? { id: { not: params.excludeRequestId } } : {}),
        },
        select: { deductibleDays: true },
      }),
      client.leaveRequest.findMany({
        where: {
          employeeId,
          leaveType: { companyId: leaveType.companyId },
          status: { in: [LEAVE_STATUS.APPROVED, LEAVE_STATUS.PENDING] },
          startDate: { lte: windowEndDate },
          endDate: { gte: windowStartDate },
          ...(params.excludeRequestId ? { id: { not: params.excludeRequestId } } : {}),
        },
        select: {
          id: true,
          leaveTypeId: true,
          status: true,
          startDate: true,
          endDate: true,
          sandwichAttributedDates: true,
          leaveType: { select: { name: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      findUnconfiguredSaturdays(leaveType.companyId, windowStartKey, windowEndKey, params.tx),
    ])

  const windowUnconfiguredSet = new Set(windowUnconfiguredSats)
  const nearbyRequests = nearbyAllRequests.filter(
    (r) =>
      Boolean(r.startDate && r.endDate && r.leaveTypeId) &&
      (adjacentStatuses as ReadonlyArray<string>).includes(r.status)
  )

  const alreadyAttributedDates = new Set<string>()
  const nearbyRanges = nearbyRequests.map((r) => {
    if (r.status === LEAVE_STATUS.APPROVED) {
      for (const d of r.sandwichAttributedDates ?? []) {
        alreadyAttributedDates.add(d)
      }
    }
    return {
      leaveTypeId: r.leaveTypeId,
      leaveTypeName: r.leaveType?.name ?? 'Leave',
      startKey: normalizeDateKey(r.startDate, timeZone),
      endKey: normalizeDateKey(r.endDate, timeZone),
    }
  })

  const allNearbyRanges = nearbyAllRequests
    .filter((r) => Boolean(r.startDate && r.endDate))
    .map((r) => ({
      startKey: normalizeDateKey(r.startDate, timeZone),
      endKey: normalizeDateKey(r.endDate, timeZone),
    }))

  let precedingGap: AdjacentLeaveGap | null = null
  let followingGap: AdjacentLeaveGap | null = null
  const bridgedUnconfiguredSaturdays = new Set<string>()

  if (computation.hasWorkingDay && nearbyAllRequests.length > 0) {
    const prevEndKey = addDaysToDateKey(startKey, -1)
    const nextStartKey = addDaysToDateKey(endKey, 1)

    const [beforeDays, afterDays] = await Promise.all([
      loadCompanyCalendarDays(leaveType.companyId, windowStartKey, prevEndKey, params.tx),
      loadCompanyCalendarDays(leaveType.companyId, nextStartKey, windowEndKey, params.tx),
    ])

    // Walk backward from day before startKey across contiguous non-working days
    // AND unresolved (unconfigured) Saturdays so an unconfigured Saturday never
    // silently breaks adjacency discovery.
    const prevNonWorking: typeof beforeDays = []
    const prevUnconfigured: string[] = []
    for (let i = beforeDays.length - 1; i >= 0; i -= 1) {
      const day = beforeDays[i]
      if (windowUnconfiguredSet.has(day.dateKey)) {
        prevUnconfigured.push(day.dateKey)
        continue
      }
      if (day.status !== LEAVE_DAY_STATUS.WORKING_DAY) {
        prevNonWorking.unshift(day)
      } else {
        if (prevUnconfigured.length > 0) {
          const adjAny = allNearbyRanges.find(
            (r) => day.dateKey >= r.startKey && day.dateKey <= r.endKey
          )
          if (adjAny) {
            for (const sat of prevUnconfigured) bridgedUnconfiguredSaturdays.add(sat)
          }
        }
        if (prevNonWorking.length > 0 && prevUnconfigured.length === 0) {
          const adj = nearbyRanges.find(
            (r) => day.dateKey >= r.startKey && day.dateKey <= r.endKey
          )
          if (adj) {
            precedingGap = {
              nonWorkingDays: prevNonWorking,
              adjacentLeaveTypeId: adj.leaveTypeId,
              adjacentLeaveTypeName: adj.leaveTypeName,
            }
          }
        }
        break
      }
    }

    // Walk forward from day after endKey across contiguous non-working days & unconfigured Saturdays
    const nextNonWorking: typeof afterDays = []
    const nextUnconfigured: string[] = []
    for (let i = 0; i < afterDays.length; i += 1) {
      const day = afterDays[i]
      if (windowUnconfiguredSet.has(day.dateKey)) {
        nextUnconfigured.push(day.dateKey)
        continue
      }
      if (day.status !== LEAVE_DAY_STATUS.WORKING_DAY) {
        nextNonWorking.push(day)
      } else {
        if (nextUnconfigured.length > 0) {
          const adjAny = allNearbyRanges.find(
            (r) => day.dateKey >= r.startKey && day.dateKey <= r.endKey
          )
          if (adjAny) {
            for (const sat of nextUnconfigured) bridgedUnconfiguredSaturdays.add(sat)
          }
        }
        if (nextNonWorking.length > 0 && nextUnconfigured.length === 0) {
          const adj = nearbyRanges.find(
            (r) => day.dateKey >= r.startKey && day.dateKey <= r.endKey
          )
          if (adj) {
            followingGap = {
              nonWorkingDays: nextNonWorking,
              adjacentLeaveTypeId: adj.leaveTypeId,
              adjacentLeaveTypeName: adj.leaveTypeName,
            }
          }
        }
        break
      }
    }
  }

  const crossResult = computeCrossRequestSandwich({
    requestLeaveTypeId: leaveTypeId,
    internalComputation: computation,
    precedingGap,
    followingGap,
    alreadyAttributedDates,
    mixedPolicy,
  })

  // Check unconfigured Saturdays across the full effective span (including cross-request gaps)
  const effectiveStartKey =
    crossResult.breakdown.length > 0 && crossResult.breakdown[0].dateKey < startKey
      ? crossResult.breakdown[0].dateKey
      : startKey
  const effectiveEndKey =
    crossResult.breakdown.length > 0 &&
    crossResult.breakdown[crossResult.breakdown.length - 1].dateKey > endKey
      ? crossResult.breakdown[crossResult.breakdown.length - 1].dateKey
      : endKey

  const rangeUnconfiguredSats = await findUnconfiguredSaturdays(
    leaveType.companyId,
    effectiveStartKey,
    effectiveEndKey,
    params.tx
  )
  const unconfiguredSaturdays = Array.from(
    new Set([...rangeUnconfiguredSats, ...bridgedUnconfiguredSaturdays])
  ).sort()

  const pendingDays = pendingRequests.reduce(
    (sum, row) => sum.add(new Prisma.Decimal(row.deductibleDays.toString())),
    new Prisma.Decimal('0.00')
  )

  const reserved = reservations.get(leaveTypeId) ?? new Prisma.Decimal(0)
  const available = computeAvailableBalance({
    credited: balance?.credited ?? 0,
    carriedForward: balance?.carriedForward ?? 0,
    used: balance?.used ?? 0,
    encashed: balance?.encashed ?? 0,
    lapsed: balance?.lapsed ?? 0,
    pending: pendingDays.add(reserved),
  })

  const deductible = crossResult.totalDeductibleDays
  const remaining = available.available.sub(deductible)

  return {
    leaveTypeId: leaveType.id,
    leaveTypeName: leaveType.name,
    companyId: leaveType.companyId,
    isUnpaid: leaveType.isUnpaid === true,
    startDate: startKey,
    endDate: endKey,
    totalCalendarDays: computation.totalCalendarDays,
    workingLeaveDays: formatLeaveDays(computation.workingLeaveDays),
    weeklyOffDays: formatLeaveDays(computation.weeklyOffDays),
    publicHolidayDays: formatLeaveDays(computation.publicHolidayDays),
    sandwichDays: formatLeaveDays(crossResult.ownSandwichDays),
    lopSandwichDays: formatLeaveDays(crossResult.lopSandwichDays),
    totalDeductibleDays: formatLeaveDays(deductible),
    hasWorkingDay: computation.hasWorkingDay,
    credited: formatLeaveDays(toDecimal(balance?.credited ?? 0)),
    carriedForward: formatLeaveDays(toDecimal(balance?.carriedForward ?? 0)),
    used: formatLeaveDays(toDecimal(balance?.used ?? 0)),
    pending: formatLeaveDays(pendingDays),
    pendingEncashment: formatLeaveDays(reserved),
    availableBalance: formatLeaveDays(available.available),
    remainingBalance: formatLeaveDays(remaining),
    isOverdrawn: remaining.isNegative(),
    unconfiguredSaturdays,
    mixedTypeInvolved: crossResult.mixedTypeInvolved,
    mixedLeaveSandwichPolicy: mixedPolicy,
    mixedPolicyBlocked: crossResult.mixedPolicyBlocked,
    mixedPolicyBlockReason: crossResult.mixedPolicyBlockReason,
    externalDeductions: crossResult.externalDeductions.map((e) => ({
      leaveTypeId: e.leaveTypeId,
      leaveTypeName: e.leaveTypeName,
      days: formatLeaveDays(e.days),
      dates: e.dates,
    })),
    attributedDates: crossResult.attributedDates,
    breakdownHash: crossResult.breakdownHash,
    breakdown: crossResult.breakdown.map((row) => ({
      ...row,
      label: row.label ?? null,
    })),
  }
}
