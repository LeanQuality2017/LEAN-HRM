import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import {
  enrollmentActionSchema,
  enrollmentCreateSchema,
  enrollStudentInBatchTx,
  updateStudentEnrollmentTx,
} from '@/lib/institute/student-training'
import { validateStudentBody } from '@/lib/institute/student-validation'

// GET /api/students/[id]/enrollments - list student batch enrollments
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const enrollments = await db.studentEnrollment.findMany({
      where: { studentId: student.id, companyId: student.companyId },
      orderBy: { enrolledAt: 'desc' },
      include: {
        batch: {
          include: {
            course: { select: { id: true, code: true, name: true, durationWeeks: true } },
          },
        },
      },
    })

    return Response.json({ ok: true, data: enrollments })
  })
}

// POST /api/students/[id]/enrollments - enroll an active student into a batch
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const body = validateStudentBody(enrollmentCreateSchema, await req.json())

    const enrollment = await db.$transaction((tx) =>
      enrollStudentInBatchTx(tx, {
        studentId: student.id,
        batchId: body.batchId,
        trainingMode: body.trainingMode ?? null,
        remarks: body.remarks ?? null,
        actorUserId: auth.userId,
      })
    )

    return Response.json({ ok: true, data: enrollment }, { status: 201 })
  })
}

// PATCH /api/students/[id]/enrollments - complete, drop, or transfer an active enrollment
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const body = validateStudentBody(enrollmentActionSchema, await req.json())

    const updated = await db.$transaction((tx) =>
      updateStudentEnrollmentTx(tx, {
        studentId: student.id,
        enrollmentId: body.enrollmentId,
        action: body.action,
        targetBatchId: body.targetBatchId ?? null,
        trainingMode: body.trainingMode ?? null,
        reason: body.reason ?? null,
        remarks: body.remarks ?? null,
        actorUserId: auth.userId,
      })
    )

    return Response.json({ ok: true, data: updated })
  })
}
