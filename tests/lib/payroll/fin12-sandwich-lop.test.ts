import { describe, expect, it } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  LEAVE_STATUS,
  MIXED_LEAVE_SANDWICH_POLICY,
  type MixedLeaveSandwichPolicy,
} from '@/lib/constants'
import {
  LEAVE_DAY_COUNT_REASON,
  LEAVE_DAY_STATUS,
  type LeaveDayBreakdown,
  serializeDeductionPayload,
} from '@/lib/leave/calendar'
import { PayrollCalculationError } from '@/lib/payroll/errors'
import { computePayslip } from '@/lib/payroll/engine'
import {
  summarizeAttendance,
  type ApprovedLeaveForSummary,
  type AttendanceRecordForSummary,
} from '@/lib/payroll/inputs'

interface LeaveWithSandwich extends ApprovedLeaveForSummary {
  lopSandwichDays?: Prisma.Decimal | string | number | null
  deductionBreakdown?: Prisma.JsonValue | null
  sandwichAttributedDates?: string[] | null
  mixedPolicySnapshot?: MixedLeaveSandwichPolicy | null
}

function makeLeaveBreakdownRow(
  dateKey: string,
  status: LeaveDayBreakdown['status'],
  counted: boolean,
  reason: LeaveDayBreakdown['reason'],
  chargeTarget: LeaveDayBreakdown['chargeTarget']
): LeaveDayBreakdown {
  return { dateKey, status, counted, reason, chargeTarget }
}

function makeCrossSandwichLeave(params: {
  companyId?: string
  status?: string
  startDate: string
  endDate: string
  deductibleDays?: string
  isUnpaid?: boolean
  sandwichDates: string[]
  chargeTarget: 'LOP' | 'SELF' | 'OTHER_LEAVE_TYPE' | 'EXEMPT'
  lopSandwichDays?: string
  mixedPolicySnapshot?: MixedLeaveSandwichPolicy
  legacyArrayFormat?: boolean
  extraBreakdownRows?: LeaveDayBreakdown[]
  omitBreakdown?: boolean
}): LeaveWithSandwich {
  const days: LeaveDayBreakdown[] = [
    makeLeaveBreakdownRow(
      params.startDate,
      LEAVE_DAY_STATUS.WORKING_DAY,
      true,
      LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY,
      'SELF'
    ),
    ...params.sandwichDates.map((dk) =>
      makeLeaveBreakdownRow(
        dk,
        LEAVE_DAY_STATUS.WEEK_OFF,
        params.chargeTarget !== 'EXEMPT',
        LEAVE_DAY_COUNT_REASON.CROSS_REQUEST_SANDWICH,
        params.chargeTarget
      )
    ),
    ...(params.extraBreakdownRows ?? []),
  ].sort((a, b) => a.dateKey.localeCompare(b.dateKey))

  const lopCount =
    params.lopSandwichDays ??
    (params.chargeTarget === 'LOP'
      ? new Prisma.Decimal(params.sandwichDates.length).toFixed(2)
      : '0.00')

  const payload: Prisma.JsonValue | null = params.omitBreakdown
    ? null
    : params.legacyArrayFormat
      ? (days as unknown as Prisma.JsonValue)
      : (serializeDeductionPayload(days, []) as unknown as Prisma.JsonValue)

  return {
    status: params.status ?? LEAVE_STATUS.APPROVED,
    startDate: params.startDate,
    endDate: params.endDate,
    deductibleDays: params.deductibleDays ?? '1.00',
    lopSandwichDays: new Prisma.Decimal(lopCount),
    deductionBreakdown: payload,
    sandwichAttributedDates: params.chargeTarget === 'EXEMPT' ? [] : [...params.sandwichDates],
    mixedPolicySnapshot: params.mixedPolicySnapshot ?? MIXED_LEAVE_SANDWICH_POLICY.LOP,
    leaveType: {
      isUnpaid: params.isUnpaid ?? false,
      companyId: params.companyId ?? 'LQS',
    },
  }
}

