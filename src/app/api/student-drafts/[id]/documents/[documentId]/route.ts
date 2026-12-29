import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'

const softDeleteBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(300).optional(),
    replacedById: z.string().trim().min(1).max(64).optional(),
  })
  .strict()

// DELETE /api/student-drafts/[id]/documents/[documentId]
// Soft-deletes a document on an unconverted draft while preserving historical metadata and storage objects.
export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string; documentId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, documentId } = await context.params

    if (!id || !documentId) {
      throw new ApiError(400, 'Draft id and document id are required')
    }

    let deleteReason: string | null = null
    let replacedById: string | null = null
    const rawText = await req.text().catch(() => '')
    if (rawText.trim().length > 0) {
      let parsedJson: unknown
      try {
        parsedJson = JSON.parse(rawText)
      } catch {
        throw new ApiError(400, 'Invalid JSON body')
      }
      const parsed = softDeleteBodySchema.safeParse(parsedJson)
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || 'Invalid delete metadata')
      }
      deleteReason = parsed.data.reason ?? null
      replacedById = parsed.data.replacedById ?? null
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
        deletedAt: null,
      },
      select: {
        id: true,
        type: true,
        fileName: true,
      },
    })

    if (!doc) {
      throw new ApiError(404, 'Draft document not found')
    }

    if (replacedById) {
      if (replacedById === doc.id) {
        throw new ApiError(400, 'Document cannot replace itself')
      }
      const replacement = await db.document.findFirst({
        where: {
          id: replacedById,
          ownerType: 'STUDENT_DRAFT',
          ownerId: id,
          deletedAt: null,
        },
        select: { id: true },
      })
      if (!replacement) {
        throw new ApiError(400, 'Replacement document not found or inactive for this draft')
      }
    }

    const now = new Date()

    await db.$transaction(async (tx) => {
      const updated = await tx.document.updateMany({
        where: {
          id: doc.id,
          ownerType: 'STUDENT_DRAFT',
          ownerId: id,
          deletedAt: null,
        },
        data: {
          deletedAt: now,
          deletedById: auth.userId,
          deleteReason,
          replacedById,
        },
      })
      if (updated.count === 0) {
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
          action: 'DOCUMENT_SOFT_DELETE',
          documentId: doc.id,
          documentType: doc.type,
          fileName: doc.fileName,
          replacedById,
          deleteReason,
        },
        {
          companyId: draft.companyId,
          outcome: 'SUCCESS',
        }
      )
    })

    return Response.json({
      ok: true,
      softDeleted: true,
      deletedAt: now.toISOString(),
    })
  })
}
