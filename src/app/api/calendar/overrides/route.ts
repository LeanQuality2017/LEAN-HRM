import { z } from 'zod'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getScopedCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ROLES, STAFF_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { normalizeDateKey, dateKeyToUtcDate, utcDateKey } from '@/lib/calendar'
import { assertAttendanceNotLocked } from '@/lib/attendance/lock'
import { evaluateCalendarChange } from '@/lib/calendar/safety'
import { logAudit } from '@/lib/audit'

const calendarOverrideSchema = z.object({
  companyId: z.string().min(1, 'companyId is required'),
  date: z.string().min(1, 'date is required'),
  type: z.enum(['HOLIDAY', 'WEEK_OFF', 'WORKING_DAY']),
  description: z.string().optional(),
  // L01: explicit acknowledgement when the change affects an existing leave.
  acknowledgeAffected: z.boolean().optional(),
})

// GET /api/calendar/overrides?companyId=...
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

    const data = await db.calendarOverride.findMany({
      where: { companyId },
      orderBy: { date: 'asc' },
    })

    return Response.json({ ok: true, data })
  })
}

// POST /api/calendar/overrides (SUPER_ADMIN only)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(calendarOverrideSchema, await req.json())

    const company = await db.company.findUnique({
      where: { id: body.companyId },
    })
    if (!company) {
      throw new ApiError(404, 'Company not found')
    }

    const dateKey = normalizeDateKey(body.date, company.timezone || 'Asia/Kolkata')
    const normalizedDate = dateKeyToUtcDate(dateKey)

    await assertAttendanceNotLocked(body.companyId, normalizedDate, db, company.timezone || 'Asia/Kolkata')

    // L01 calendar change safety: overriding a date that sits inside an existing
    // leave request must be acknowledged first.
    const safety = await evaluateCalendarChange(
      body.companyId,
      [dateKey],
      body.acknowledgeAffected
    )
    if (safety.blocked) {
      throw new ApiError(
        409,
        `This change affects ${safety.affected.length} existing leave request(s). Review them before applying the change.`,
        { affectedLeaveRequests: safety.affected }
      )
    }

    const existing = await db.calendarOverride.findUnique({
      where: {
        companyId_date: {
          companyId: body.companyId,
          date: normalizedDate,
        },
      },
    })

    const override = await db.calendarOverride.upsert({
      where: {
        companyId_date: {
          companyId: body.companyId,
          date: normalizedDate,
        },
      },
      update: {
        type: body.type,
        description: body.description ?? null,
      },
      create: {
        companyId: body.companyId,
        date: normalizedDate,
        type: body.type,
        description: body.description ?? null,
      },
    })

    await logAudit(
      db,
      auth.userId,
      existing ? AUDIT_ACTIONS.CALENDAR_OVERRIDE_UPDATE : AUDIT_ACTIONS.CALENDAR_OVERRIDE_CREATE,
      'CalendarOverride',
      override.id,
      {
        companyId: body.companyId,
        date: dateKey,
        oldValues: existing ? { type: existing.type, description: existing.description } : null,
        newValues: { type: override.type, description: override.description },
      }
    )

    return Response.json({ ok: true, data: override }, { status: 201 })
  })
}

// DELETE /api/calendar/overrides?companyId=...&date=... or ?id=... (SUPER_ADMIN only)
export async function DELETE(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    const companyId = url.searchParams.get('companyId')
    const dateStr = url.searchParams.get('date')

    let override: any = null
    let companyTz: string | undefined
    if (id) {
      override = await db.calendarOverride.findUnique({ where: { id } })
    } else if (companyId && dateStr) {
      const company = await db.company.findUnique({ where: { id: companyId } })
      if (!company) {
        throw new ApiError(404, 'Company not found')
      }
      companyTz = company.timezone || 'Asia/Kolkata'
      const dateKey = normalizeDateKey(dateStr, companyTz)
      const normalizedDate = dateKeyToUtcDate(dateKey)
      override = await db.calendarOverride.findUnique({
        where: {
          companyId_date: {
            companyId,
            date: normalizedDate,
          },
        },
      })
    } else {
      throw new ApiError(400, 'id or (companyId and date) query parameter is required')
    }

    if (!override) {
      throw new ApiError(404, 'Calendar override not found')
    }

    if (!companyTz) {
      const company = await db.company.findUnique({
        where: { id: override.companyId },
        select: { timezone: true },
      })
      companyTz = company?.timezone || 'Asia/Kolkata'
    }

    await assertAttendanceNotLocked(override.companyId, override.date, db, companyTz)

    // L01 calendar change safety: removing an override that sits inside an
    // existing leave request must be acknowledged first.
    const acknowledgeAffected = url.searchParams.get('acknowledgeAffected') === 'true'
    const safety = await evaluateCalendarChange(
      override.companyId,
      [utcDateKey(override.date)],
      acknowledgeAffected
    )
    if (safety.blocked) {
      throw new ApiError(
        409,
        `This change affects ${safety.affected.length} existing leave request(s). Review them before applying the change.`,
        { affectedLeaveRequests: safety.affected }
      )
    }

    await db.calendarOverride.delete({
      where: { id: override.id },
    })

    await logAudit(
      db,
      auth.userId,
      AUDIT_ACTIONS.CALENDAR_OVERRIDE_DELETE,
      'CalendarOverride',
      override.id,
      {
        companyId: override.companyId,
        date: override.date,
        oldValues: { type: override.type, description: override.description },
      }
    )

    return Response.json({ ok: true, data: { deleted: true } })
  })
}

