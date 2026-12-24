import { describe, it, expect } from 'vitest'
import {
  formatGreetingLine,
  getTimeZoneGreeting,
  type TimeZoneGreeting,
} from '@/lib/greeting'
import { localToUtc } from '@/lib/shared/timezone'

function ist(hour: number, minute: number): Date {
  return new Date(localToUtc(2026, 12, 24, hour, minute, 'Asia/Kolkata'))
}

describe('timezone-aware greeting', () => {
  it('maps Asia/Kolkata local time boundaries exactly', () => {
    const cases: Array<[number, number, TimeZoneGreeting]> = [
      [4, 59, 'Welcome back'],
      [5, 0, 'Good Morning'],
      [11, 59, 'Good Morning'],
      [12, 0, 'Good Afternoon'],
      [16, 59, 'Good Afternoon'],
      [17, 0, 'Good Evening'],
      [20, 59, 'Good Evening'],
      [21, 0, 'Welcome back'],
      [23, 59, 'Welcome back'],
      [0, 0, 'Welcome back'],
    ]

    for (const [hour, minute, expected] of cases) {
      expect(getTimeZoneGreeting('Asia/Kolkata', ist(hour, minute))).toBe(expected)
    }
  })

  it('uses the company timezone for the same UTC instant', () => {
    const instant = new Date('2026-12-24T12:00:00.000Z')
    // 12:00 UTC = 17:30 IST (Evening) = 07:00 New York (Morning)
    expect(getTimeZoneGreeting('Asia/Kolkata', instant)).toBe('Good Evening')
    expect(getTimeZoneGreeting('America/New_York', instant)).toBe('Good Morning')
  })

  it('falls back to Asia/Kolkata for missing or invalid timezones', () => {
    const instant = ist(9, 0)
    expect(getTimeZoneGreeting(null, instant)).toBe('Good Morning')
    expect(getTimeZoneGreeting('', instant)).toBe('Good Morning')
    expect(getTimeZoneGreeting('Not/A_Zone', instant)).toBe('Good Morning')
  })

  it('formats greeting lines deterministically', () => {
    expect(formatGreetingLine('Good Morning', 'Asha')).toBe('Good Morning, Asha')
  })
})
