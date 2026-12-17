import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_TIMEZONE,
  toZonedParts,
  zonedDateKey,
  startOfZonedDay,
  localToUtc,
  normalizeDateKey,
  dateKeyToUtcDate,
} from '@/lib/shared/timezone'
import * as attendanceTimezone from '@/lib/attendance/timezone'
import * as calendarBarrel from '@/lib/calendar'

describe('Shared Timezone & Date Primitives (Phase 2A)', () => {
  it('exposes deterministic pure date/time conversions with Asia/Kolkata default', () => {
    expect(DEFAULT_TIMEZONE).toBe('Asia/Kolkata')
    expect(toZonedParts('2026-06-10T23:30:00Z', 'Asia/Kolkata')).toEqual({
      year: 2026,
      month: 6,
      day: 11,
      hour: 5,
      minute: 0,
    })
    expect(zonedDateKey('2026-06-10T23:30:00Z')).toBe('2026-06-11')
    expect(startOfZonedDay('2026-06-10T23:30:00Z').toISOString()).toBe(
      '2026-06-11T00:00:00.000Z'
    )
    expect(localToUtc(2026, 6, 10, 9, 30, 'Asia/Kolkata')).toBe(
      '2026-06-10T04:00:00.000Z'
    )
    expect(normalizeDateKey('2026-06-10')).toBe('2026-06-10')
    expect(normalizeDateKey('2026-06-10T23:30:00Z')).toBe('2026-06-11')
    expect(dateKeyToUtcDate('2026-06-11').toISOString()).toBe(
      '2026-06-11T00:00:00.000Z'
    )
  })

  it('preserves compatibility re-exports from Attendance and Calendar barrels', () => {
    expect(attendanceTimezone.toZonedParts).toBe(toZonedParts)
    expect(attendanceTimezone.zonedDateKey).toBe(zonedDateKey)
    expect(attendanceTimezone.startOfZonedDay).toBe(startOfZonedDay)
    expect(attendanceTimezone.localToUtc).toBe(localToUtc)

    expect(calendarBarrel.DEFAULT_TIMEZONE).toBe(DEFAULT_TIMEZONE)
    expect(calendarBarrel.normalizeDateKey).toBe(normalizeDateKey)
    expect(calendarBarrel.dateKeyToUtcDate).toBe(dateKeyToUtcDate)
    expect(calendarBarrel.zonedDateKey).toBe(zonedDateKey)
    expect(calendarBarrel.startOfZonedDay).toBe(startOfZonedDay)
  })

  it('enforces timezone module boundaries without forbidding DB access in calendar/resolver.ts', () => {
    const sharedTzPath = path.resolve(process.cwd(), 'src/lib/shared/timezone.ts')
    const sharedTzSource = fs.readFileSync(sharedTzPath, 'utf8')
    expect(sharedTzSource).toMatch(/export function toZonedParts\b/)
    expect(sharedTzSource).toMatch(/export function zonedDateKey\b/)
    expect(sharedTzSource).toMatch(/export function startOfZonedDay\b/)
    expect(sharedTzSource).toMatch(/export function localToUtc\b/)
    expect(sharedTzSource).toMatch(/export function normalizeDateKey\b/)
    expect(sharedTzSource).toMatch(/export function dateKeyToUtcDate\b/)
    expect(sharedTzSource).not.toMatch(/@\/lib\/db/)
    expect(sharedTzSource).not.toMatch(/@prisma\/client/)
    expect(sharedTzSource).not.toMatch(/@\/lib\/(?:attendance|calendar|payroll|settlement|institute|leave|training)/)

    const lockSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/lib/attendance/lock.ts'),
      'utf8'
    )
    expect(lockSource).not.toMatch(/from\s+['"]@\/lib\/calendar/)
    expect(lockSource).toMatch(/from\s+['"]@\/lib\/shared\/timezone['"]/)

    const resolverSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/lib/calendar/resolver.ts'),
      'utf8'
    )
    expect(resolverSource).not.toMatch(/from\s+['"]@\/lib\/attendance/)
    expect(resolverSource).toMatch(/from\s+['"]@\/lib\/shared\/timezone['"]/)

    const constantsSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/lib/constants.ts'),
      'utf8'
    )
    expect(constantsSource).not.toMatch(/from\s+['"]@\/lib\/attendance/)
    expect(constantsSource).toMatch(/from\s+['"]@\/lib\/shared\/timezone['"]/)
  })
})
