import { isOwnerRole } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import {
  ApiError,
  assertCompanyInScope,
  type AuthContext,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, TRAINING_STATUS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { deriveTrainingComplianceState } from '@/lib/training/status'
import {
  TRAINING_RECORD_INCLUDE,
  type TrainingRecordDTO,
} from '@/lib/training/queries'

export interface TrainingCreateInput {
  companyId: string
  employeeId: string
  courseName: string
  category: string
  isMandatory: boolean
  status: string
  dueDate?: Date | null
  completedAt?: Date | null
  expiresAt?: Date | null
  provider?: string | null
  certificateRef?: string | null
}

export interface TrainingUpdateInput {
  courseName?: string
  category?: string
  isMandatory?: boolean
  status?: string
  dueDate?: Date | null
  completedAt?: Date | null
  expiresAt?: Date | null
  provider?: string | null
  certificateRef?: string | null
}

/**
 * Assigns or records training for an active same-company employee inside a
 * transaction with an audit log entry.
 */
export async function createTrainingRecord(
  auth: AuthContext,
  administeredIds: string[] | null,
  body: TrainingCreateInput
): Promise<TrainingRecordDTO> {
  assertCompanyInScope(body.companyId, administeredIds)

  const [company, employee] = await Promise.all([
    db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, isActive: true },
    }),
    db.employee.findUnique({
      where: { id: body.employeeId },
      select: {
        id: true,
        employeeCode: true,
        status: true,
        user: { select: { role: true } },
        assignments: {
          where: { companyId: body.companyId, isActive: true },
          select: { id: true },
        },
      },
    }),
  ])

  if (!company || !company.isActive) {
    throw new ApiError(404, 'Active company not found')
  }
  if (!employee) {
    throw new ApiError(404, 'Employee not found')
  }
  if (isOwnerRole(employee.user?.role)) {
    throw new ApiError(403, 'Forbidden: business owner accounts are excluded from employee training assignments')
  }
  if (employee.status !== 'ACTIVE') {
    throw new ApiError(409, 'Cannot assign training to an inactive employee')
  }
  if (employee.assignments.length === 0) {
    throw new ApiError(403, 'Forbidden: employee is not assigned to this company')
  }

  const completedAt =
    body.status === TRAINING_STATUS.COMPLETED
      ? (body.completedAt ?? new Date())
      : null

  if (
    completedAt &&
    body.expiresAt &&
    body.expiresAt.getTime() < completedAt.getTime()
  ) {
    throw new ApiError(400, 'expiresAt must be on or after completedAt')
  }

  const created = await db.$transaction(async (tx) => {
    const record = await tx.employeeTraining.create({
      data: {
        companyId: body.companyId,
        employeeId: employee.id,
        courseName: body.courseName,
        category: body.category,
        isMandatory: body.isMandatory,
        status: body.status,
        dueDate: body.dueDate ?? null,
        completedAt,
        expiresAt: body.expiresAt ?? null,
        provider: body.provider ?? null,
        certificateRef: body.certificateRef ?? null,
        createdById: auth.userId,
      },
      include: TRAINING_RECORD_INCLUDE,
    })

    const auditAction =
      record.status === TRAINING_STATUS.COMPLETED
        ? AUDIT_ACTIONS.TRAINING_COMPLETED
        : record.status === TRAINING_STATUS.WAIVED
          ? AUDIT_ACTIONS.TRAINING_WAIVED
          : AUDIT_ACTIONS.TRAINING_ASSIGNED

    await logAudit(tx, auth.userId, auditAction, 'EmployeeTraining', record.id, {
      companyId: record.companyId,
      employeeId: record.employeeId,
      employeeCode: employee.employeeCode,
      courseName: record.courseName,
      category: record.category,
      status: record.status,
      isMandatory: record.isMandatory,
    })

    return record
  })

  return {
    ...created,
    complianceState: deriveTrainingComplianceState(created),
  }
}

/**
 * Updates, completes, or waives an active training record while preserving the
 * optimistic concurrency guard against finalized records.
 */
export async function updateTrainingRecord(
  auth: AuthContext,
  administeredIds: string[] | null,
  id: string,
  body: TrainingUpdateInput
): Promise<TrainingRecordDTO> {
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
    // Guard against concurrent finalization between initial read and update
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
      include: TRAINING_RECORD_INCLUDE,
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

  return {
    ...updated,
    complianceState: deriveTrainingComplianceState(updated),
  }
}
