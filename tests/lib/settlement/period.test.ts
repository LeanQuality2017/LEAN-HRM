import { describe, it, expect } from 'vitest'
import { exitMonthPayrollPeriod } from '@/lib/settlement/period'

describe('Full and Final exit-month payroll period', () => {
  it('resolves the calendar month of a mid-month exit date', () => {
    expect(exitMonthPayrollPeriod(new Date('2026-12-15T00:00:00.000Z'))).toEqual({
      month: 12,
      year: 2026,
    })
  })

  it('resolves the month in the company timezone, not UTC', () => {
    // 2026-12-31 20:00 UTC is 2027-01-01 01:30 in Asia/Kolkata
    expect(exitMonthPayrollPeriod(new Date('2026-12-31T20:00:00.000Z'))).toEqual({
      month: 1,
      year: 2027,
    })
  })

  it('accepts an ISO date string', () => {
    expect(exitMonthPayrollPeriod('2026-04-01')).toEqual({ month: 4, year: 2026 })
  })

  it('honours an explicit company timezone', () => {
    // 2026-12-31 20:00 UTC is still 2026-12-31 in UTC
    expect(exitMonthPayrollPeriod(new Date('2026-12-31T20:00:00.000Z'), 'UTC')).toEqual({
      month: 12,
      year: 2026,
    })
  })
})
