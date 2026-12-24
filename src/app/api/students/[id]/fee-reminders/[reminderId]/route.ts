import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { assertRecordInInstituteScope, getInstituteScope } from '@/lib/institute/scope'
import { parseCalendarDate } from '@/lib/institute/student-validation'
import { feeReminderUpdateSchema, validateBody } from '@/lib/validation'

// PATCH /api/students/[id]/fee-reminders/[reminderId] - mark reminder done/dismissed or update date
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; reminderId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const { id: studentId, reminderId } = await context.params

    const reminder = await db.studentFeeReminder.findUnique({ where: { id: reminderId } })
    assertRecordInInstituteScope(reminder, scopeIds, 'StudentFeeReminder')
    if (reminder.studentId !== studentId) {
      throw new ApiError(404, 'Reminder not found')
    }

    const body = validateBody(feeReminderUpdateSchema, await req.json())
    const followUpDate = body.followUpDate ? parseCalendarDate(body.followUpDate) : undefined

    const updated = await db.$transaction(async (tx) => {
      const row = await tx.studentFeeReminder.update({
        where: { id: reminder.id },
        data: {
          status: body.status,
          completedAt: body.status === 'DONE' ? new Date() : body.status === 'OPEN' ? null : reminder.completedAt,
          ...(followUpDate ? { followUpDate } : {}),
          ...(body.message !== undefined ? { message: body.message } : {}),
        },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_REMINDER_UPDATE, 'StudentFeeReminder', row.id, {
        companyId: reminder.companyId,
        studentId: reminder.studentId,
        status: body.status,
      })
      return row
    })

    return Response.json({
      ok: true,
      data: { ...updated, followUpDate: updated.followUpDate.toISOString().slice(0, 10) },
    })
  })
}