function computeFixed30Gross(
  summary: ReturnType<typeof summarizeAttendance>,
  month: number,
  year: number
): string {
  const line = computePayslip({
    runId: `fin12-${year}-${month}`,
    month,
    year,
    employee: {
      id: 'emp-fin12',
      baseSalary: new Prisma.Decimal('30000.00'),
      statutoryProfile: {
        pfApplicable: false,
        esiApplicable: false,
        ptState: 'MH',
        tdsRegime: 'NEW',
      },
    },
    payRule: {
      workingDaysBasis: 'FIXED_30',
      lopDeductionMode: 'GROSS',
    },
    summary,
  })
  return line.gross.toFixed(2)
}

describe('FIN-12 sandwich LOP payroll integration (unit)', () => {
  it('charges same-month paid cross-request sandwich LOP (Fri CL + Mon SL -> Sat/Sun = 2.00 LOP)', () => {
    const leaves: LeaveWithSandwich[] = [
      {
        status: LEAVE_STATUS.APPROVED,
        startDate: '2026-06-12',
        endDate: '2026-06-12',
        deductibleDays: '1.00',
        lopSandwichDays: new Prisma.Decimal('0.00'),
        deductionBreakdown: serializeDeductionPayload(
          [
            makeLeaveBreakdownRow(
              '2026-06-12',
              LEAVE_DAY_STATUS.WORKING_DAY,
              true,
              LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY,
              'SELF'
            ),
          ],
          []
        ) as unknown as Prisma.JsonValue,
        sandwichAttributedDates: [],
        leaveType: { isUnpaid: false, companyId: 'LQS' },
      },
      makeCrossSandwichLeave({
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13', '2026-06-14'],
        chargeTarget: 'LOP',
      }),
    ]

    const summary = summarizeAttendance([], leaves, {
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })

    expect(summary.lopDays.toFixed(2)).toBe('2.00')
    expect(computeFixed30Gross(summary, 6, 2026)).toBe('28000.00')
  })

  it('splits cross-month sandwich LOP by business date (Jan 31 in Jan, Feb 1 in Feb)', () => {
    const leaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-02-02',
        endDate: '2026-02-02',
        sandwichDates: ['2026-01-31', '2026-02-01'],
        chargeTarget: 'LOP',
      }),
    ]

    const janSummary = summarizeAttendance([], leaves, {
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    const febSummary = summarizeAttendance([], leaves, {
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })

    expect(janSummary.lopDays.toFixed(2)).toBe('1.00')
    expect(computeFixed30Gross(janSummary, 1, 2026)).toBe('29000.00')
    expect(febSummary.lopDays.toFixed(2)).toBe('1.00')
    expect(computeFixed30Gross(febSummary, 2, 2026)).toBe('29000.00')
  })

  it('attributes wide-gap sandwich LOP whose originating leave is completely outside the target month', () => {
    const leaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-02-10',
        endDate: '2026-02-10',
        sandwichDates: ['2026-01-30', '2026-01-31'],
        chargeTarget: 'LOP',
      }),
    ]

    const janSummary = summarizeAttendance([], leaves, {
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    const febSummary = summarizeAttendance([], leaves, {
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })

    expect(janSummary.lopDays.toFixed(2)).toBe('2.00')
    expect(computeFixed30Gross(janSummary, 1, 2026)).toBe('28000.00')
    expect(febSummary.lopDays.toFixed(2)).toBe('0.00')
    expect(computeFixed30Gross(febSummary, 2, 2026)).toBe('30000.00')
  })

  it('splits Dec-Jan year boundary and Mar-Apr FY boundary accurately', () => {
    const yearBoundaryLeaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-01-02',
        endDate: '2026-01-02',
        sandwichDates: ['2025-12-31', '2026-01-01'],
        chargeTarget: 'LOP',
      }),
    ]
    const decSummary = summarizeAttendance([], yearBoundaryLeaves, {
      periodStart: '2025-12-01',
      periodEnd: '2025-12-31',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    const janSummary = summarizeAttendance([], yearBoundaryLeaves, {
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    expect(decSummary.lopDays.toFixed(2)).toBe('1.00')
    expect(janSummary.lopDays.toFixed(2)).toBe('1.00')
    expect(computeFixed30Gross(decSummary, 12, 2025)).toBe('29000.00')
    expect(computeFixed30Gross(janSummary, 1, 2026)).toBe('29000.00')

    const fyBoundaryLeaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-04-02',
        endDate: '2026-04-02',
        sandwichDates: ['2026-03-31', '2026-04-01'],
        chargeTarget: 'LOP',
      }),
    ]
    const marSummary = summarizeAttendance([], fyBoundaryLeaves, {
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    const aprSummary = summarizeAttendance([], fyBoundaryLeaves, {
      periodStart: '2026-04-01',
      periodEnd: '2026-04-30',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    expect(marSummary.lopDays.toFixed(2)).toBe('1.00')
    expect(aprSummary.lopDays.toFixed(2)).toBe('1.00')
    expect(computeFixed30Gross(marSummary, 3, 2026)).toBe('29000.00')
    expect(computeFixed30Gross(aprSummary, 4, 2026)).toBe('29000.00')
  })

  it('handles leap-year Feb 2024 (28/29 + Mar 1) and non-leap Feb 2026 (28 + Mar 1)', () => {
    const leapLeaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2024-03-02',
        endDate: '2024-03-02',
        sandwichDates: ['2024-02-28', '2024-02-29', '2024-03-01'],
        chargeTarget: 'LOP',
      }),
    ]
    const feb24 = summarizeAttendance([], leapLeaves, {
      periodStart: '2024-02-01',
      periodEnd: '2024-02-29',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    const mar24 = summarizeAttendance([], leapLeaves, {
      periodStart: '2024-03-01',
      periodEnd: '2024-03-31',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    expect(feb24.lopDays.toFixed(2)).toBe('2.00')
    expect(mar24.lopDays.toFixed(2)).toBe('1.00')

    const nonLeapLeaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-03-02',
        endDate: '2026-03-02',
        sandwichDates: ['2026-02-28', '2026-03-01'],
        chargeTarget: 'LOP',
      }),
    ]
    const feb26 = summarizeAttendance([], nonLeapLeaves, {
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    const mar26 = summarizeAttendance([], nonLeapLeaves, {
      periodStart: '2026-03-01',
      periodEnd: '2026-03-31',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    expect(feb26.lopDays.toFixed(2)).toBe('1.00')
    expect(mar26.lopDays.toFixed(2)).toBe('1.00')
  })

  it.each([
    [MIXED_LEAVE_SANDWICH_POLICY.PRECEDING, 'OTHER_LEAVE_TYPE', '0.00', '30000.00'],
    [MIXED_LEAVE_SANDWICH_POLICY.FOLLOWING, 'OTHER_LEAVE_TYPE', '0.00', '30000.00'],
    [MIXED_LEAVE_SANDWICH_POLICY.EXEMPT, 'EXEMPT', '0.00', '30000.00'],
    [MIXED_LEAVE_SANDWICH_POLICY.LOP, 'LOP', '2.00', '28000.00'],
  ] as const)(
    'only charges payroll LOP for policy=%s (chargeTarget=%s)',
    (policy, chargeTarget, expectedLop, expectedGross) => {
      const leaves: LeaveWithSandwich[] = [
        makeCrossSandwichLeave({
          startDate: '2026-06-15',
          endDate: '2026-06-15',
          sandwichDates: ['2026-06-13', '2026-06-14'],
          chargeTarget,
          mixedPolicySnapshot: policy,
        }),
      ]
      const summary = summarizeAttendance([], leaves, {
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
        companyId: 'LQS',
        timeZone: 'Asia/Kolkata',
      })
      expect(summary.lopDays.toFixed(2)).toBe(expectedLop)
      expect(computeFixed30Gross(summary, 6, 2026)).toBe(expectedGross)
    }
  )

  it('ignores non-APPROVED leaves (PENDING, REJECTED, CANCELLED) carrying preview lopSandwichDays', () => {
    const leaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        status: LEAVE_STATUS.PENDING,
        startDate: '2026-06-08',
        endDate: '2026-06-08',
        sandwichDates: ['2026-06-06', '2026-06-07'],
        chargeTarget: 'LOP',
      }),
      makeCrossSandwichLeave({
        status: LEAVE_STATUS.REJECTED,
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13', '2026-06-14'],
        chargeTarget: 'LOP',
      }),
      makeCrossSandwichLeave({
        status: LEAVE_STATUS.CANCELLED,
        startDate: '2026-06-22',
        endDate: '2026-06-22',
        sandwichDates: ['2026-06-20', '2026-06-21'],
        chargeTarget: 'LOP',
      }),
    ]
    const summary = summarizeAttendance([], leaves, {
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    expect(summary.lopDays.toFixed(2)).toBe('0.00')
    expect(computeFixed30Gross(summary, 6, 2026)).toBe('30000.00')
  })

  it('deduplicates sandwich LOP against ABSENT/LOP/HALF_DAY attendance, unpaid leave, and duplicate LOP rows (cap 1.00/day)', () => {
    const attendances: AttendanceRecordForSummary[] = [
      { date: '2026-06-13', status: 'ABSENT', isLop: true, checkIn: null, checkOut: null },
      { date: '2026-06-14', status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null },
      { date: '2026-06-16', status: 'LOP', isLop: true, checkIn: null, checkOut: null },
      { date: '2026-06-17', status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null },
    ]
    const leaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13', '2026-06-14'],
        chargeTarget: 'LOP',
      }),
      // Duplicate LOP sandwich attribution for 2026-06-13 and 2026-06-16
      makeCrossSandwichLeave({
        startDate: '2026-06-18',
        endDate: '2026-06-18',
        sandwichDates: ['2026-06-13', '2026-06-16'],
        chargeTarget: 'LOP',
      }),
      // Overlapping unpaid leave on 2026-06-14
      {
        status: LEAVE_STATUS.APPROVED,
        startDate: '2026-06-14',
        endDate: '2026-06-14',
        deductibleDays: '1.00',
        leaveType: { isUnpaid: true, companyId: 'LQS' },
      },
    ]

    const summary = summarizeAttendance(attendances, leaves, {
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    // Unique LOP dates: 06-13 (1.00), 06-14 (1.00), 06-16 (1.00), 06-17 (0.50) = 3.50
    expect(summary.lopDays.toFixed(2)).toBe('3.50')
    expect(computeFixed30Gross(summary, 6, 2026)).toBe('26500.00')
  })

  it('preserves legitimate 0.50 unpaid leave deduction alongside 1.00 sandwich LOP', () => {
    const leaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-14'],
        chargeTarget: 'LOP',
      }),
      {
        status: LEAVE_STATUS.APPROVED,
        startDate: '2026-06-18',
        endDate: '2026-06-18',
        deductibleDays: '0.50',
        leaveType: { isUnpaid: true, companyId: 'LQS' },
      },
    ]

    const summary = summarizeAttendance([], leaves, {
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    expect(summary.lopDays.toFixed(2)).toBe('1.50')
    expect(computeFixed30Gross(summary, 6, 2026)).toBe('28500.00')
  })

  it('isolates sandwich LOP by companyId and respects joinedAt/exitDate boundaries', () => {
    const leaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        companyId: 'LKE',
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13', '2026-06-14'],
        chargeTarget: 'LOP',
      }),
      makeCrossSandwichLeave({
        companyId: 'LQS',
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        // 06-06 before join, 06-14 inside window, 06-28 after exit
        sandwichDates: ['2026-06-06', '2026-06-14', '2026-06-28'],
        chargeTarget: 'LOP',
      }),
    ]

    const summary = summarizeAttendance([], leaves, {
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
      joinedAt: '2026-06-10',
      exitDate: '2026-06-25',
    })
    expect(summary.lopDays.toFixed(2)).toBe('1.00')
  })

  it('supports legacy array-form deductionBreakdown when counts match lopSandwichDays', () => {
    const leaves: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13', '2026-06-14'],
        chargeTarget: 'LOP',
        legacyArrayFormat: true,
      }),
    ]
    const summary = summarizeAttendance([], leaves, {
      periodStart: '2026-06-01',
      periodEnd: '2026-06-30',
      companyId: 'LQS',
      timeZone: 'Asia/Kolkata',
    })
    expect(summary.lopDays.toFixed(2)).toBe('2.00')
  })

  it('fails closed with PayrollCalculationError on ambiguous or contradictory legacy sandwich LOP snapshots', () => {
    const missingBreakdown: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13', '2026-06-14'],
        chargeTarget: 'LOP',
        lopSandwichDays: '2.00',
        omitBreakdown: true,
      }),
    ]
    expect(() =>
      summarizeAttendance([], missingBreakdown, {
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
        companyId: 'LQS',
      })
    ).toThrow(PayrollCalculationError)

    const mismatchCount: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13'],
        chargeTarget: 'LOP',
        lopSandwichDays: '2.00',
      }),
    ]
    expect(() =>
      summarizeAttendance([], mismatchCount, {
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
        companyId: 'LQS',
      })
    ).toThrow(PayrollCalculationError)

    const contradictoryZero: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13'],
        chargeTarget: 'LOP',
        lopSandwichDays: '0.00',
      }),
    ]
    expect(() =>
      summarizeAttendance([], contradictoryZero, {
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
        companyId: 'LQS',
      })
    ).toThrow(PayrollCalculationError)

    const fractionalStored: LeaveWithSandwich[] = [
      makeCrossSandwichLeave({
        startDate: '2026-06-15',
        endDate: '2026-06-15',
        sandwichDates: ['2026-06-13'],
        chargeTarget: 'LOP',
        lopSandwichDays: '1.50',
      }),
    ]
    expect(() =>
      summarizeAttendance([], fractionalStored, {
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
        companyId: 'LQS',
      })
    ).toThrow(PayrollCalculationError)
  })

  it('preserves FIN-04 paid-leave regression protection (stale isLop on LEAVE row ignored)', () => {
    const paidFull = summarizeAttendance(
      [{ date: '2026-06-15', status: 'LEAVE', isLop: true, checkIn: null, checkOut: null }],
      [
        {
          startDate: '2026-06-15',
          endDate: '2026-06-15',
          status: LEAVE_STATUS.APPROVED,
          deductibleDays: '1.00',
          leaveType: { companyId: 'LQS', isUnpaid: false },
        },
      ],
      { companyId: 'LQS' }
    )
    expect(paidFull.lopDays.toFixed(2)).toBe('0.00')
    expect(computeFixed30Gross(paidFull, 6, 2026)).toBe('30000.00')

    const unpaidHalf = summarizeAttendance(
      [{ date: '2026-06-15', status: 'LEAVE', isLop: true, checkIn: null, checkOut: null }],
      [
        {
          startDate: '2026-06-15',
          endDate: '2026-06-15',
          status: LEAVE_STATUS.APPROVED,
          deductibleDays: '0.50',
          leaveType: { companyId: 'LQS', isUnpaid: true },
        },
      ],
      { companyId: 'LQS' }
    )
    expect(unpaidHalf.lopDays.toFixed(2)).toBe('0.50')
    expect(computeFixed30Gross(unpaidHalf, 6, 2026)).toBe('29500.00')
  })
})
