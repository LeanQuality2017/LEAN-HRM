import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { assertRecordInInstituteScope, getInstituteScope } from '@/lib/institute/scope'
import { requireStudentFeeScope } from '@/lib/institute/student-policy'
import { parseCalendarDate } from '@/lib/institute/student-validation'
import { feeReminderCreateSchema, validateBody } from '@/lib/validation'

// GET /api/students/[id]/fee-reminders - list internal / manual WhatsApp fee reminders
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentFeeScope(auth)
    const { id: studentId } = await context.params

    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const rows = await db.studentFeeReminder.findMany({
      where: { studentId: student.id, companyId: student.companyId },
      orderBy: [{ status: 'asc' }, { followUpDate: 'asc' }],
      include: { createdBy: { select: { name: true } } },
    })

    return Response.json({
      ok: true,
      data: rows.map((r) => ({
        ...r,
        followUpDate: r.followUpDate.toISOString().slice(0, 10),
        createdByName: r.createdBy?.name ?? null,
      })),
    })
  })
}

// POST /api/students/[id]/fee-reminders - log internal reminder or prepared WhatsApp text (no external sending)
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const { id: studentId } = await context.params

    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const body = validateBody(feeReminderCreateSchema, await req.json())
    const followUpDate = parseCalendarDate(body.followUpDate)
    if (!followUpDate) {
      throw new ApiError(400, 'Invalid followUpDate')
    }

    if (body.feeAccountId) {
      const acc = await db.studentFeeAccount.findUnique({
        where: { id: body.feeAccountId },
        select: { id: true, studentId: true, companyId: true },
      })
      if (!acc || acc.studentId !== student.id || acc.companyId !== student.companyId) {
        throw new ApiError(400, 'feeAccountId does not belong to this student')
      }
    }

    if (body.installmentId) {
      const inst = await db.studentFeeInstallment.findUnique({
        where: { id: body.installmentId },
        select: { id: true, studentId: true, companyId: true },
      })
      if (!inst || inst.studentId !== student.id || inst.companyId !== student.companyId) {
        throw new ApiError(400, 'installmentId does not belong to this student')
      }
    }

    const created = await db.$transaction(async (tx) => {
      const row = await tx.studentFeeReminder.create({
        data: {
          companyId: student.companyId,
          studentId: student.id,
          feeAccountId: body.feeAccountId ?? null,
          installmentId: body.installmentId ?? null,
          channel: body.channel,
          followUpDate,
          message: body.message,
          status: 'OPEN',
          createdById: auth.userId,
        },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_REMINDER_CREATE, 'StudentFeeReminder', row.id, {
        companyId: student.companyId,
        studentId: student.id,
        channel: body.channel,
        followUpDate: body.followUpDate,
      })
      return row
    })

    return Response.json(
      { ok: true, data: { ...created, followUpDate: created.followUpDate.toISOString().slice(0, 10) } },
      { status: 201 }
    )
  })
}
