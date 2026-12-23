import { describe, it, expect } from 'vitest'
import {
  computeLeaveDays,
  enumerateDateKeys,
  enumerateSaturdaysOfMonth,
  isSaturdayKey,
  LEAVE_DAY_COUNT_REASON,
  LEAVE_DAY_STATUS,
  monthDateKeyBounds,
  type LeaveCalendarDay,
} from '@/lib/leave/calendar'

function day(dateKey: string, status: LeaveCalendarDay['status'], label?: string): LeaveCalendarDay {
  return { dateKey, status, label: label ?? null }
}

describe('L01 leave calendar engine (pure)', () => {
  it('counts working days and ignores the Sunday weekly off', () => {
    // 2026-03-01 is a Sunday, 2026-03-02 Monday, 2026-03-03 Tuesday
    const result = computeLeaveDays([
      day('2026-03-01', LEAVE_DAY_STATUS.WEEK_OFF),
      day('2026-03-02', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-03', LEAVE_DAY_STATUS.WORKING_DAY),
    ])

    expect(result.workingLeaveDays.toFixed(2)).toBe('2.00')
    expect(result.weeklyOffDays.toFixed(2)).toBe('1.00')
    expect(result.sandwichDays.toFixed(2)).toBe('0.00')
    expect(result.totalDeductibleDays.toFixed(2)).toBe('2.00')
    expect(result.hasWorkingDay).toBe(true)
    expect(result.totalCalendarDays).toBe(3)
  })

  it('counts a working Saturday as a leave day', () => {
    // 2026-03-07 is a Saturday
    const result = computeLeaveDays([
      day('2026-03-06', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-07', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-08', LEAVE_DAY_STATUS.WEEK_OFF),
    ])

    expect(result.workingLeaveDays.toFixed(2)).toBe('2.00')
    expect(result.totalDeductibleDays.toFixed(2)).toBe('2.00')
    expect(result.breakdown[1].reason).toBe(LEAVE_DAY_COUNT_REASON.WORKING_LEAVE_DAY)
  })

  it('does not deduct a holiday Saturday that is enclosed between leave days (sandwich)', () => {
    // Friday working, Saturday holiday, Sunday weekly off, Monday working
    const result = computeLeaveDays([
      day('2026-03-06', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-07', LEAVE_DAY_STATUS.HOLIDAY, 'Company retreat'),
      day('2026-03-08', LEAVE_DAY_STATUS.WEEK_OFF),
      day('2026-03-09', LEAVE_DAY_STATUS.WORKING_DAY),
    ])

    expect(result.workingLeaveDays.toFixed(2)).toBe('2.00')
    expect(result.sandwichDays.toFixed(2)).toBe('2.00')
    expect(result.publicHolidayDays.toFixed(2)).toBe('1.00')
    expect(result.weeklyOffDays.toFixed(2)).toBe('1.00')
    expect(result.totalDeductibleDays.toFixed(2)).toBe('4.00')
    expect(result.breakdown[1].reason).toBe(LEAVE_DAY_COUNT_REASON.SANDWICH_DAY)
    expect(result.breakdown[2].reason).toBe(LEAVE_DAY_COUNT_REASON.SANDWICH_DAY)
  })

  it('never deducts leading or trailing non-working days', () => {
    const result = computeLeaveDays([
      day('2026-03-07', LEAVE_DAY_STATUS.HOLIDAY, 'Company retreat'),
      day('2026-03-08', LEAVE_DAY_STATUS.WEEK_OFF),
      day('2026-03-09', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-10', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-11', LEAVE_DAY_STATUS.HOLIDAY, 'Founders day'),
    ])

    expect(result.workingLeaveDays.toFixed(2)).toBe('2.00')
    expect(result.sandwichDays.toFixed(2)).toBe('0.00')
    expect(result.totalDeductibleDays.toFixed(2)).toBe('2.00')
    expect(result.breakdown[0].reason).toBe(LEAVE_DAY_COUNT_REASON.LEADING_NON_WORKING)
    expect(result.breakdown[4].reason).toBe(LEAVE_DAY_COUNT_REASON.TRAILING_NON_WORKING)
  })

  it('counts every enclosed consecutive holiday as a sandwich day', () => {
    const result = computeLeaveDays([
      day('2026-03-02', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-03', LEAVE_DAY_STATUS.HOLIDAY, 'H1'),
      day('2026-03-04', LEAVE_DAY_STATUS.HOLIDAY, 'H2'),
      day('2026-03-05', LEAVE_DAY_STATUS.HOLIDAY, 'H3'),
      day('2026-03-06', LEAVE_DAY_STATUS.WORKING_DAY),
    ])

    expect(result.sandwichDays.toFixed(2)).toBe('3.00')
    expect(result.totalDeductibleDays.toFixed(2)).toBe('5.00')
  })

  it('reports no working day for a range that only contains non-working days', () => {
    const result = computeLeaveDays([
      day('2026-03-07', LEAVE_DAY_STATUS.HOLIDAY, 'Retreat'),
      day('2026-03-08', LEAVE_DAY_STATUS.WEEK_OFF),
    ])

    expect(result.hasWorkingDay).toBe(false)
    expect(result.totalDeductibleDays.toFixed(2)).toBe('0.00')
    expect(result.breakdown[0].reason).toBe(LEAVE_DAY_COUNT_REASON.NO_WORKING_DAY)
  })

  it('keeps weekly offs and public holidays disjoint (no double counting)', () => {
    const result = computeLeaveDays([
      day('2026-03-01', LEAVE_DAY_STATUS.WEEK_OFF),
      day('2026-03-02', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-03', LEAVE_DAY_STATUS.HOLIDAY, 'Holi'),
      day('2026-03-04', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-05', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-06', LEAVE_DAY_STATUS.WORKING_DAY),
      day('2026-03-07', LEAVE_DAY_STATUS.HOLIDAY, 'Retreat'),
      day('2026-03-08', LEAVE_DAY_STATUS.WEEK_OFF),
    ])

    const classified = result.workingLeaveDays
      .add(result.weeklyOffDays)
      .add(result.publicHolidayDays)
    expect(classified.toFixed(2)).toBe('8.00')
    expect(result.totalCalendarDays).toBe(8)
    expect(result.sandwichDays.toFixed(2)).toBe('1.00')
    expect(result.totalDeductibleDays.toFixed(2)).toBe('5.00')
  })

  it('handles ranges that cross a month and a year boundary', () => {
    const keys = enumerateDateKeys('2026-12-30', '2027-01-02')
    expect(keys).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])

    const result = computeLeaveDays(
      keys.map((key) => ({ dateKey: key, status: LEAVE_DAY_STATUS.WORKING_DAY, label: null }))
    )
    expect(result.totalDeductibleDays.toFixed(2)).toBe('4.00')
  })

  it('returns an empty range when the end date precedes the start date', () => {
    expect(enumerateDateKeys('2026-03-10', '2026-03-01')).toEqual([])
  })

  it('lists the Saturdays of a month', () => {
    expect(enumerateSaturdaysOfMonth(2026, 3)).toEqual([
      '2026-03-07', '2026-03-14', '2026-03-21', '2026-03-28',
    ])
    expect(enumerateSaturdaysOfMonth(2026, 2)).toEqual([
      '2026-02-07', '2026-02-14', '2026-02-21', '2026-02-28',
    ])
    expect(enumerateSaturdaysOfMonth(2026, 4)).toEqual([
      '2026-04-04', '2026-04-11', '2026-04-18', '2026-04-25',
    ])
  })

  it('computes month bounds and identifies Saturdays', () => {
    expect(monthDateKeyBounds(2026, 2)).toEqual({ startKey: '2026-02-01', endKey: '2026-02-28' })
    expect(monthDateKeyBounds(2024, 2)).toEqual({ startKey: '2024-02-01', endKey: '2024-02-29' })
    expect(isSaturdayKey('2026-03-07')).toBe(true)
    expect(isSaturdayKey('2026-03-08')).toBe(false)
  })

  it('keeps day values exact (no floating point drift)', () => {
    const days = Array.from({ length: 10 }, (_, index) =>
      day(`2026-03-${String(index + 1).padStart(2, '0')}`, LEAVE_DAY_STATUS.WORKING_DAY)
    )
    const result = computeLeaveDays(days)
    expect(result.totalDeductibleDays.toFixed(2)).toBe('10.00')
    expect(result.totalDeductibleDays.toFixed(2)).toBe('10.00')
  })
})
