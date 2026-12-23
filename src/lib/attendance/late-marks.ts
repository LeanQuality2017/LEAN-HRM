import { Prisma } from '@prisma/client'
import { DEFAULT_TIMEZONE, normalizeDateKey } from '@/lib/shared/timezone'

export const LATE_MARKS_PER_HALF_DAY = 3
export const DEFAULT_HALF_DAY_THRESHOLD_MINUTES = 240 // 4 hours

export interface LateMarkAttendanceInput {
  date?: Date | string | null
  status: string
  lateMinutes?: number | null
  isLop?: boolean
}

export interface MonthlyLateMarkSummary {
  eligibleLateCount: number
  halfDayDeductionsCount: number
  lateMarkLopDays: Prisma.Decimal
  remainingToNextDeduction: number
  eligibleDates: string[]
}

const ZERO = new Prisma.Decimal('0.00')
const HALF = new Prisma.Decimal('0.50')

/**
 * Pure monthly late-mark deduction calculator (L02).
 *
 * Rules:
 * - Only working days classified as `LATE` count as eligible late marks.
 * - `HOLIDAY`, `WEEK_OFF`, `LEAVE`, `ABSENT`, `HALF_DAY` (already 0.50 LOP),
 *   `PRESENT`, `WFH`, and `LOP` are excluded so there is never a double penalty.
 * - Deduplicates by business-calendar dateKey so a date can never count twice.
 * - Every 3 eligible late marks in a month triggers 1 half-day deduction (0.50 LOP).
 */
export function computeMonthlyLateMarkSummary(
  records: readonly LateMarkAttendanceInput[],
  timeZone: string = DEFAULT_TIMEZONE
): MonthlyLateMarkSummary {
  const seenDates = new Set<string>()

  for (const rec of records) {
    if (rec.status !== 'LATE') continue
    if (rec.date == null) continue
    const dk = normalizeDateKey(rec.date, timeZone)
    seenDates.add(dk)
  }

  const eligibleDates = Array.from(seenDates).sort()
  const eligibleLateCount = eligibleDates.length
  const halfDayDeductionsCount = Math.floor(eligibleLateCount / LATE_MARKS_PER_HALF_DAY)
  const lateMarkLopDays =
    halfDayDeductionsCount > 0
      ? new Prisma.Decimal(halfDayDeductionsCount).mul(HALF).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      : ZERO

  const mod = eligibleLateCount % LATE_MARKS_PER_HALF_DAY
  const remainingToNextDeduction = LATE_MARKS_PER_HALF_DAY - mod

  return {
    eligibleLateCount,
    halfDayDeductionsCount,
    lateMarkLopDays,
    remainingToNextDeduction,
    eligibleDates,
  }
}
