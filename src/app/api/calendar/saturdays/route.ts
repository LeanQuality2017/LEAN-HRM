import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES, STAFF_ROLES } from '@/lib/constants'
import { validateBody, saturdayConfigurationSchema } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertAttendanceNotLocked } from '@/lib/attendance/lock'
import { findAffectedLeaveRequests } from '@/lib/calendar/safety'
import { enumerateSaturdaysOfMonth, loadMonthSaturdayConfiguration } from '@/lib/leave'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function currentMonth(): { month: number; year: number } {
  const now = new Date()
  return { month: now.getUTCMonth() + 1, year: now.getUTCFullYear() }
}

// GET /api/calendar/saturdays?companyId=&month=&year=
// Read-only monthly working-calendar view. Any staff member may read the
// calendars of the companies they are authorised for.
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(STAFF_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')
    if (!companyId) {
      throw new ApiError(400, 'companyId query parameter is required')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(companyId, scopedIds)

    const fallback = currentMonth()
    const monthParam = url.searchParams.get('month')
    const yearParam = url.searchParams.get('year')
    const month = monthParam ? parseInt(monthParam, 10) : fallback.month
    const year = yearParam ? parseInt(yearParam, 10) : fallback.year
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new ApiError(400, 'Invalid month parameter')
    }
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new ApiError(400, 'Invalid year parameter')
    }

    const company = await db.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        code: true,
        name: true,
        timezone: true,
        weeklyOffDays: true,
        mixedLeaveSandwichPolicy: true,
      },
    })
    if (!company) throw new ApiError(404, 'Company not found')

    const configuration = await loadMonthSaturdayConfiguration(companyId, year, month)

    return Response.json({
      ok: true,
      data: {
        ...configuration,
        monthName: MONTH_NAMES[month - 1],
        company: {
          id: company.id,
          code: company.code,
          name: company.name,
          timezone: company.timezone,
          mixedLeaveSandwichPolicy: company.mixedLeaveSandwichPolicy,
        },
        canEdit: auth.role === ROLES.SUPER_ADMIN,
      },
    })
  })
}

// PATCH /api/calendar/saturdays (SUPER_ADMIN only)
// Applies the owner-approved monthly Saturday working/holiday decision.
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(saturdayConfigurationSchema, await req.json())

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, code: true, name: true, timezone: true },
    })
    if (!company) throw new ApiError(404, 'Company not found')

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(body.companyId, scopedIds)

    const monthPrefix = `${body.year}-${String(body.month).padStart(2, '0')}`
    const validSaturdays = new Set(enumerateSaturdaysOfMonth(body.year, body.month))

    const entries = body.entries.map((entry) => {
      if (!entry.date.startsWith(monthPrefix)) {
        throw new ApiError(400, `Date ${entry.date} is outside the selected month`)
      }
      if (!validSaturdays.has(entry.date)) {
        throw new ApiError(400, `Date ${entry.date} is not a Saturday of the selected month`)
      }
      return entry
    })

    if (entries.length === 0) {
      throw new ApiError(400, 'At least one Saturday entry is required')
    }

    // Payroll lock guard: a locked month may not have its calendar rewritten.
    for (const entry of entries) {
      await assertAttendanceNotLocked(
        body.companyId,
        new Date(`${entry.date}T00:00:00.000Z`),
        db,
        company.timezone || 'Asia/Kolkata'
      )
    }

    // Calendar change safety: identify the leave requests that cover the changed dates.
    const affected = await findAffectedLeaveRequests(
      body.companyId,
      entries.map((entry) => entry.date)
    )
    if (affected.length > 0 && body.acknowledgeAffected !== true) {
      throw new ApiError(
        409,
        `This calendar change affects ${affected.length} existing leave request(s). Review them before applying the change.`,
        { affectedLeaveRequests: affected }
      )
    }

    const result = await db.$transaction(async (tx) => {
      const applied: Array<{ date: string; previousType: string | null; type: string | null }> = []

      for (const entry of entries) {
        const target = new Date(`${entry.date}T00:00:00.000Z`)
        const existing = await tx.calendarOverride.findUnique({
          where: { companyId_date: { companyId: body.companyId, date: target } },
        })
        const previousType = existing?.type ?? null

        if (entry.type === 'RESET') {
          if (existing) {
            await tx.calendarOverride.delete({ where: { id: existing.id } })
          }
          applied.push({ date: entry.date, previousType, type: null })
          continue
        }

        const overrideType = entry.type === 'HOLIDAY' ? 'HOLIDAY' : 'WORKING_DAY'

        // Never automatically delete an existing public holiday; require explicit conflict resolution.
        if (overrideType === 'WORKING_DAY') {
          const conflictingHoliday = await tx.holiday.findUnique({
            where: { companyId_date: { companyId: body.companyId, date: target } },
          })
          if (conflictingHoliday) {
            throw new ApiError(
              409,
              `Cannot mark ${entry.date} as a working day while public holiday "${conflictingHoliday.name}" exists on that date. Remove or move the public holiday explicitly first.`,
              {
                code: 'HOLIDAY_CONFLICT',
                date: entry.date,
                holidayId: conflictingHoliday.id,
                holidayName: conflictingHoliday.name,
              }
            )
          }
        }

        await tx.calendarOverride.upsert({
          where: { companyId_date: { companyId: body.companyId, date: target } },
          update: { type: overrideType, description: entry.description ?? null },
          create: {
            companyId: body.companyId,
            date: target,
            type: overrideType,
            description: entry.description ?? null,
          },
        })

        applied.push({ date: entry.date, previousType, type: overrideType })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.CALENDAR_SATURDAY_UPDATE, 'CalendarOverride', body.companyId, {
        companyId: body.companyId,
        month: body.month,
        year: body.year,
        applied,
        affectedLeaveRequestIds: affected.map((r) => r.id),
      })

      return applied
    })

    const configuration = await loadMonthSaturdayConfiguration(body.companyId, body.year, body.month)

    return Response.json({
      ok: true,
      data: {
        ...configuration,
        monthName: MONTH_NAMES[body.month - 1],
        applied: result,
        affectedLeaveRequests: affected,
      },
    })
  })
}
