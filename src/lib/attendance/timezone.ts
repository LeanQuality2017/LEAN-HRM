import { Prisma } from '@prisma/client'
import {
  toZonedParts,
  localToUtc,
  type ZonedParts,
} from '@/lib/shared/timezone'

export {
  toZonedParts,
  zonedDateKey,
  startOfZonedDay,
  localToUtc,
  type ZonedParts,
} from '@/lib/shared/timezone'

export interface ShiftLike {
  startTime: string // "HH:mm" in company local time
  endTime: string   // "HH:mm"; if endTime <= startTime shift is overnight
  breakMinutes?: number
  graceMinutes?: number
  halfDayThresholdMinutes?: number
  weekoffMultiplier?: Prisma.Decimal | number | string
}

/**
 * Resolves the UTC start and end instants for a given dateKey and shift times.
 * Handles overnight shifts: if endTime <= startTime, endUtc is projected onto the next local day.
 */
export function shiftWindowFor(
  dateKey: string,
  startTime: string,
  endTime: string,
  timeZone: string
): { startUtc: string; endUtc: string } {
  const [yearStr, monthStr, dayStr] = dateKey.split('-')
  const year = parseInt(yearStr, 10)
  const month = parseInt(monthStr, 10)
  const day = parseInt(dayStr, 10)

  const [sH, sM] = startTime.split(':').map((s) => parseInt(s, 10))
  const [eH, eM] = endTime.split(':').map((s) => parseInt(s, 10))

  const startUtc = localToUtc(year, month, day, sH, sM, timeZone)

  const isOvernight = eH < sH || (eH === sH && eM <= sM)
  if (isOvernight) {
    const nextDayDate = new Date(Date.UTC(year, month - 1, day) + 86400000)
    const nextYear = nextDayDate.getUTCFullYear()
    const nextMonth = nextDayDate.getUTCMonth() + 1
    const nextDay = nextDayDate.getUTCDate()
    const endUtc = localToUtc(nextYear, nextMonth, nextDay, eH, eM, timeZone)
    return { startUtc, endUtc }
  }

  const endUtc = localToUtc(year, month, day, eH, eM, timeZone)
  return { startUtc, endUtc }
}

/**
 * Determines whether a check-in is late compared to the scheduled shift start + graceMinutes.
 */
export function isLate(
  actualCheckInUtc: string,
  dateKey: string,
  shift: ShiftLike,
  timeZone: string
): boolean {
  const { startUtc } = shiftWindowFor(dateKey, shift.startTime, shift.endTime, timeZone)
  const startMs = new Date(startUtc).getTime()
  const graceMs = (shift.graceMinutes ?? 0) * 60 * 1000
  const actualCheckInMs = new Date(actualCheckInUtc).getTime()
  return actualCheckInMs > startMs + graceMs
}

/**
 * Computes overtime hours worked beyond the scheduled shift duration in Decimal(6,2).
 * Subtracts breakMinutes; never returns negative; returns 0.00 if either punch is missing.
 */
export function overtimeHours(
  actualCheckInUtc: string | null | undefined,
  actualCheckOutUtc: string | null | undefined,
  shift: ShiftLike
): Prisma.Decimal {
  if (!actualCheckInUtc || !actualCheckOutUtc) {
    return new Prisma.Decimal('0.00')
  }

  const inMs = new Date(actualCheckInUtc).getTime()
  const outMs = new Date(actualCheckOutUtc).getTime()
  const diffMs = outMs - inMs
  if (diffMs <= 0) {
    return new Prisma.Decimal('0.00')
  }

  const grossWorkedMinutes = diffMs / 60000
  const breakMinutes = shift.breakMinutes ?? 0
  const netWorkedMinutes = Math.max(0, grossWorkedMinutes - breakMinutes)

  // Calculate scheduled shift span in minutes
  const [sH, sM] = shift.startTime.split(':').map((s) => parseInt(s, 10))
  const [eH, eM] = shift.endTime.split(':').map((s) => parseInt(s, 10))
  let schedMinutes = (eH * 60 + eM) - (sH * 60 + sM)
  if (schedMinutes <= 0) {
    schedMinutes += 24 * 60
  }

  const otMinutes = Math.max(0, netWorkedMinutes - schedMinutes)
  return new Prisma.Decimal(otMinutes)
    .div(new Prisma.Decimal(60))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

