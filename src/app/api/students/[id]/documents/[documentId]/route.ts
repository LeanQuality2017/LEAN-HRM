import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  assertStudentActive,
  requireStudentManagementScope,
} from '@/lib/institute/student-policy'

const softDeleteBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(300).optional(),
    replacedById: z.string().trim().min(1).max(64).optional(),
  })
  .strict()

// DELETE /api/students/[id]/documents/[documentId]
// Soft-deletes a student document while preserving historical metadata and underlying storage objects.
// Live S3 deletion and permanent removal are intentionally disabled per approved retention policy.
export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string; documentId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id, documentId } = await context.params

    if (!id || !documentId) {
      throw new ApiError(400, 'Student id and documentId are required')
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

    const student = await db.student.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        archivedAt: true,
      },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')
    assertStudentActive(student)

    const doc = await db.document.findFirst({
      where: {
        id: documentId,
        ownerType: 'STUDENT',
        ownerId: student.id,
        deletedAt: null,
      },
      select: {
        id: true,
        type: true,
        fileName: true,
      },
    })

    if (!doc) {
      throw new ApiError(404, 'Document not found')
    }

    if (replacedById) {
      if (replacedById === doc.id) {
        throw new ApiError(400, 'Document cannot replace itself')
      }
      const replacement = await db.document.findFirst({
        where: {
          id: replacedById,
          ownerType: 'STUDENT',
          ownerId: student.id,
          deletedAt: null,
        },
        select: { id: true },
      })
      if (!replacement) {
        throw new ApiError(400, 'Replacement document not found or inactive for this student')
      }
    }

    const now = new Date()

    await db.$transaction(async (tx) => {
      const updated = await tx.document.updateMany({
        where: {
          id: doc.id,
          ownerType: 'STUDENT',
          ownerId: student.id,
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
          action: 'DOCUMENT_SOFT_DELETE',
          documentId: doc.id,
          documentType: doc.type,
          fileName: doc.fileName,
          replacedById,
          deleteReason,
        },
        {
          companyId: student.companyId,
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
