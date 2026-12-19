import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'
import {
  studentIdCorrectionSchema,
  validateStudentBody,
} from '@/lib/institute/student-validation'
import {
  assertStudentCodeAvailable,
  duplicateCodeMessage,
  isUniqueConstraintError,
  serializeStudentProfile,
} from '@/lib/institute/student-service'

// POST /api/students/[id]/correct-id - SUPER_ADMIN-only audited correction of submitted Student ID
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }

    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const existing = await db.student.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, null, 'Student')
    assertStudentActive(existing)

    const body = validateStudentBody(studentIdCorrectionSchema, await req.json())
    if (body.newCode === existing.code) {
      throw new ApiError(400, 'New Student ID matches the current Student ID', {
        field: 'newCode',
      })
    }

    try {
      const updated = await db.$transaction(async (tx) => {
        await assertStudentCodeAvailable(tx, body.newCode, { excludeStudentId: existing.id })

        const nextStudent = await tx.student.update({
          where: { id: existing.id },
          data: {
            code: body.newCode,
            updatedById: auth.userId,
          },
        })

        await logAudit(tx, auth.userId, AUDIT_ACTIONS.STUDENT_ID_CORRECT, 'Student', existing.id, {
          companyId: existing.companyId,
          previousCode: existing.code,
          newCode: body.newCode,
          reason: body.reason,
          correctedAt: new Date().toISOString(),
        })

        return nextStudent
      })

      return Response.json({ ok: true, data: serializeStudentProfile(updated) })
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        const conflict = await db.student.findUnique({
          where: { code: body.newCode },
          select: { archivedAt: true },
        })
        throw new ApiError(409, duplicateCodeMessage(conflict?.archivedAt ?? null), {
          field: 'newCode',
        })
      }
      throw err
    }
  })
}
