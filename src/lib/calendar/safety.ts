import { Prisma, PrismaClient } from '@prisma/client'
import { db } from '@/lib/db'
import { LEAVE_STATUS } from '@/lib/constants'
import { DEFAULT_TIMEZONE, normalizeDateKey } from '@/lib/shared/timezone'
import { formatLeaveDays } from '@/lib/leave/calendar'

/**
 * L01 - Calendar change safety.
 *
 * Changing an established working-calendar date (Saturday configuration,
 * public holiday or single-day override) must never silently rewrite history.
 * Before a change is applied the affected leave requests are identified so the
 * owner can act on them explicitly.
 */

export type CalendarSafetyClient = PrismaClient | Prisma.TransactionClient

export interface AffectedLeaveRequest {
  id: string
  employeeId: string
  employeeName: string
  employeeCode: string
  startDate: string
  endDate: string
  deductibleDays: string
  status: string
}

const DAY_MS = 86400000

/**
 * Resolves the timezone the company's calendar is expressed in. Leave dates are
 * stored at the local midnight of that timezone, so every comparison between a
 * stored date and a calendar date key has to happen in the company timezone.
 */
async function resolveCompanyTimezone(
  client: CalendarSafetyClient,
  companyId: string
): Promise<string> {
  const company = await client.company.findUnique({
    where: { id: companyId },
    select: { timezone: true },
  })
  return company?.timezone || DEFAULT_TIMEZONE
}

/**
 * Widens a date-key range by one day on each side. The stored leave dates sit on
 * the local midnight of the company timezone, so a plain UTC-midnight boundary
 * would exclude the very day that is being inspected.
 */
function widenToTimestamps(dateKeys: string[]): { from: Date; to: Date } {
  const first = dateKeys[0]
  const last = dateKeys[dateKeys.length - 1]
  const from = new Date(`${first}T00:00:00.000Z`).getTime() - DAY_MS
  const to = new Date(`${last}T00:00:00.000Z`).getTime() + DAY_MS
  return { from: new Date(from), to: new Date(to) }
}

/**
 * Lists the leave requests (pending or approved) of a company that cover the given date.
 */
export async function findLeaveRequestsAffectedByDate(
  companyId: string,
  dateKey: string,
  tx?: CalendarSafetyClient
): Promise<AffectedLeaveRequest[]> {
  const client = tx ?? db
  const timezone = await resolveCompanyTimezone(client, companyId)
  const { from, to } = widenToTimestamps([dateKey])

  const requests = await client.leaveRequest.findMany({
    where: {
      leaveType: { companyId },
      status: { in: [LEAVE_STATUS.PENDING, LEAVE_STATUS.APPROVED] },
      startDate: { lte: to },
      endDate: { gte: from },
    },
    select: {
      id: true,
      employeeId: true,
      startDate: true,
      endDate: true,
      deductibleDays: true,
      status: true,
      employee: { select: { employeeCode: true, user: { select: { name: true } } } },
    },
    orderBy: { createdAt: 'asc' },
  })

  return requests
    .filter((row) => {
      const startKey = normalizeDateKey(row.startDate, timezone)
      const endKey = normalizeDateKey(row.endDate, timezone)
      return dateKey >= startKey && dateKey <= endKey
    })
    .map((row) => ({
      id: row.id,
      employeeId: row.employeeId,
      employeeName: row.employee.user?.name ?? 'Unknown',
      employeeCode: row.employee.employeeCode,
      startDate: normalizeDateKey(row.startDate, timezone),
      endDate: normalizeDateKey(row.endDate, timezone),
      deductibleDays: formatLeaveDays(row.deductibleDays),
      status: row.status,
    }))
}

export interface CalendarChangeEvaluation {
  affected: AffectedLeaveRequest[]
  /** True when the change must be blocked until the owner acknowledges the impact. */
  blocked: boolean
}

/**
 * Evaluates the impact of a working-calendar change.
 *
 * The change is only blocked when it would silently alter a leave request that is
 * still pending or already approved. The owner can explicitly acknowledge the
 * impact, in which case the change is applied but the approved leave is never
 * rewritten.
 */
export async function evaluateCalendarChange(
  companyId: string,
  dateKeys: string[],
  acknowledgeAffected: boolean | undefined,
  tx?: CalendarSafetyClient
): Promise<CalendarChangeEvaluation> {
  const affected = await findAffectedLeaveRequests(companyId, dateKeys, tx)
  return {
    affected,
    blocked: affected.length > 0 && acknowledgeAffected !== true,
  }
}

/**
 * Aggregates affected leave requests across several dates, de-duplicated by request id.
 */
export async function findAffectedLeaveRequests(
  companyId: string,
  dateKeys: string[],
  tx?: CalendarSafetyClient
): Promise<AffectedLeaveRequest[]> {
  const unique = Array.from(new Set(dateKeys)).sort()
  if (unique.length === 0) return []

  const client = tx ?? db
  const timezone = await resolveCompanyTimezone(client, companyId)
  const { from, to } = widenToTimestamps(unique)

  const requests = await client.leaveRequest.findMany({
    where: {
      leaveType: { companyId },
      status: { in: [LEAVE_STATUS.PENDING, LEAVE_STATUS.APPROVED] },
      startDate: { lte: to },
      endDate: { gte: from },
    },
    select: {
      id: true,
      employeeId: true,
      startDate: true,
      endDate: true,
      deductibleDays: true,
      status: true,
      employee: { select: { employeeCode: true, user: { select: { name: true } } } },
    },
    orderBy: { createdAt: 'asc' },
  })

  const seen = new Set<string>()
  const affected: AffectedLeaveRequest[] = []
  for (const row of requests) {
    if (seen.has(row.id)) continue
    const startKey = normalizeDateKey(row.startDate, timezone)
    const endKey = normalizeDateKey(row.endDate, timezone)
    const overlaps = unique.some((key) => key >= startKey && key <= endKey)
    if (!overlaps) continue
    seen.add(row.id)
    affected.push({
      id: row.id,
      employeeId: row.employeeId,
      employeeName: row.employee.user?.name ?? 'Unknown',
      employeeCode: row.employee.employeeCode,
      startDate: startKey,
      endDate: endKey,
      deductibleDays: formatLeaveDays(row.deductibleDays),
      status: row.status,
    })
  }

  return affected
}
