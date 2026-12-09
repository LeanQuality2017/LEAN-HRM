import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES, TRAINING_STATUS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { trainingUpdateSchema } from '@/lib/training/validation'
import { deriveTrainingComplianceState } from '@/lib/training/status'

// PATCH /api/training/[id] - update, complete, or waive an active training record (HR_ROLES only)
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(trainingUpdateSchema, raw)

    const existing = await db.employeeTraining.findUnique({
      where: { id },
      include: {
        employee: { select: { employeeCode: true } },
      },
    })
    if (!existing) {
      throw new ApiError(404, 'Training record not found')
    }
    assertCompanyInScope(existing.companyId, administeredIds)

    if (
      existing.status === TRAINING_STATUS.COMPLETED ||
      existing.status === TRAINING_STATUS.WAIVED
    ) {
      throw new ApiError(
        409,
        'Completed or waived training records cannot be overwritten; create a new renewal record instead'
      )
    }

    const nextStatus = body.status ?? existing.status
    const nextCompletedAt =
      nextStatus === TRAINING_STATUS.COMPLETED
        ? (body.completedAt ?? existing.completedAt ?? new Date())
        : null
    const nextExpiresAt =
      body.expiresAt !== undefined ? body.expiresAt : existing.expiresAt

    if (
      nextCompletedAt &&
      nextExpiresAt &&
      nextExpiresAt.getTime() < nextCompletedAt.getTime()
    ) {
      throw new ApiError(400, 'expiresAt must be on or after completedAt')
    }

    const updated = await db.$transaction(async (tx) => {
      const locked = await tx.employeeTraining.updateMany({
        where: {
          id: existing.id,
          status: { in: [TRAINING_STATUS.ASSIGNED, TRAINING_STATUS.IN_PROGRESS] },
        },
        data: {
          ...(body.courseName !== undefined ? { courseName: body.courseName } : {}),
          ...(body.category !== undefined ? { category: body.category } : {}),
          ...(body.isMandatory !== undefined ? { isMandatory: body.isMandatory } : {}),
          status: nextStatus,
          ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
          completedAt: nextCompletedAt,
          ...(body.expiresAt !== undefined ? { expiresAt: body.expiresAt } : {}),
          ...(body.provider !== undefined ? { provider: body.provider } : {}),
          ...(body.certificateRef !== undefined ? { certificateRef: body.certificateRef } : {}),
          updatedById: auth.userId,
        },
      })

      if (locked.count === 0) {
        throw new ApiError(409, 'Training record was already finalized concurrently')
      }

      const row = await tx.employeeTraining.findUniqueOrThrow({
        where: { id: existing.id },
        include: {
          company: { select: { id: true, code: true, name: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              status: true,
              user: { select: { name: true } },
            },
          },
        },
      })

      const auditAction =
        nextStatus === TRAINING_STATUS.COMPLETED
          ? AUDIT_ACTIONS.TRAINING_COMPLETED
          : nextStatus === TRAINING_STATUS.WAIVED
            ? AUDIT_ACTIONS.TRAINING_WAIVED
            : AUDIT_ACTIONS.TRAINING_UPDATED

      await logAudit(tx, auth.userId, auditAction, 'EmployeeTraining', row.id, {
        companyId: row.companyId,
        employeeId: row.employeeId,
        employeeCode: existing.employee.employeeCode,
        courseName: row.courseName,
        previousStatus: existing.status,
        status: row.status,
      })

      return row
    })

    return Response.json({
      ok: true,
      data: {
        ...updated,
        complianceState: deriveTrainingComplianceState(updated),
      },
    })
  })
}
