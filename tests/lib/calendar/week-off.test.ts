import { describe, it, expect } from 'vitest'
import {
  WEEKDAY_OPTIONS,
  DEFAULT_WEEKLY_OFF_DAYS,
  COMPANY_WEEK_OFF_POLICY,
  normalizeWeeklyOffDays,
  formatWeeklyOffDays,
  workingDaysPerWeek,
} from '@/lib/calendar/week-off'
import { companyWeekOffUpdateSchema } from '@/lib/validation'

describe('Week-off pure domain helpers', () => {
  it('defines canonical Sunday-only policy for LQS, LKE, and YBW', () => {
    expect(DEFAULT_WEEKLY_OFF_DAYS).toEqual([0])
    expect(COMPANY_WEEK_OFF_POLICY).toEqual({
      LQS: [0],
      LKE: [0],
      YBW: [0],
    })
    expect(WEEKDAY_OPTIONS).toHaveLength(7)
    expect(WEEKDAY_OPTIONS[0]).toEqual({ value: 0, label: 'Sunday', shortLabel: 'Sun' })
    expect(WEEKDAY_OPTIONS[6]).toEqual({ value: 6, label: 'Saturday', shortLabel: 'Sat' })
  })

  it('normalizes null, empty, unsorted, duplicate, and out-of-range inputs', () => {
    expect(normalizeWeeklyOffDays(null)).toEqual([0])
    expect(normalizeWeeklyOffDays(undefined)).toEqual([0])
    expect(normalizeWeeklyOffDays([])).toEqual([0])
    expect(normalizeWeeklyOffDays([-1, 7, 1.5])).toEqual([0])
    expect(normalizeWeeklyOffDays([6, 0, 6, -2, 3, 9])).toEqual([0, 3, 6])
  })

  it('formats weekly off days and computes working days per week', () => {
    expect(formatWeeklyOffDays([0])).toBe('Sunday')
    expect(formatWeeklyOffDays([6, 0])).toBe('Sunday, Saturday')
    expect(formatWeeklyOffDays(null)).toBe('Sunday')

    expect(workingDaysPerWeek([0])).toBe(6)
    expect(workingDaysPerWeek([0, 6])).toBe(5)
    expect(workingDaysPerWeek(undefined)).toBe(6)
  })

  it('validates companyWeekOffUpdateSchema edge cases', () => {
    expect(
      companyWeekOffUpdateSchema.safeParse({
        companyId: 'comp_lqs',
        weeklyOffDays: [0, 6],
      }).success
    ).toBe(true)

    expect(
      companyWeekOffUpdateSchema.safeParse({
        companyId: '',
        weeklyOffDays: [0],
      }).success
    ).toBe(false)

    expect(
      companyWeekOffUpdateSchema.safeParse({
        companyId: 'comp_lqs',
        weeklyOffDays: [],
      }).success
    ).toBe(false)

    expect(
      companyWeekOffUpdateSchema.safeParse({
        companyId: 'comp_lqs',
        weeklyOffDays: [0, 1, 2, 3, 4, 5, 6],
      }).success
    ).toBe(false)

    expect(
      companyWeekOffUpdateSchema.safeParse({
        companyId: 'comp_lqs',
        weeklyOffDays: [0, 0],
      }).success
    ).toBe(false)
  })
})
