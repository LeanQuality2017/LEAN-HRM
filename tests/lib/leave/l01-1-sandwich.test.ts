import { describe, expect, it } from 'vitest'
import { MIXED_LEAVE_SANDWICH_POLICY } from '@/lib/constants'
import {
  computeCrossRequestSandwich,
  computeLeaveDays,
  formatLeaveDays,
  hasDeductionDrift,
  LEAVE_DAY_COUNT_REASON,
  LEAVE_DAY_STATUS,
  reconcileNeighborBreakdown,
  serializeDeductionPayload,
  type LeaveCalendarDay,
} from '@/lib/leave/calendar'

const satSunGap: LeaveCalendarDay[] = [
  { dateKey: '2026-12-05', status: LEAVE_DAY_STATUS.WEEK_OFF },
  { dateKey: '2026-12-06', status: LEAVE_DAY_STATUS.WEEK_OFF },
]

describe('L01.1 Cross-request sandwich, mixed leave types & drift detection', () => {
  it('charges enclosed non-working days when adjacent request uses the same leave type', () => {
    const mondayInternal = computeLeaveDays([
      { dateKey: '2026-12-07', status: LEAVE_DAY_STATUS.WORKING_DAY },
    ])
    const res = computeCrossRequestSandwich({
      requestLeaveTypeId: 'lt_cl',
      internalComputation: mondayInternal,
      precedingGap: {
        nonWorkingDays: satSunGap,
        adjacentLeaveTypeId: 'lt_cl',
        adjacentLeaveTypeName: 'Casual Leave',
      },
      followingGap: null,
      alreadyAttributedDates: new Set(),
      mixedPolicy: MIXED_LEAVE_SANDWICH_POLICY.UNCONFIGURED,
    })

    expect(formatLeaveDays(res.ownSandwichDays)).toBe('2.00')
    expect(formatLeaveDays(res.totalDeductibleDays)).toBe('3.00')
    expect(res.attributedDates).toEqual(['2026-12-05', '2026-12-06'])
    expect(res.mixedPolicyBlocked).toBe(false)
  })

  it('never double-deducts dates already attributed to an approved adjacent request', () => {
    const mondayInternal = computeLeaveDays([
      { dateKey: '2026-12-07', status: LEAVE_DAY_STATUS.WORKING_DAY },
    ])
    const res = computeCrossRequestSandwich({
      requestLeaveTypeId: 'lt_cl',
      internalComputation: mondayInternal,
      precedingGap: {
        nonWorkingDays: satSunGap,
        adjacentLeaveTypeId: 'lt_cl',
        adjacentLeaveTypeName: 'Casual Leave',
      },
      followingGap: null,
      alreadyAttributedDates: new Set(['2026-12-05', '2026-12-06']),
      mixedPolicy: MIXED_LEAVE_SANDWICH_POLICY.EXEMPT,
    })

    expect(formatLeaveDays(res.ownSandwichDays)).toBe('0.00')
    expect(formatLeaveDays(res.totalDeductibleDays)).toBe('1.00')
    expect(res.attributedDates).toEqual([])
  })

  it('handles every mixed-leave-type policy: UNCONFIGURED, PRECEDING, FOLLOWING, LOP, EXEMPT', () => {
    const mondayInternal = computeLeaveDays([
      { dateKey: '2026-12-07', status: LEAVE_DAY_STATUS.WORKING_DAY },
    ])
    const gap = {
      nonWorkingDays: satSunGap,
      adjacentLeaveTypeId: 'lt_cl',
      adjacentLeaveTypeName: 'Casual Leave',
    }

    // 1. UNCONFIGURED -> blocked
    const unconf = computeCrossRequestSandwich({
      requestLeaveTypeId: 'lt_sl',
      internalComputation: mondayInternal,
      precedingGap: gap,
      followingGap: null,
      alreadyAttributedDates: new Set(),
      mixedPolicy: MIXED_LEAVE_SANDWICH_POLICY.UNCONFIGURED,
    })
    expect(unconf.mixedPolicyBlocked).toBe(true)

    // 2. PRECEDING -> charges lt_cl (externalDeductions), lt_sl deducts 1.00
    const prec = computeCrossRequestSandwich({
      requestLeaveTypeId: 'lt_sl',
      internalComputation: mondayInternal,
      precedingGap: gap,
      followingGap: null,
      alreadyAttributedDates: new Set(),
      mixedPolicy: MIXED_LEAVE_SANDWICH_POLICY.PRECEDING,
    })
    expect(formatLeaveDays(prec.totalDeductibleDays)).toBe('1.00')
    expect(prec.externalDeductions).toHaveLength(1)
    expect(prec.externalDeductions[0]?.leaveTypeId).toBe('lt_cl')
    expect(formatLeaveDays(prec.externalDeductions[0]?.days)).toBe('2.00')

    // 3. FOLLOWING -> charges lt_sl (current request is following)
    const foll = computeCrossRequestSandwich({
      requestLeaveTypeId: 'lt_sl',
      internalComputation: mondayInternal,
      precedingGap: gap,
      followingGap: null,
      alreadyAttributedDates: new Set(),
      mixedPolicy: MIXED_LEAVE_SANDWICH_POLICY.FOLLOWING,
    })
    expect(formatLeaveDays(foll.totalDeductibleDays)).toBe('3.00')
    expect(foll.externalDeductions).toHaveLength(0)

    // 4. LOP -> charges 1.00 to lt_sl + 2.00 lopSandwichDays
    const lop = computeCrossRequestSandwich({
      requestLeaveTypeId: 'lt_sl',
      internalComputation: mondayInternal,
      precedingGap: gap,
      followingGap: null,
      alreadyAttributedDates: new Set(),
      mixedPolicy: MIXED_LEAVE_SANDWICH_POLICY.LOP,
    })
    expect(formatLeaveDays(lop.totalDeductibleDays)).toBe('1.00')
    expect(formatLeaveDays(lop.lopSandwichDays)).toBe('2.00')

    // 5. EXEMPT -> charges 1.00 total, 0.00 sandwich, 0.00 LOP
    const exempt = computeCrossRequestSandwich({
      requestLeaveTypeId: 'lt_sl',
      internalComputation: mondayInternal,
      precedingGap: gap,
      followingGap: null,
      alreadyAttributedDates: new Set(),
      mixedPolicy: MIXED_LEAVE_SANDWICH_POLICY.EXEMPT,
    })
    expect(formatLeaveDays(exempt.totalDeductibleDays)).toBe('1.00')
    expect(formatLeaveDays(exempt.ownSandwichDays)).toBe('0.00')
    expect(formatLeaveDays(exempt.lopSandwichDays)).toBe('0.00')
  })

  it('detects calendar drift even when total deductible days remain equal', () => {
    const origBreakdown = [
      {
        dateKey: '2026-12-04',
        status: LEAVE_DAY_STATUS.WORKING_DAY,
        counted: true,
        reason: LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY,
        chargeTarget: 'SELF' as const,
      },
      {
        dateKey: '2026-12-05',
        status: LEAVE_DAY_STATUS.WORKING_DAY,
        counted: true,
        reason: LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY,
        chargeTarget: 'SELF' as const,
      },
      {
        dateKey: '2026-12-07',
        status: LEAVE_DAY_STATUS.WORKING_DAY,
        counted: true,
        reason: LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY,
        chargeTarget: 'SELF' as const,
      },
    ]

    // Suppose Sat 2026-12-05 changed from WORKING_DAY to WEEK_OFF (now SANDWICH_DAY).
    // Total deductible days is STILL 3.00!
    const revisedInternal = computeLeaveDays([
      { dateKey: '2026-12-04', status: LEAVE_DAY_STATUS.WORKING_DAY },
      { dateKey: '2026-12-05', status: LEAVE_DAY_STATUS.WEEK_OFF },
      { dateKey: '2026-12-07', status: LEAVE_DAY_STATUS.WORKING_DAY },
    ])
    const revised = computeCrossRequestSandwich({
      requestLeaveTypeId: 'lt_cl',
      internalComputation: revisedInternal,
      precedingGap: null,
      followingGap: null,
      alreadyAttributedDates: new Set(),
      mixedPolicy: MIXED_LEAVE_SANDWICH_POLICY.EXEMPT,
    })

    expect(formatLeaveDays(revised.totalDeductibleDays)).toBe('3.00')
    expect(
      hasDeductionDrift({
        storedDeductibleDays: '3.00',
        storedLopSandwichDays: '0.00',
        storedBreakdown: origBreakdown,
        revised,
      })
    ).toBe(true)
  })

  it('reconcileNeighborBreakdown reconciles only affected gap dates and preserves unrelated side allocations', () => {
    // Neighbor Mon (2026-12-07) has BOTH preceding Sat/Sun (2026-12-05, 2026-12-06) charged to lt_cl
    // AND following Sat/Sun (2026-12-12, 2026-12-13) charged to SELF.
    const monPayload = serializeDeductionPayload(
      [
        {
          dateKey: '2026-12-05',
          status: LEAVE_DAY_STATUS.WEEK_OFF,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'OTHER_LEAVE_TYPE',
        },
        {
          dateKey: '2026-12-06',
          status: LEAVE_DAY_STATUS.WEEK_OFF,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'OTHER_LEAVE_TYPE',
        },
        {
          dateKey: '2026-12-07',
          status: LEAVE_DAY_STATUS.WORKING_DAY,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY,
          chargeTarget: 'SELF',
        },
        {
          dateKey: '2026-12-12',
          status: LEAVE_DAY_STATUS.WEEK_OFF,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'SELF',
        },
        {
          dateKey: '2026-12-13',
          status: LEAVE_DAY_STATUS.WEEK_OFF,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'SELF',
        },
      ],
      [
        {
          leaveTypeId: 'lt_cl',
          leaveTypeName: 'Casual Leave',
          days: '2.00',
          dates: ['2026-12-05', '2026-12-06'],
        },
      ]
    )

    // Cancel ONLY the preceding Friday (2026-12-04)
    const res = reconcileNeighborBreakdown({
      cancelledStartKey: '2026-12-04',
      cancelledEndKey: '2026-12-04',
      neighborStartKey: '2026-12-07',
      neighborEndKey: '2026-12-07',
      deductibleDays: '3.00',
      sandwichDays: '2.00',
      lopSandwichDays: '0.00',
      deductionBreakdown: monPayload,
      sandwichAttributedDates: ['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13'],
    })

    expect(res.changed).toBe(true)
    expect(res.affectedDates).toEqual(['2026-12-05', '2026-12-06'])
    expect(formatLeaveDays(res.ownRefund)).toBe('0.00')
    expect(formatLeaveDays(res.nextDeductibleDays)).toBe('3.00')
    expect(formatLeaveDays(res.nextSandwichDays)).toBe('2.00')
    expect(res.externalRefunds).toHaveLength(1)
    expect(res.externalRefunds[0]?.leaveTypeId).toBe('lt_cl')
    expect(formatLeaveDays(res.externalRefunds[0]?.days)).toBe('2.00')
    expect(res.nextExternalDeductions).toEqual([])
    expect(res.nextAttributedDates).toEqual(['2026-12-12', '2026-12-13'])
  })

  it('reconcileNeighborBreakdown preserves weekend sandwich when an unrelated earlier or later leave is cancelled', () => {
    const monPayload = serializeDeductionPayload(
      [
        {
          dateKey: '2026-12-05',
          status: LEAVE_DAY_STATUS.WEEK_OFF,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'SELF',
        },
        {
          dateKey: '2026-12-06',
          status: LEAVE_DAY_STATUS.WEEK_OFF,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
          chargeTarget: 'SELF',
        },
        {
          dateKey: '2026-12-07',
          status: LEAVE_DAY_STATUS.WORKING_DAY,
          counted: true,
          reason: LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY,
          chargeTarget: 'SELF',
        },
      ],
      []
    )

    // Cancel Wed 2026-12-02 while Fri 2026-12-04 remains APPROVED
    const res = reconcileNeighborBreakdown({
      cancelledStartKey: '2026-12-02',
      cancelledEndKey: '2026-12-02',
      neighborStartKey: '2026-12-07',
      neighborEndKey: '2026-12-07',
      deductibleDays: '3.00',
      sandwichDays: '2.00',
      lopSandwichDays: '0.00',
      deductionBreakdown: monPayload,
      sandwichAttributedDates: ['2026-12-05', '2026-12-06'],
      remainingApprovedRanges: [{ startKey: '2026-12-04', endKey: '2026-12-04' }],
    })

    expect(res.changed).toBe(false)
    expect(res.affectedDates).toEqual([])
    expect(formatLeaveDays(res.ownRefund)).toBe('0.00')
    expect(formatLeaveDays(res.nextDeductibleDays)).toBe('3.00')
    expect(res.nextAttributedDates).toEqual(['2026-12-05', '2026-12-06'])
  })
})
