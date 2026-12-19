import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { requireStudentManagementScope } from '@/lib/institute/student-policy'

// POST /api/students/[id]/restore - restore an archived student to active state
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentManagementScope(auth)

    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const existing = await db.student.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Student')

    if (!existing.archivedAt) {
      throw new ApiError(409, 'Student is not archived')
    }

    const updated = await db.$transaction(async (tx) => {
      const result = await tx.student.updateMany({
        where: { id, archivedAt: { not: null } },
        data: {
          archivedAt: null,
          archivedById: null,
        },
      })
      if (result.count === 0) {
        throw new ApiError(409, 'Student is not archived')
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.STUDENT_RESTORE, 'Student', id, {
        companyId: existing.companyId,
        code: existing.code,
        name: existing.name,
      })

      return tx.student.findUniqueOrThrow({ where: { id } })
    })

    return Response.json({ ok: true, data: updated })
  })
}
