import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  assertStudentActive,
  requireStudentManagementScope,
} from '@/lib/institute/student-policy'
import {
  deleteMockObject,
  isMockStorageEnabled,
} from '@/lib/documents/mock-storage'

// DELETE /api/students/[id]/documents/[documentId] - remove an uploaded document from an active student profile
export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string; documentId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, documentId } = await context.params

    if (!id || !documentId) {
      throw new ApiError(400, 'Student id and documentId are required')
    }

    const student = await db.student.findUnique({
      where: { id },
      select: { id: true, companyId: true, archivedAt: true },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const doc = await db.document.findFirst({
      where: {
        id: documentId,
        ownerType: 'STUDENT',
        ownerId: student.id,
      },
      select: {
        id: true,
        type: true,
        fileName: true,
        fileKey: true,
      },
    })

    if (!doc) {
      throw new ApiError(404, 'Document not found')
    }

    await db.$transaction(async (tx) => {
      const deleted = await tx.document.deleteMany({
        where: {
          id: doc.id,
          ownerType: 'STUDENT',
          ownerId: student.id,
        },
      })
      if (deleted.count === 0) {
        throw new ApiError(404, 'Document not found')
      }

      await tx.student.update({
        where: { id: student.id },
        data: { updatedById: auth.userId },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.STUDENT_UPDATE,
        'Student',
        student.id,
        {
          companyId: student.companyId,
          action: 'DOCUMENT_REMOVE',
          documentId: doc.id,
          documentType: doc.type,
          fileName: doc.fileName,
        }
      )
    })

    if (isMockStorageEnabled() && doc.fileKey) {
      deleteMockObject(doc.fileKey)
    }

    return Response.json({ ok: true })
  })
}
