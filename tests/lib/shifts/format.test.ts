import { describe, it, expect, vi } from 'vitest'
import { isOvernightShift, formatMultiplier, canDeleteShift, todayInKolkata } from '@/lib/shifts/format'

describe('Shift formatting and guard helpers', () => {
  it('detects overnight shifts when endTime <= startTime', () => {
    expect(isOvernightShift('22:00', '06:00')).toBe(true)
    expect(isOvernightShift('09:30', '09:30')).toBe(true)
    expect(isOvernightShift('09:30', '18:30')).toBe(false)
  })

  it('formats week-off pay multiplier without trailing zeros', () => {
    expect(formatMultiplier('2.00')).toBe('2x')
    expect(formatMultiplier('1.50')).toBe('1.5x')
    expect(formatMultiplier('1.25')).toBe('1.25x')
    expect(formatMultiplier(2)).toBe('2x')
  })

  it('allows deleting a shift only when assignment count is zero', () => {
    expect(canDeleteShift(0)).toBe(true)
    expect(canDeleteShift(1)).toBe(false)
    expect(canDeleteShift(5)).toBe(false)
  })

  it('todayInKolkata returns a valid en-CA date string', () => {
    expect(todayInKolkata()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('todayInKolkata does not return a UTC-derived date near midnight IST', () => {
    // Freeze the clock at 00:30 IST on 2 March 2026. In UTC that instant is
    // 19:00 on 1 March, which is exactly where the old code went wrong.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-01T19:00:00Z')) // = 2026-03-02 00:30 IST
    expect(todayInKolkata()).toBe('2026-03-02')
    expect(new Date().toISOString().slice(0, 10)).toBe('2026-03-01') // proves the bug being fixed
    vi.useRealTimers()
  })
})
