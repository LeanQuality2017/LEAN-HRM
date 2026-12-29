import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'
import { listOwnedDocumentsMetadata } from '@/lib/institute/student-documents'
import {
  studentDraftPayloadSchema,
  studentDraftSubmitRequestSchema,
  studentFinalSubmitSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'
import {
  createStudentWithProfileTx,
  duplicateCodeMessage,
  isUniqueConstraintError,
  mergeDraftPayload,
  serializeStudentProfile,
  STUDENT_PROFILE_INCLUDE,
} from '@/lib/institute/student-service'

// POST /api/student-drafts/[id]/submit - validate and atomically convert draft to official Student record
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Draft id is required')

    const existing = await db.studentDraft.findUnique({
      where: { id },
      include: {
        company: { select: { timezone: true } },
      },
    })
    assertRecordInInstituteScope(existing, scopeIds, 'Student draft')

    if (existing.status !== 'DRAFT' || existing.convertedStudentId) {
      throw new ApiError(409, 'This registration draft has already been submitted', {
        code: 'ALREADY_SUBMITTED',
        studentId: existing.convertedStudentId,
      })
    }

    const rawBody = await req.json().catch(() => ({}))
    const submitReq = validateStudentBody(studentDraftSubmitRequestSchema, rawBody)

    if (
      submitReq.expectedVersion !== undefined &&
      submitReq.expectedVersion !== existing.version
    ) {
      throw new ApiError(
        409,
        'Draft was modified by another session; reload the latest draft before submitting',
        {
          code: 'STALE_DRAFT',
          currentVersion: existing.version,
        }
      )
    }

    let mergedCandidate: unknown = existing.payload
    if (submitReq.data) {
      const incomingParsed = validateStudentBody(studentDraftPayloadSchema, submitReq.data)
      mergedCandidate = mergeDraftPayload(existing.payload, incomingParsed)
    }

    // Strict final submission validation; failure leaves the draft completely intact and recoverable.
    const finalInput = validateStudentBody(studentFinalSubmitSchema, mergedCandidate)

    try {
      const submittedStudentId = await db.$transaction(async (tx) => {
        const claimed = await tx.studentDraft.updateMany({
          where: {
            id: existing.id,
            status: 'DRAFT',
            convertedStudentId: null,
            version: submitReq.expectedVersion ?? existing.version,
          },
          data: {
            status: 'CONVERTED',
            submittedAt: new Date(),
            version: { increment: 1 },
            updatedById: auth.userId,
            reservedCode: finalInput.code,
            fullName: finalInput.name,
            primaryMobile: finalInput.phone,
            email: finalInput.email ?? null,
            payload: finalInput as unknown as Prisma.InputJsonValue,
          },
        })

        if (claimed.count === 0) {
          throw new ApiError(
            409,
            'Draft was already submitted or modified concurrently; reload to continue',
            { code: 'STALE_OR_SUBMITTED' }
          )
        }

        const createdStudent = await createStudentWithProfileTx(tx, {
          companyId: existing.companyId,
          actorUserId: auth.userId,
          input: finalInput,
          timeZone: existing.company.timezone ?? 'Asia/Kolkata',
          excludeDraftId: existing.id,
          deriveQualificationFromEducations: true,
        })

        await tx.studentDraft.update({
          where: { id: existing.id },
          data: {
            convertedStudentId: createdStudent.id,
          },
        })

        await tx.document.updateMany({
          where: { ownerType: 'STUDENT_DRAFT', ownerId: existing.id, deletedAt: null },
          data: { ownerType: 'STUDENT', ownerId: createdStudent.id },
        })

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.STUDENT_DRAFT_SUBMIT,
          'StudentDraft',
          existing.id,
          {
            companyId: existing.companyId,
            studentId: createdStudent.id,
            code: createdStudent.code,
            name: createdStudent.name,
          }
        )

        return createdStudent.id
      })

      const fullStudent = await db.student.findUniqueOrThrow({
        where: { id: submittedStudentId },
        include: STUDENT_PROFILE_INCLUDE,
      })
      const docs = await listOwnedDocumentsMetadata('STUDENT', submittedStudentId, db)

      return Response.json(
        {
          ok: true,
          data: {
            draftId: existing.id,
            student: serializeStudentProfile(fullStudent, docs),
          },
        },
        { status: 201 }
      )
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        const conflict = await db.student.findUnique({
          where: { code: finalInput.code },
          select: { archivedAt: true },
        })
        throw new ApiError(409, duplicateCodeMessage(conflict?.archivedAt ?? null), {
          field: 'code',
        })
      }
      throw err
    }
  })
}
