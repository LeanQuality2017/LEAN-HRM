import { Prisma, PrismaClient } from '@prisma/client'
import { db } from '@/lib/db'
import { zonedDateKey, startOfZonedDay } from '@/lib/attendance/timezone'

export { zonedDateKey, startOfZonedDay } from '@/lib/attendance/timezone'

export type DayStatus = 'HOLIDAY' | 'WEEK_OFF' | 'WORKING_DAY'

export const DEFAULT_TIMEZONE = 'Asia/Kolkata'

/**
 * Normalizes any Date or ISO/date string into a deterministic YYYY-MM-DD string
 * in the specified IANA timezone (defaults to Asia/Kolkata).
 */
export function normalizeDateKey(date: Date | string, timeZone: string = DEFAULT_TIMEZONE): string {
  if (typeof date === 'string') {
    // If already in YYYY-MM-DD format (no time), return directly
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return date
    }
    const iso = date.includes('T') ? date : `${date}T00:00:00.000Z`
    return zonedDateKey(iso, timeZone)
  }
  return zonedDateKey(date.toISOString(), timeZone)
}

/**
 * Converts a YYYY-MM-DD date key into a UTC Midnight Date for DB storage/lookup.
 */
export function dateKeyToUtcDate(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0))
}

/**
 * Shared calendar resolver: Determines whether a specific date for a company is
 * HOLIDAY, WEEK_OFF, or WORKING_DAY.
 *
 * Evaluation Order:
 * 1. CalendarOverride for that date -> wins if present (HOLIDAY | WEEK_OFF | WORKING_DAY).
 * 2. Company weeklyOffDays (default [0] for Sunday) -> WEEK_OFF.
 * 3. Holiday table -> HOLIDAY.
 * 4. Otherwise -> WORKING_DAY.
 */
export async function getCompanyDayStatus(
  companyId: string,
  date: Date | string,
  tx?: Prisma.TransactionClient | PrismaClient
): Promise<DayStatus> {
  const client = tx || db
  const dateKey = normalizeDateKey(date, DEFAULT_TIMEZONE)
  const normalizedDate = dateKeyToUtcDate(dateKey)
  const [y, m, d] = dateKey.split('-').map(Number)
  const dayOfWeek = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay()

  // 1. Check CalendarOverride (highest priority)
  const override = (client as any).calendarOverride?.findUnique
    ? await (client as any).calendarOverride.findUnique({
        where: {
          companyId_date: {
            companyId,
            date: normalizedDate,
          },
        },
      })
    : null

  if (override) {
    return override.type as DayStatus
  }

  // 2. Check company.weeklyOffDays
  const company = (client as any).company?.findUnique
    ? await (client as any).company.findUnique({
        where: { id: companyId },
        select: { weeklyOffDays: true },
      })
    : null

  const weeklyOffDays = company?.weeklyOffDays?.length ? company.weeklyOffDays : [0]
  if (weeklyOffDays.includes(dayOfWeek)) {
    return 'WEEK_OFF'
  }

  // 3. Check Holiday table
  const holiday = (client as any).holiday?.findFirst
    ? await (client as any).holiday.findFirst({
        where: {
          companyId,
          date: normalizedDate,
        },
      })
    : (client as any).holiday?.findUnique
      ? await (client as any).holiday.findUnique({
          where: {
            companyId_date: {
              companyId,
              date: normalizedDate,
            },
          },
        })
      : null

  if (holiday) {
    return 'HOLIDAY'
  }

  // 4. Default
  return 'WORKING_DAY'
}

export interface WorkingDaysRangeResult {
  totalWorkingDays: number
  workingDates: string[]
  days: Array<{ dateKey: string; status: DayStatus; date: Date }>
}

/**
 * Calculates working days in a date range for a company using the shared resolver rules.
 * Uses batch queries for high performance across full months.
 */
export async function getWorkingDaysInRange(
  companyId: string,
  startDate: Date | string,
  endDate: Date | string,
  tx?: Prisma.TransactionClient | PrismaClient
): Promise<WorkingDaysRangeResult> {
  const client = tx || db
  const startKey = normalizeDateKey(startDate, DEFAULT_TIMEZONE)
  const endKey = normalizeDateKey(endDate, DEFAULT_TIMEZONE)

  const startUtc = dateKeyToUtcDate(startKey)
  const endUtc = dateKeyToUtcDate(endKey)

  if (startUtc.getTime() > endUtc.getTime()) {
    return { totalWorkingDays: 0, workingDates: [], days: [] }
  }

  // 1. Fetch company weeklyOffDays
  const company = (client as any).company?.findUnique
    ? await (client as any).company.findUnique({
        where: { id: companyId },
        select: { weeklyOffDays: true },
      })
    : null
  const weeklyOffDays = company?.weeklyOffDays?.length ? company.weeklyOffDays : [0]

  // 2. Batch fetch all CalendarOverrides in the range
  const overrides = (client as any).calendarOverride?.findMany
    ? await (client as any).calendarOverride.findMany({
        where: {
          companyId,
          date: { gte: startUtc, lte: endUtc },
        },
      })
    : []
  const overrideMap = new Map<string, DayStatus>()
  for (const o of overrides) {
    const k = normalizeDateKey(o.date, DEFAULT_TIMEZONE)
    overrideMap.set(k, o.type as DayStatus)
  }

  // 3. Batch fetch all Holidays in the range
  const holidays = (client as any).holiday?.findMany
    ? await (client as any).holiday.findMany({
        where: {
          companyId,
          date: { gte: startUtc, lte: endUtc },
        },
      })
    : []
  const holidaySet = new Set<string>()
  for (const h of holidays) {
    const k = normalizeDateKey(h.date, DEFAULT_TIMEZONE)
    holidaySet.add(k)
  }

  // 4. Traverse range day by day
  const days: Array<{ dateKey: string; status: DayStatus; date: Date }> = []
  const workingDates: string[] = []

  let curr = new Date(startUtc)
  while (curr.getTime() <= endUtc.getTime()) {
    const y = curr.getUTCFullYear()
    const m = curr.getUTCMonth() + 1
    const d = curr.getUTCDate()
    const mm = String(m).padStart(2, '0')
    const dd = String(d).padStart(2, '0')
    const key = `${y}-${mm}-${dd}`
    const dayOfWeek = curr.getUTCDay()
    const dateObj = new Date(curr)

    let status: DayStatus
    if (overrideMap.has(key)) {
      status = overrideMap.get(key)!
    } else if (weeklyOffDays.includes(dayOfWeek)) {
      status = 'WEEK_OFF'
    } else if (holidaySet.has(key)) {
      status = 'HOLIDAY'
    } else {
      status = 'WORKING_DAY'
    }

    days.push({ dateKey: key, status, date: dateObj })
    if (status === 'WORKING_DAY') {
      workingDates.push(key)
    }

    // Advance 1 day
    curr.setUTCDate(curr.getUTCDate() + 1)
  }

  return {
    totalWorkingDays: workingDates.length,
    workingDates,
    days,
  }
}
