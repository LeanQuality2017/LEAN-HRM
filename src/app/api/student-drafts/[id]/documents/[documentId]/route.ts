import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import {
  deleteMockObject,
  isMockStorageEnabled,
} from '@/lib/documents/mock-storage'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'

// DELETE /api/student-drafts/[id]/documents/[documentId] - remove an uploaded document from an unconverted draft
export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string; documentId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, documentId } = await context.params

    if (!id || !documentId) {
      throw new ApiError(400, 'Draft id and document id are required')
    }

    const draft = await db.studentDraft.findUnique({ where: { id } })
    assertRecordInInstituteScope(draft, scopeIds, 'Student draft')

    if (draft.status !== 'DRAFT') {
      throw new ApiError(409, 'Documents cannot be removed after draft submission')
    }

    const doc = await db.document.findFirst({
      where: {
        id: documentId,
        ownerType: 'STUDENT_DRAFT',
        ownerId: id,
      },
      select: {
        id: true,
        type: true,
        fileName: true,
        fileKey: true,
      },
    })

    if (!doc) {
      throw new ApiError(404, 'Draft document not found')
    }

    await db.$transaction(async (tx) => {
      const deleted = await tx.document.deleteMany({
        where: {
          id: doc.id,
          ownerType: 'STUDENT_DRAFT',
          ownerId: id,
        },
      })
      if (deleted.count === 0) {
        throw new ApiError(404, 'Draft document not found')
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.STUDENT_DRAFT_UPDATE,
        'StudentDraft',
        id,
        {
          companyId: draft.companyId,
          action: 'DOCUMENT_REMOVE',
          documentId: doc.id,
          documentType: doc.type,
          fileName: doc.fileName,
        }
      )
    })

    const cleanupWarnings: string[] = []
    if (isMockStorageEnabled() && doc.fileKey) {
      const remainingRefs = await db.document.count({ where: { fileKey: doc.fileKey } })
      if (remainingRefs === 0 && !deleteMockObject(doc.fileKey)) {
        cleanupWarnings.push('Document removed, but temporary local mock file could not be deleted.')
      }
    }

    return Response.json({
      ok: true,
      ...(cleanupWarnings.length > 0 ? { cleanupWarnings } : {}),
    })
  })
}
