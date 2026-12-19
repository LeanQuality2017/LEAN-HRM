import { Prisma } from '@prisma/client'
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
import {
  getStudentResumeReadiness,
  listOwnedDocumentsMetadata,
} from '@/lib/institute/student-documents'
import {
  studentDraftUpdateSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'
import {
  assertStudentCodeAvailable,
  isUniqueConstraintError,
  mergeDraftPayload,
} from '@/lib/institute/student-service'

// GET /api/student-drafts/[id] - resume/inspect a registration draft with safe document metadata
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Draft id is required')

    const draft = await db.studentDraft.findUnique({
      where: { id },
      include: {
        company: { select: { id: true, code: true, name: true } },
        createdBy: { select: { id: true, name: true, email: true } },
        updatedBy: { select: { id: true, name: true, email: true } },
      },
    })
    assertRecordInInstituteScope(draft, scopeIds, 'Student draft')

    const docs = await listOwnedDocumentsMetadata('STUDENT_DRAFT', id, db)
    return Response.json({
      ok: true,
      data: {
        ...draft,
        documents: docs.map((d) => ({
          ...d,
          expiryDate: d.expiryDate ? d.expiryDate.toISOString() : null,
          createdAt: d.createdAt.toISOString(),
          updatedAt: d.updatedAt.toISOString(),
        })),
        resumeAvailability: getStudentResumeReadiness(docs),
      },
    })
  })
}

// PATCH /api/student-drafts/[id] - save partial step progress with optimistic concurrency check
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Draft id is required')

    const existing = await db.studentDraft.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Student draft')

    if (existing.status !== 'DRAFT') {
      throw new ApiError(409, 'Draft has already been submitted and can no longer be edited')
    }

    const body = validateStudentBody(studentDraftUpdateSchema, await req.json())

    if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
      throw new ApiError(
        409,
        'Draft was modified by another session; reload the latest draft before saving',
        {
          code: 'STALE_DRAFT',
          currentVersion: existing.version,
        }
      )
    }

    const mergedPayload = mergeDraftPayload(existing.payload, body.data)
    const nextCode = mergedPayload.code ?? null

    if (nextCode) {
      await assertStudentCodeAvailable(db, nextCode, { excludeDraftId: existing.id })
    }

    try {
      const updated = await db.$transaction(async (tx) => {
        if (nextCode) {
          await assertStudentCodeAvailable(tx, nextCode, { excludeDraftId: existing.id })
        }

        const result = await tx.studentDraft.updateMany({
          where: {
            id: existing.id,
            status: 'DRAFT',
            version: body.expectedVersion ?? existing.version,
          },
          data: {
            currentStep: body.currentStep ?? existing.currentStep,
            reservedCode: nextCode,
            fullName: mergedPayload.name ?? null,
            primaryMobile: mergedPayload.phone ?? null,
            email: mergedPayload.email ?? null,
            payload: mergedPayload as Prisma.InputJsonValue,
            version: { increment: 1 },
            updatedById: auth.userId,
          },
        })

        if (result.count === 0) {
          throw new ApiError(
            409,
            'Draft was modified or submitted concurrently; reload the latest draft',
            { code: 'STALE_DRAFT' }
          )
        }

        const saved = await tx.studentDraft.findUniqueOrThrow({
          where: { id: existing.id },
          include: {
            company: { select: { id: true, code: true, name: true } },
            createdBy: { select: { id: true, name: true, email: true } },
            updatedBy: { select: { id: true, name: true, email: true } },
          },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.STUDENT_DRAFT_UPDATE,
          'StudentDraft',
          saved.id,
          {
            companyId: saved.companyId,
            reservedCode: saved.reservedCode,
            currentStep: saved.currentStep,
            version: saved.version,
          }
        )

        return saved
      })

      return Response.json({ ok: true, data: updated })
    } catch (err) {
      if (isUniqueConstraintError(err) && nextCode) {
        throw new ApiError(
          409,
          'Student ID is already taken or reserved by another registration draft',
          { field: 'code' }
        )
      }
      throw err
    }
  })
}

// DELETE /api/student-drafts/[id] - discard an unconverted registration draft
export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Draft id is required')

    const existing = await db.studentDraft.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Student draft')

    if (existing.status !== 'DRAFT') {
      throw new ApiError(409, 'Submitted registration drafts cannot be deleted')
    }

    const fileKeys = await db.$transaction(async (tx) => {
      const claim = await tx.studentDraft.deleteMany({
        where: { id: existing.id, status: 'DRAFT' },
      })
      if (claim.count === 0) {
        throw new ApiError(409, 'Draft was already submitted or removed')
      }

      const documents = await tx.document.findMany({
        where: { ownerType: 'STUDENT_DRAFT', ownerId: existing.id },
        select: { fileKey: true },
      })

      await tx.document.deleteMany({
        where: { ownerType: 'STUDENT_DRAFT', ownerId: existing.id },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.STUDENT_DRAFT_DELETE,
        'StudentDraft',
        existing.id,
        {
          companyId: existing.companyId,
          reservedCode: existing.reservedCode,
        }
      )

      return documents
        .map((d) => d.fileKey)
        .filter((key): key is string => Boolean(key))
    })

    const cleanupWarnings: string[] = []
    if (isMockStorageEnabled() && fileKeys.length > 0) {
      const uniqueKeys = Array.from(new Set(fileKeys))
      const stillReferenced = await db.document.findMany({
        where: { fileKey: { in: uniqueKeys } },
        select: { fileKey: true },
      })
      const sharedKeys = new Set(stillReferenced.map((r) => r.fileKey))
      for (const key of uniqueKeys) {
        if (!sharedKeys.has(key) && !deleteMockObject(key)) {
          cleanupWarnings.push(`Temporary local mock object could not be removed for a discarded document.`)
        }
      }
    }

    return Response.json({
      ok: true,
      ...(cleanupWarnings.length > 0 ? { cleanupWarnings } : {}),
    })
  })
}
