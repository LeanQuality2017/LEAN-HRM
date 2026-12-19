import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  assertStudentActive,
  requireStudentManagementScope,
} from '@/lib/institute/student-policy'
import { listOwnedDocumentsMetadata } from '@/lib/institute/student-documents'
import {
  studentUpdateSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'
import {
  serializeStudentProfile,
  STUDENT_PROFILE_INCLUDE,
  updateStudentProfileTx,
} from '@/lib/institute/student-service'

// GET /api/students/[id] - fetch complete student profile + safe document metadata + resume readiness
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
      include: STUDENT_PROFILE_INCLUDE,
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const docs = await listOwnedDocumentsMetadata('STUDENT', id, db)
    return Response.json({ ok: true, data: serializeStudentProfile(student, docs) })
  })
}

// PATCH /api/students/[id] - update active student profile (Student ID is locked after submission)
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const existing = await db.student.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Student')
    assertStudentActive(existing)

    const body = validateStudentBody(studentUpdateSchema, await req.json())

    await db.$transaction((tx) =>
      updateStudentProfileTx(tx, {
        existing,
        actorUserId: auth.userId,
        actorRole: auth.role,
        input: body,
      })
    )

    const fullStudent = await db.student.findUniqueOrThrow({
      where: { id },
      include: STUDENT_PROFILE_INCLUDE,
    })
    const docs = await listOwnedDocumentsMetadata('STUDENT', id, db)
    return Response.json({ ok: true, data: serializeStudentProfile(fullStudent, docs) })
  })
}
