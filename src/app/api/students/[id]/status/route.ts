import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import { listOwnedDocumentsMetadata } from '@/lib/institute/student-documents'
import {
  serializeStudentProfile,
  STUDENT_PROFILE_INCLUDE,
} from '@/lib/institute/student-service'
import {
  studentStatusUpdateSchema,
  updateStudentTrainingStatusTx,
} from '@/lib/institute/student-training'
import { validateStudentBody } from '@/lib/institute/student-validation'

// POST /api/students/[id]/status - update student training status, dropout, or rejoin
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const existing = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    })
    assertRecordInInstituteScope(existing, scopeIds, 'Student')

    const body = validateStudentBody(studentStatusUpdateSchema, await req.json())

    await db.$transaction((tx) =>
      updateStudentTrainingStatusTx(tx, {
        studentId: existing.id,
        status: body.status,
        reason: body.reason ?? null,
        batchId: body.batchId ?? null,
        trainingMode: body.trainingMode ?? null,
        actorUserId: auth.userId,
      })
    )

    const fullStudent = await db.student.findUniqueOrThrow({
      where: { id: existing.id },
      include: STUDENT_PROFILE_INCLUDE,
    })
    const docs = await listOwnedDocumentsMetadata('STUDENT', existing.id, db)

    return Response.json({ ok: true, data: serializeStudentProfile(fullStudent, docs) })
  })
}
