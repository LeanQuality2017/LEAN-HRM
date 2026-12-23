import { Prisma, PrismaClient } from '@prisma/client'
import { db } from '@/lib/db'
import { getWorkingDaysInRange } from '@/lib/calendar'
import { normalizeWeeklyOffDays } from '@/lib/calendar/week-off'
import { normalizeDateKey } from '@/lib/shared/timezone'
import {
  computeLeaveDays,
  enumerateDateKeys,
  enumerateSaturdaysOfMonth,
  LEAVE_DAY_STATUS,
  type LeaveCalendarDay,
  type LeaveComputation,
  type LeaveDayStatus,
} from './calendar'

/**
 * DB-backed orchestration for the L01 working calendar.
 *
 * The pure engine (src/lib/leave/calendar.ts) never touches the database; this
 * runner resolves the company calendar (CalendarOverride -> weekly off policy ->
 * public holiday -> working day) and hands it to the engine.
 */

export type CalendarClient = PrismaClient | Prisma.TransactionClient

export interface SaturdayConfigurationEntry {
  dateKey: string
  dayOfMonth: number
  /** True when the Saturday has an explicit owner decision (override or public holiday). */
  configured: boolean
  /** Raw CalendarOverride type when one exists. */
  overrideType: 'WORKING_DAY' | 'WEEK_OFF' | 'HOLIDAY' | null
  /** Resolved status from the shared calendar resolver. */
  resolvedStatus: LeaveDayStatus
  description: string | null
  holidayName: string | null
}

export interface MonthSaturdayConfiguration {
  companyId: string
  year: number
  month: number
  weeklyOffDays: number[]
  saturdays: SaturdayConfigurationEntry[]
  configuredCount: number
  totalCount: number
}

function utcBoundary(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`)
}

/**
 * Resolves the working-calendar status of every day in an inclusive range for a company.
 * Reuses the shared calendar resolver so leave and attendance always agree.
 */
export async function loadCompanyCalendarDays(
  companyId: string,
  startKey: string,
  endKey: string,
  tx?: CalendarClient
): Promise<LeaveCalendarDay[]> {
  const client = tx ?? db
  const range = await getWorkingDaysInRange(companyId, startKey, endKey, tx)
  if (range.days.length === 0) return []

  const holidayRows = await client.holiday.findMany({
    where: {
      companyId,
      date: { gte: range.days[0].date, lte: range.days[range.days.length - 1].date },
    },
    select: { date: true, name: true },
  })

  const holidayNames = new Map<string, string>()
  for (const row of holidayRows) {
    holidayNames.set(normalizeDateKey(row.date), row.name)
  }

  return range.days.map((day) => ({
    dateKey: day.dateKey,
    status: day.status as LeaveDayStatus,
    label: holidayNames.get(day.dateKey) ?? null,
  }))
}

/**
 * Loads the calendar and computes the leave deduction for an inclusive date range.
 */
export async function computeCompanyLeaveDays(
  companyId: string,
  startKey: string,
  endKey: string,
  tx?: CalendarClient
): Promise<LeaveComputation> {
  const days = await loadCompanyCalendarDays(companyId, startKey, endKey, tx)
  return computeLeaveDays(days)
}

/**
 * Lists every Saturday of a month with its configuration state.
 * A Saturday is "configured" when an explicit CalendarOverride exists for it or
 * when a public holiday has been declared on that date.
 */
export async function loadMonthSaturdayConfiguration(
  companyId: string,
  year: number,
  month: number,
  tx?: CalendarClient
): Promise<MonthSaturdayConfiguration> {
  const client = tx ?? db
  const saturdayKeys = enumerateSaturdaysOfMonth(year, month)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const monthStartKey = `${year}-${String(month).padStart(2, '0')}-01`
  const monthEndKey = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`

  const [company, overrides, holidays] = await Promise.all([
    client.company.findUnique({ where: { id: companyId }, select: { weeklyOffDays: true } }),
    client.calendarOverride.findMany({
      where: { companyId, date: { gte: utcBoundary(monthStartKey), lte: utcBoundary(monthEndKey) } },
      select: { date: true, type: true, description: true },
    }),
    client.holiday.findMany({
      where: { companyId, date: { gte: utcBoundary(monthStartKey), lte: utcBoundary(monthEndKey) } },
      select: { date: true, name: true },
    }),
  ])

  const weeklyOffDays = normalizeWeeklyOffDays(company?.weeklyOffDays)
  const overrideByKey = new Map<string, { type: string; description: string | null }>()
  for (const row of overrides) {
    overrideByKey.set(normalizeDateKey(row.date), { type: row.type, description: row.description })
  }
  const holidayByKey = new Map<string, string>()
  for (const row of holidays) {
    holidayByKey.set(normalizeDateKey(row.date), row.name)
  }

  const saturdays: SaturdayConfigurationEntry[] = saturdayKeys.map((dateKey) => {
    const override = overrideByKey.get(dateKey)
    const holidayName = holidayByKey.get(dateKey) ?? null
    const overrideType = (override?.type as SaturdayConfigurationEntry['overrideType']) ?? null

    let resolvedStatus: LeaveDayStatus = LEAVE_DAY_STATUS.WORKING_DAY
    if (overrideType === 'HOLIDAY') resolvedStatus = LEAVE_DAY_STATUS.HOLIDAY
    else if (overrideType === 'WEEK_OFF') resolvedStatus = LEAVE_DAY_STATUS.WEEK_OFF
    else if (overrideType === 'WORKING_DAY') resolvedStatus = LEAVE_DAY_STATUS.WORKING_DAY
    else if (holidayName) resolvedStatus = LEAVE_DAY_STATUS.HOLIDAY

    return {
      dateKey,
      dayOfMonth: Number(dateKey.slice(8, 10)),
      configured: overrideType !== null || holidayName !== null,
      overrideType,
      resolvedStatus,
      description: override?.description ?? null,
      holidayName,
    }
  })

  return {
    companyId,
    year,
    month,
    weeklyOffDays,
    saturdays,
    configuredCount: saturdays.filter((s) => s.configured).length,
    totalCount: saturdays.length,
  }
}

/**
 * Returns the Saturdays inside an inclusive date range that carry no explicit
 * owner decision yet. These are surfaced to the user instead of being silently
 * assumed to follow any pre-approved Saturday pattern.
 */
export async function findUnconfiguredSaturdays(
  companyId: string,
  startKey: string,
  endKey: string,
  tx?: CalendarClient
): Promise<string[]> {
  const client = tx ?? db
  const keys = enumerateDateKeys(startKey, endKey)
  if (keys.length === 0) return []

  const saturdays = keys.filter((key) => new Date(`${key}T00:00:00.000Z`).getUTCDay() === 6)
  if (saturdays.length === 0) return []

  const [overrides, holidays] = await Promise.all([
    client.calendarOverride.findMany({
      where: {
        companyId,
        date: { gte: utcBoundary(saturdays[0]), lte: utcBoundary(saturdays[saturdays.length - 1]) },
      },
      select: { date: true },
    }),
    client.holiday.findMany({
      where: {
        companyId,
        date: { gte: utcBoundary(saturdays[0]), lte: utcBoundary(saturdays[saturdays.length - 1]) },
      },
      select: { date: true },
    }),
  ])

  const configured = new Set<string>()
  for (const row of overrides) configured.add(normalizeDateKey(row.date))
  for (const row of holidays) configured.add(normalizeDateKey(row.date))

  return saturdays.filter((key) => !configured.has(key))
}
