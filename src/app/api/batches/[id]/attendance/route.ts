import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { todayISO } from '@/lib/constants'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import {
  batchAttendanceMarkSchema,
  markBatchAttendanceTx,
} from '@/lib/institute/student-training'
import { parseCalendarDate, validateStudentBody } from '@/lib/institute/student-validation'

// GET /api/batches/[id]/attendance?date=YYYY-MM-DD - list active students and attendance for a batch date
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Batch id is required')

    const batch = await db.batch.findUnique({
      where: { id },
      include: {
        company: { select: { timezone: true } },
        course: { select: { id: true, code: true, name: true } },
      },
    })
    assertRecordInInstituteScope(batch, scopeIds, 'Batch')

    const timeZone = batch.company?.timezone ?? 'Asia/Kolkata'
    const dateParam = new URL(req.url).searchParams.get('date') || todayISO(timeZone)
    const attendanceDate = parseCalendarDate(dateParam)
    if (!attendanceDate) {
      throw new ApiError(400, 'Invalid date parameter; expected YYYY-MM-DD')
    }

    const [enrollments, attendances] = await Promise.all([
      db.studentEnrollment.findMany({
        where: {
          batchId: batch.id,
          companyId: batch.companyId,
          status: 'ACTIVE',
          student: { archivedAt: null },
        },
        orderBy: { student: { name: 'asc' } },
        select: {
          id: true,
          studentId: true,
          student: { select: { id: true, code: true, name: true, status: true } },
        },
      }),
      db.studentBatchAttendance.findMany({
        where: {
          batchId: batch.id,
          companyId: batch.companyId,
          date: attendanceDate,
        },
        select: {
          id: true,
          studentId: true,
          status: true,
          remarks: true,
        },
      }),
    ])

    const byStudent = new Map(attendances.map((a) => [a.studentId, a]))
    return Response.json({
      ok: true,
      data: {
        batch: {
          id: batch.id,
          name: batch.name,
          status: batch.status,
          course: batch.course,
        },
        date: dateParam,
        students: enrollments.map((e) => {
          const rec = byStudent.get(e.studentId)
          return {
            studentId: e.studentId,
            code: e.student.code,
            name: e.student.name,
            studentStatus: e.student.status,
            attendanceStatus: rec?.status ?? null,
            remarks: rec?.remarks ?? null,
          }
        }),
      },
    })
  })
}

// POST /api/batches/[id]/attendance - mark or update batch attendance for a date
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Batch id is required')

    const batch = await db.batch.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(batch, scopeIds, 'Batch')

    const body = validateStudentBody(batchAttendanceMarkSchema, await req.json())

    const saved = await db.$transaction((tx) =>
      markBatchAttendanceTx(tx, {
        batchId: batch.id,
        date: body.date,
        records: body.records,
        actorUserId: auth.userId,
      })
    )

    return Response.json({ ok: true, data: { count: saved.length, date: body.date } })
  })
}
