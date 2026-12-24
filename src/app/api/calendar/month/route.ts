import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { ROLES, STAFF_ROLES } from '@/lib/constants'
import { getWorkingDaysInRange } from '@/lib/calendar'
import { normalizeDateKey } from '@/lib/shared/timezone'
import { loadMonthSaturdayConfiguration } from '@/lib/leave'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function currentMonth(): { month: number; year: number } {
  const now = new Date()
  return { month: now.getUTCMonth() + 1, year: now.getUTCFullYear() }
}

// GET /api/calendar/month?companyId=&month=&year=
// The company working calendar for a month: day status grid, public holidays and
// the Saturday configuration state. Readable by every staff member for the
// companies they are authorised for.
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
      select: { id: true, code: true, name: true, timezone: true },
    })
    if (!company) throw new ApiError(404, 'Company not found')

    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const startKey = `${year}-${String(month).padStart(2, '0')}-01`
    const endKey = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`

    const [range, holidayRows, configuration, overrideRows] = await Promise.all([
      getWorkingDaysInRange(companyId, startKey, endKey),
      db.holiday.findMany({
        where: {
          companyId,
          date: {
            gte: new Date(`${startKey}T00:00:00.000Z`),
            lte: new Date(`${endKey}T00:00:00.000Z`),
          },
        },
        orderBy: { date: 'asc' },
      }),
      loadMonthSaturdayConfiguration(companyId, year, month),
      db.calendarOverride.findMany({
        where: {
          companyId,
          date: {
            gte: new Date(`${startKey}T00:00:00.000Z`),
            lte: new Date(`${endKey}T00:00:00.000Z`),
          },
        },
        select: { date: true, description: true },
      }),
    ])

    const holidayNameByKey = new Map<string, string>()
    for (const row of holidayRows) {
      holidayNameByKey.set(normalizeDateKey(row.date), row.name)
    }

    // A calendar override carries the owner note (for example the reason a
    // Saturday is a holiday). It is used as the label when no public holiday
    // was declared for that date.
    const overrideLabelByKey = new Map<string, string>()
    for (const row of overrideRows) {
      if (row.description) overrideLabelByKey.set(normalizeDateKey(row.date), row.description)
    }

    const holidays = holidayRows.map((row) => ({
      id: row.id,
      date: normalizeDateKey(row.date),
      name: row.name,
      isOptional: row.isOptional,
    }))

    const days = range.days.map((day) => ({
      dateKey: day.dateKey,
      dayOfMonth: Number(day.dateKey.slice(8, 10)),
      status: day.status,
      label: holidayNameByKey.get(day.dateKey) ?? overrideLabelByKey.get(day.dateKey) ?? null,
      isSaturday: new Date(`${day.dateKey}T00:00:00.000Z`).getUTCDay() === 6,
    }))

    return Response.json({
      ok: true,
      data: {
        company: { id: company.id, code: company.code, name: company.name, timezone: company.timezone },
        year,
        month,
        monthName: MONTH_NAMES[month - 1],
        weeklyOffDays: configuration.weeklyOffDays,
        days,
        holidays,
        saturdays: configuration.saturdays,
        configuredSaturdayCount: configuration.configuredCount,
        totalSaturdayCount: configuration.totalCount,
        canEdit: auth.role === ROLES.SUPER_ADMIN,
      },
    })
  })
}
