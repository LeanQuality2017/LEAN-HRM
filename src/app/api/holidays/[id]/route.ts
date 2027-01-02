import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { HR_ROLES, STAFF_ROLES, AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { DEFAULT_TIMEZONE, utcDateKey } from '@/lib/shared/timezone'
import { validateBody, holidayUpdateSchema } from '@/lib/validation'
import { assertAttendanceNotLocked } from '@/lib/attendance/lock'
import { evaluateCalendarChange } from '@/lib/calendar/safety'

// GET /api/holidays/[id] - get holiday details
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(STAFF_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const holiday = await db.holiday.findUnique({
      where: { id },
      include: {
        company: {
          select: { id: true, name: true, code: true },
        },
      },
    })
    if (!holiday) throw new ApiError(404, 'Holiday not found')

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(holiday.companyId, scopedIds)

    return Response.json({ ok: true, data: holiday })
  })
}

// PATCH /api/holidays/[id] - update holiday
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.holiday.findUnique({
      where: { id },
    })
    if (!existing) throw new ApiError(404, 'Holiday not found')

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(existing.companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: existing.companyId },
      select: { timezone: true },
    })
    const tz = company?.timezone || DEFAULT_TIMEZONE

    // Lock coverage: cannot edit holiday inside a locked month
    await assertAttendanceNotLocked(existing.companyId, existing.date, db, tz)

    const body = validateBody(holidayUpdateSchema, await req.json())

    let newDate: Date | undefined
    if (body.date) {
      const dateKey = body.date.split('T')[0]
      newDate = new Date(`${dateKey}T00:00:00.000Z`)

      await assertAttendanceNotLocked(existing.companyId, newDate, db, tz)

      const conflict = await db.holiday.findUnique({
        where: {
          companyId_date: {
            companyId: existing.companyId,
            date: newDate,
          },
        },
      })
      if (conflict && conflict.id !== id) {
        throw new ApiError(409, 'A holiday already exists for this date')
      }
    }

    // L01 calendar change safety: moving or editing a holiday that sits inside an
    // existing leave request must be acknowledged first.
    const affectedDateKeys = [utcDateKey(existing.date)]
    if (newDate) affectedDateKeys.push(utcDateKey(newDate))
    const safety = await evaluateCalendarChange(
      existing.companyId,
      affectedDateKeys,
      body.acknowledgeAffected
    )
    if (safety.blocked) {
      throw new ApiError(
        409,
        `This change affects ${safety.affected.length} existing leave request(s). Review them before applying the change.`,
        { affectedLeaveRequests: safety.affected }
      )
    }

    const updated = await db.$transaction(async (tx) => {
      const res = await tx.holiday.update({
        where: { id },
        data: {
          date: newDate,
          name: body.name?.trim(),
          isOptional: body.isOptional,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.HOLIDAY_UPDATE, 'Holiday', id, {
        companyId: existing.companyId,
        changes: body,
      })

      return res
    })

    return Response.json({ ok: true, data: updated })
  })
}

// DELETE /api/holidays/[id] - delete holiday (SUPER_ADMIN only)
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.holiday.findUnique({
      where: { id },
    })
    if (!existing) throw new ApiError(404, 'Holiday not found')

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(existing.companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: existing.companyId },
      select: { timezone: true },
    })
    const tz = company?.timezone || DEFAULT_TIMEZONE

    // Lock coverage: cannot delete holiday inside a locked month
    await assertAttendanceNotLocked(existing.companyId, existing.date, db, tz)

    // L01 calendar change safety: removing a holiday inside an existing leave
    // request must be acknowledged first.
    const rawBody = await req.json().catch(() => ({}) as Record<string, unknown>)
    const acknowledgeAffected = rawBody?.acknowledgeAffected === true
    const safety = await evaluateCalendarChange(
      existing.companyId,
      [utcDateKey(existing.date)],
      acknowledgeAffected
    )
    if (safety.blocked) {
      throw new ApiError(
        409,
        `This change affects ${safety.affected.length} existing leave request(s). Review them before applying the change.`,
        { affectedLeaveRequests: safety.affected }
      )
    }

    await db.$transaction(async (tx) => {
      await tx.holiday.delete({ where: { id } })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.HOLIDAY_DELETE, 'Holiday', id, {
        companyId: existing.companyId,
        name: existing.name,
      })
    })

    return Response.json({ ok: true, message: 'Holiday deleted' })
  })
}

