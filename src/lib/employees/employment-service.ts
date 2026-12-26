import { Prisma } from '@prisma/client'
import type { z } from 'zod'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import { db } from '@/lib/db'
import { ApiError, assertCompanyInScope, type AuthContext } from '@/lib/api-auth'
import {
  AUDIT_ACTIONS,
  EMPLOYMENT_REASON_MIN,
  EMPLOYMENT_TYPES,
  HR_ROLES,
  PROBATION_STATUS,
  ROLES,
  WORK_MODES,
  todayISO,
  type ProbationStatus,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { isLoginProvisioned } from '@/lib/account'
import { serializeMoney } from '@/lib/shared/money'
import type { employeeUpdateSchema } from '@/lib/validation'
import {
  employmentAssignmentUpdateSchema,
  isFutureEffectiveDate,
  parseIsoDateStrict,
  toIsoDateOnly,
  validateJoiningDates,
  validateProbationDates,
  wouldCreateAssignmentCycle,
} from '@/lib/employees/employment-policy'

type TxClient = Prisma.TransactionClient

export interface TransferExecutionInput {
  employeeId: string
  targetCompanyId: string
  sourceCompanyId?: string | null
  deactivateSource: boolean
  departmentId?: string | null
  designationId?: string | null
  designationText?: string | null
  managerId?: string | null
  companyJoinedAt?: string | null
  employmentType?: string | null
  locationId?: string | null
  workMode?: string | null
  effectiveDateObj: Date
  reason: string
  actorUserId: string
  existingChangeRecordId?: string | null
}

export interface ProbationExecutionInput {
  employeeId: string
  probationStatus: ProbationStatus
  probationStartDate?: string | null
  probationEndDate?: string | null
  probationConfirmedAt?: string | null
  probationNotes?: string | null
  effectiveDateObj: Date
  reason: string
  actorUserId: string
  existingChangeRecordId?: string | null
}

/**
 * Acquires a deterministic transaction-scoped advisory lock per company
 * to prevent concurrent reporting hierarchy mutations from forming cycles.
 */
/**
 * Loads active company reporting edges including the legacy primary manager
 * fallback so cycle checks cannot be bypassed by legacy-only manager links.
 */
export async function loadActiveCompanyManagerEdges(
  tx: TxClient | typeof db,
  companyId: string
): Promise<Array<{ employeeId: string; managerId: string | null }>> {
  const rows = await tx.employeeCompanyAssignment.findMany({
    where: { companyId, isActive: true },
    select: {
      employeeId: true,
      managerId: true,
      isPrimary: true,
      employee: { select: { managerId: true } },
    },
  })
  return rows.map((row) => ({
    employeeId: row.employeeId,
    managerId: row.managerId ?? (row.isPrimary ? row.employee.managerId : null),
  }))
}

export async function lockCompanyHierarchy(tx: TxClient, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`e03_hierarchy:${companyId}`}))`
}

/**
 * Acquires a deterministic transaction-scoped advisory lock per employee
 * to serialize primary company / assignment / probation mutations.
 */
export async function lockEmployeeEmployment(tx: TxClient, employeeId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`e03_emp:${employeeId}`}))`
}

/**
 * Synchronizes legacy Employee.managerId strictly from the current active
 * primary assignment (clears to null when none or when primary has no manager).
 */
export async function syncLegacyPrimaryManager(tx: TxClient, employeeId: string): Promise<string | null> {
  const activePrimary = await tx.employeeCompanyAssignment.findFirst({
    where: { employeeId, isPrimary: true, isActive: true },
    select: { managerId: true },
  })
  const nextManagerId = activePrimary?.managerId ?? null
  await tx.employee.update({
    where: { id: employeeId },
    data: { managerId: nextManagerId },
  })
  return nextManagerId
}

/**
 * Synchronizes legacy Employee.designation strictly from the active primary
 * assignment when that assignment carries a designation label.
 */
export async function syncLegacyPrimaryDesignation(
  tx: TxClient,
  employeeId: string
): Promise<string | null> {
  const activePrimary = await tx.employeeCompanyAssignment.findFirst({
    where: { employeeId, isPrimary: true, isActive: true },
    select: { designation: true },
  })
  const designation = activePrimary?.designation ?? null
  if (designation !== null) {
    await tx.employee.update({
      where: { id: employeeId },
      data: { designation },
    })
  }
  return designation
}

/**
 * Centralized synchronization of legacy Employee.managerId and Employee.designation
 * from the active primary company assignment. Secondary-company assignments remain
 * independent and are never overwritten here.
 */
export async function syncLegacyPrimaryFields(
  tx: TxClient,
  employeeId: string
): Promise<{ managerId: string | null; designation: string | null }> {
  const activePrimary = await tx.employeeCompanyAssignment.findFirst({
    where: { employeeId, isPrimary: true, isActive: true },
    select: { managerId: true, designation: true },
  })
  const managerId = activePrimary?.managerId ?? null
  const designation = activePrimary?.designation ?? null
  await tx.employee.update({
    where: { id: employeeId },
    data: {
      managerId,
      ...(designation !== null ? { designation } : {}),
    },
  })
  return { managerId, designation }
}

/**
 * Executes an effective company transfer atomically within a transaction.
 * Used identically for immediate transfers (effectiveDate <= today) and
 * due scheduled transfers applied later via applyDueEmploymentChanges().
 */
export async function applyTransferImmediate(
  tx: TxClient,
  input: TransferExecutionInput
) {
  await lockEmployeeEmployment(tx, input.employeeId)
  await lockCompanyHierarchy(tx, input.targetCompanyId)

  const employee = await tx.employee.findUnique({
    where: { id: input.employeeId },
    select: {
      id: true,
      designation: true,
      joinedAt: true,
      groupJoinedAt: true,
      assignments: {
        select: {
          id: true,
          companyId: true,
          isPrimary: true,
          isActive: true,
          managerId: true,
        },
      },
    },
  })
  if (!employee) throw new ApiError(404, 'Employee not found')

  const targetCompany = await tx.company.findUnique({
    where: { id: input.targetCompanyId },
    select: { id: true, name: true, code: true, isActive: true },
  })
  if (!targetCompany) throw new ApiError(404, 'Target company not found')
  if (!targetCompany.isActive) {
    throw new ApiError(400, 'Cannot transfer employee to an inactive company')
  }

  const effectiveGroupJoined = toIsoDateOnly(employee.groupJoinedAt ?? employee.joinedAt)
  const joinErr = validateJoiningDates({
    groupJoinedAt: effectiveGroupJoined,
    companyJoinedAt: input.companyJoinedAt ?? null,
  })
  if (joinErr) throw new ApiError(400, joinErr)

  if (input.departmentId) {
    const dept = await tx.department.findUnique({
      where: { id: input.departmentId },
      select: { companyId: true, isActive: true },
    })
    if (!dept || dept.companyId !== input.targetCompanyId || !dept.isActive) {
      throw new ApiError(400, 'Invalid or inactive department for target company')
    }
  }

  const hasDesignationSpec =
    input.designationId !== undefined || input.designationText !== undefined
  let resolvedDesig = input.designationText ?? employee.designation
  if (input.designationId) {
    const desig = await tx.designation.findUnique({
      where: { id: input.designationId },
      select: { companyId: true, isActive: true, name: true },
    })
    if (!desig || desig.companyId !== input.targetCompanyId || !desig.isActive) {
      throw new ApiError(400, 'Invalid or inactive designation for target company')
    }
    resolvedDesig = desig.name
  }

  if (input.locationId) {
    const loc = await tx.officeLocation.findUnique({
      where: { id: input.locationId },
      select: { companyId: true, isActive: true },
    })
    if (!loc || loc.companyId !== input.targetCompanyId || !loc.isActive) {
      throw new ApiError(400, 'Invalid or inactive office location for target company')
    }
  }

  if (input.managerId) {
    if (input.managerId === employee.id) {
      throw new ApiError(400, 'An employee cannot report to themselves')
    }
    const mgrExists = await tx.employeeCompanyAssignment.findFirst({
      where: { employeeId: input.managerId, companyId: input.targetCompanyId, isActive: true },
      select: { id: true },
    })
    if (!mgrExists) {
      throw new ApiError(400, 'Reporting manager must be active in target company')
    }
    const edges = await loadActiveCompanyManagerEdges(tx, input.targetCompanyId)
    if (wouldCreateAssignmentCycle(employee.id, input.managerId, edges)) {
      throw new ApiError(400, 'Reporting hierarchy cycle detected in target company')
    }
  }

  const currentPrimary = employee.assignments.find((a) => a.isPrimary && a.isActive)
  const previousCompanyId = currentPrimary?.companyId ?? input.sourceCompanyId ?? null

  // Clear previous primary flag without deleting historical rows
  await tx.employeeCompanyAssignment.updateMany({
    where: { employeeId: employee.id, isPrimary: true },
    data: { isPrimary: false },
  })

  // Optionally mark source assignment inactive while preserving history
  if (
    input.deactivateSource &&
    input.sourceCompanyId &&
    input.sourceCompanyId !== input.targetCompanyId
  ) {
    await tx.employeeCompanyAssignment.updateMany({
      where: { employeeId: employee.id, companyId: input.sourceCompanyId },
      data: { isActive: false, isPrimary: false, endedAt: input.effectiveDateObj },
    })
  }

  const existingTarget = await tx.employeeCompanyAssignment.findUnique({
    where: {
      employeeId_companyId: {
        employeeId: employee.id,
        companyId: input.targetCompanyId,
      },
    },
    select: { id: true, managerId: true },
  })

  const nextTargetManagerId =
    input.managerId !== undefined ? input.managerId : existingTarget?.managerId ?? null

  const targetAssignment = await tx.employeeCompanyAssignment.upsert({
    where: {
      employeeId_companyId: {
        employeeId: employee.id,
        companyId: input.targetCompanyId,
      },
    },
    create: {
      employeeId: employee.id,
      companyId: input.targetCompanyId,
      isPrimary: true,
      isActive: true,
      departmentId: input.departmentId ?? null,
      designationId: input.designationId ?? null,
      designation: resolvedDesig,
      managerId: nextTargetManagerId,
      joinedAt: input.companyJoinedAt ? parseIsoDateStrict(input.companyJoinedAt) : input.effectiveDateObj,
      employmentType: input.employmentType ?? null,
      locationId: input.locationId ?? null,
      workMode: input.workMode ?? null,
    },
    update: {
      isPrimary: true,
      isActive: true,
      endedAt: null,
      departmentId: input.departmentId !== undefined ? input.departmentId : undefined,
      designationId: input.designationId !== undefined ? input.designationId : undefined,
      designation: hasDesignationSpec ? resolvedDesig : undefined,
      managerId: input.managerId !== undefined ? input.managerId : undefined,
      joinedAt: input.companyJoinedAt ? parseIsoDateStrict(input.companyJoinedAt) : undefined,
      employmentType: input.employmentType !== undefined ? input.employmentType : undefined,
      locationId: input.locationId !== undefined ? input.locationId : undefined,
      workMode: input.workMode !== undefined ? input.workMode : undefined,
    },
  })

  // Always preserve groupJoinedAt and synchronize legacy Employee fields with the NEW active primary.
  await tx.employee.update({
    where: { id: employee.id },
    data: {
      groupJoinedAt: employee.groupJoinedAt ?? employee.joinedAt,
    },
  })
  await syncLegacyPrimaryFields(tx, employee.id)

  if (input.existingChangeRecordId) {
    await tx.employmentChangeRecord.update({
      where: { id: input.existingChangeRecordId },
      data: { appliedAt: new Date(), assignmentId: targetAssignment.id },
    })
  } else {
    await tx.employmentChangeRecord.create({
      data: {
        employeeId: employee.id,
        companyId: input.targetCompanyId,
        assignmentId: targetAssignment.id,
        changeType: 'COMPANY_TRANSFER',
        previousValue: {
          primaryCompanyId: previousCompanyId,
          deactivatedSource: input.deactivateSource ? input.sourceCompanyId ?? null : null,
        },
        newValue: {
          primaryCompanyId: input.targetCompanyId,
          companyCode: targetCompany.code,
          companyName: targetCompany.name,
          deactivateSource: input.deactivateSource,
          sourceCompanyId: input.sourceCompanyId ?? null,
          managerId: targetAssignment.managerId ?? null,
        },
        effectiveDate: input.effectiveDateObj,
        appliedAt: new Date(),
        reason: input.reason,
        actorUserId: input.actorUserId,
      },
    })
  }

  await logAudit(
    tx,
    input.actorUserId,
    AUDIT_ACTIONS.EMPLOYMENT_TRANSFER,
    'EmployeeCompanyAssignment',
    targetAssignment.id,
    {
      employeeId: employee.id,
      fromCompanyId: previousCompanyId,
      toCompanyId: input.targetCompanyId,
      effectiveDate: toIsoDateOnly(input.effectiveDateObj),
      deactivateSource: input.deactivateSource,
      scheduledApply: Boolean(input.existingChangeRecordId),
    }
  )

  return targetAssignment
}

/**
 * Executes an effective manual probation update atomically within a transaction.
 */
export async function applyProbationImmediate(
  tx: TxClient,
  input: ProbationExecutionInput
) {
  await lockEmployeeEmployment(tx, input.employeeId)

  const validationError = validateProbationDates({
    status: input.probationStatus,
    startDate: input.probationStartDate,
    endDate: input.probationEndDate,
    confirmedAt: input.probationConfirmedAt,
  })
  if (validationError) throw new ApiError(400, validationError)

  const employee = await tx.employee.findUnique({
    where: { id: input.employeeId },
    select: {
      id: true,
      probationStatus: true,
      probationStartDate: true,
      probationEndDate: true,
      probationConfirmedAt: true,
      probationNotes: true,
    },
  })
  if (!employee) throw new ApiError(404, 'Employee not found')

  const action =
    input.probationStatus === PROBATION_STATUS.CONFIRMED
      ? 'CONFIRMATION'
      : input.probationStatus === PROBATION_STATUS.EXTENDED
        ? 'EXTENSION'
        : input.probationStatus === PROBATION_STATUS.NOT_APPLICABLE
          ? 'MARK_NOT_APPLICABLE'
          : employee.probationStatus === PROBATION_STATUS.UNKNOWN
            ? 'SET'
            : 'UPDATE'

  const changeType =
    action === 'CONFIRMATION'
      ? 'PROBATION_CONFIRMATION'
      : action === 'EXTENSION'
        ? 'PROBATION_EXTENSION'
        : 'PROBATION_UPDATE'

  const nextStart = input.probationStartDate ? parseIsoDateStrict(input.probationStartDate) : null
  const nextEnd = input.probationEndDate ? parseIsoDateStrict(input.probationEndDate) : null
  const nextConfirmed = input.probationConfirmedAt ? parseIsoDateStrict(input.probationConfirmedAt) : null

  const emp = await tx.employee.update({
    where: { id: employee.id },
    data: {
      probationStatus: input.probationStatus,
      probationStartDate: nextStart,
      probationEndDate: nextEnd,
      probationConfirmedAt: nextConfirmed,
      probationNotes: input.probationNotes ?? null,
    },
    select: {
      id: true,
      probationStatus: true,
      probationStartDate: true,
      probationEndDate: true,
      probationConfirmedAt: true,
      probationNotes: true,
    },
  })

  await tx.employeeProbationHistory.create({
    data: {
      employeeId: employee.id,
      action,
      previousStatus: employee.probationStatus,
      newStatus: input.probationStatus,
      previousStartDate: employee.probationStartDate,
      newStartDate: nextStart,
      previousEndDate: employee.probationEndDate,
      newEndDate: nextEnd,
      effectiveDate: input.effectiveDateObj,
      reason: input.reason,
      actorUserId: input.actorUserId,
    },
  })

  if (input.existingChangeRecordId) {
    await tx.employmentChangeRecord.update({
      where: { id: input.existingChangeRecordId },
      data: { appliedAt: new Date() },
    })
  } else {
    await tx.employmentChangeRecord.create({
      data: {
        employeeId: employee.id,
        companyId: null,
        assignmentId: null,
        changeType,
        previousValue: {
          probationStatus: employee.probationStatus,
          probationStartDate: toIsoDateOnly(employee.probationStartDate),
          probationEndDate: toIsoDateOnly(employee.probationEndDate),
          probationConfirmedAt: toIsoDateOnly(employee.probationConfirmedAt),
        },
        newValue: {
          probationStatus: input.probationStatus,
          probationStartDate: input.probationStartDate ?? null,
          probationEndDate: input.probationEndDate ?? null,
          probationConfirmedAt: input.probationConfirmedAt ?? null,
          probationNotes: input.probationNotes ?? null,
        },
        effectiveDate: input.effectiveDateObj,
        appliedAt: new Date(),
        reason: input.reason,
        actorUserId: input.actorUserId,
      },
    })
  }

  await logAudit(
    tx,
    input.actorUserId,
    AUDIT_ACTIONS.EMPLOYMENT_PROBATION_UPDATE,
    'Employee',
    employee.id,
    {
      action,
      previousStatus: employee.probationStatus,
      newStatus: input.probationStatus,
      effectiveDate: toIsoDateOnly(input.effectiveDateObj),
      scheduledApply: Boolean(input.existingChangeRecordId),
    }
  )

  return emp
}

export interface DueApplyConflict {
  id: string
  changeType: string
  reason: string
}

export interface DueApplyResult {
  applied: number
  conflicts: DueApplyConflict[]
  skipped: Array<{ id: string; reason: string }>
}

class DueChangeConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DueChangeConflictError'
  }
}

function conflict(message: string): never {
  throw new DueChangeConflictError(message)
}

function prevString(prev: Record<string, unknown>, key: string): string | null {
  return typeof prev[key] === 'string' ? (prev[key] as string) : null
}

function sameNullableString(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  return (a ?? null) === (b ?? null)
}

async function assertDueActorAuthorized(
  tx: TxClient,
  recordActorUserId: string,
  runnerActorUserId: string,
  requireSuperAdmin: boolean,
  employeeId: string,
  companyId: string | null
): Promise<void> {
  // Read current authority under the same transaction as the due-change claim.
  const actors = await tx.$queryRaw<Array<{ id: string; role: string; isActive: boolean }>>`
    SELECT id, role, "isActive" FROM "User"
    WHERE id IN (${recordActorUserId}, ${runnerActorUserId}) ORDER BY id FOR SHARE
  `
  const recordActor = actors.find((user) => user.id === recordActorUserId)
  const runnerActor = actors.find((user) => user.id === runnerActorUserId)
  if (!recordActor || !recordActor.isActive) {
    conflict('Scheduling actor is inactive or no longer exists')
  }
  if (!runnerActor || !runnerActor.isActive) {
    conflict('Scheduled change runner actor is inactive or no longer exists')
  }
  if (requireSuperAdmin) {
    if (recordActor.role !== ROLES.SUPER_ADMIN) {
      conflict('Scheduled company transfer requires a SUPER_ADMIN approver')
    }
    if (runnerActor.role !== ROLES.SUPER_ADMIN) {
      conflict('Scheduled company transfer application requires a SUPER_ADMIN runner')
    }
  } else {
    if (!HR_ROLES.includes(recordActor.role)) {
      conflict('Scheduling actor no longer has employment management authority')
    }
    if (!HR_ROLES.includes(runnerActor.role)) {
      conflict('Scheduled change runner lacks employment management authority')
    }
    const scopedActors = actors.filter((actor) => actor.role !== ROLES.SUPER_ADMIN)
    if (!scopedActors.length) return
    const required = companyId ? [companyId] : (
      await tx.$queryRaw<Array<{ companyId: string }>>`
        SELECT "companyId" FROM "EmployeeCompanyAssignment"
        WHERE "employeeId" = ${employeeId} AND "isActive" = true ORDER BY id FOR SHARE
      `
    ).map((row) => row.companyId)
    for (const actor of scopedActors) {
      const scopes = await tx.$queryRaw<Array<{ companyId: string }>>`
        SELECT "companyId" FROM "UserCompanyScope" WHERE "userId" = ${actor.id} ORDER BY id FOR SHARE
      `
      if (!canAdminFullyScopeEmployee(scopes.map((row) => row.companyId), required)) {
        conflict('Scheduled change exceeds current administrative scope')
      }
    }
  }
}

/**
 * Safe, idempotent due-change application service.
 * Finds EmploymentChangeRecord rows where appliedAt IS NULL and effectiveDate <= asOfDate,
 * acquires a per-employee advisory lock and atomically claims the record BEFORE any side
 * effects, revalidates the previously approved baseline state, and applies atomically.
 * NOTE: No live scheduler or external cron is enabled in E03.
 */
export async function applyDueEmploymentChanges(options: {
  asOfDateIso: string
  actorUserId: string
}): Promise<DueApplyResult> {
  const asOf = parseIsoDateStrict(options.asOfDateIso)
  if (!asOf) {
    throw new ApiError(400, 'Invalid asOfDateIso (expected YYYY-MM-DD)')
  }

  const dueRecords = await db.employmentChangeRecord.findMany({
    where: {
      appliedAt: null,
      effectiveDate: { lte: asOf },
    },
    orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, employeeId: true, changeType: true },
  })

  let applied = 0
  const conflicts: DueApplyConflict[] = []
  const skipped: Array<{ id: string; reason: string }> = []

  for (const rec of dueRecords) {
    try {
      const outcome = await db.$transaction(async (tx) => {
        // Serialize per employee BEFORE reading or claiming the change record.
        await lockEmployeeEmployment(tx, rec.employeeId)

        // Atomic claim: only one concurrent worker can flip appliedAt from NULL.
        // Downstream validation failures throw and roll this claim back.
        const claim = await tx.employmentChangeRecord.updateMany({
          where: { id: rec.id, appliedAt: null, effectiveDate: { lte: asOf } },
          data: { appliedAt: new Date() },
        })
        if (claim.count === 0) {
          return 'ALREADY_APPLIED' as const
        }

        const fresh = await tx.employmentChangeRecord.findUnique({ where: { id: rec.id } })
        if (!fresh) return 'ALREADY_APPLIED' as const

        const nv = (fresh.newValue ?? {}) as Record<string, unknown>
        const pv = (fresh.previousValue ?? {}) as Record<string, unknown>

        if (fresh.changeType === 'COMPANY_TRANSFER') {
          await assertDueActorAuthorized(tx, fresh.actorUserId, options.actorUserId, true, fresh.employeeId, fresh.assignmentId ? fresh.companyId : null)

          const targetCompanyId =
            typeof nv.targetCompanyId === 'string'
              ? nv.targetCompanyId
              : typeof nv.primaryCompanyId === 'string'
                ? nv.primaryCompanyId
                : null
          if (!targetCompanyId) {
            throw new ApiError(400, 'Missing targetCompanyId in scheduled transfer payload')
          }

          // Stale baseline: primary company must still match the approved state at scheduling.
          const expectedPrimaryCompanyId = prevString(pv, 'primaryCompanyId')
          const currentPrimary = await tx.employeeCompanyAssignment.findFirst({
            where: { employeeId: fresh.employeeId, isPrimary: true, isActive: true },
            select: { companyId: true },
          })
          if ('primaryCompanyId' in pv) {
            if ((currentPrimary?.companyId ?? null) !== expectedPrimaryCompanyId) {
              conflict('Employee primary company changed after this transfer was scheduled')
            }
          } else if (expectedPrimaryCompanyId && currentPrimary?.companyId !== expectedPrimaryCompanyId) {
            conflict('Employee primary company changed after this transfer was scheduled')
          }
          if (currentPrimary?.companyId === targetCompanyId) {
            conflict('Employee is already primary in the scheduled target company')
          }

          await applyTransferImmediate(tx, {
            employeeId: fresh.employeeId,
            targetCompanyId,
            sourceCompanyId: typeof nv.sourceCompanyId === 'string' ? nv.sourceCompanyId : null,
            deactivateSource: Boolean(nv.deactivateSource),
            departmentId:
              'departmentId' in nv
                ? typeof nv.departmentId === 'string'
                  ? nv.departmentId
                  : null
                : undefined,
            designationId:
              'designationId' in nv
                ? typeof nv.designationId === 'string'
                  ? nv.designationId
                  : null
                : undefined,
            designationText:
              'designationText' in nv && typeof nv.designationText === 'string'
                ? nv.designationText
                : undefined,
            managerId:
              'managerId' in nv
                ? typeof nv.managerId === 'string'
                  ? nv.managerId
                  : null
                : undefined,
            companyJoinedAt: typeof nv.companyJoinedAt === 'string' ? nv.companyJoinedAt : null,
            employmentType:
              'employmentType' in nv
                ? typeof nv.employmentType === 'string'
                  ? nv.employmentType
                  : null
                : undefined,
            locationId:
              'locationId' in nv
                ? typeof nv.locationId === 'string'
                  ? nv.locationId
                  : null
                : undefined,
            workMode:
              'workMode' in nv
                ? typeof nv.workMode === 'string'
                  ? nv.workMode
                  : null
                : undefined,
            effectiveDateObj: fresh.effectiveDate,
            reason: fresh.reason,
            actorUserId: options.actorUserId,
            existingChangeRecordId: fresh.id,
          })
          return 'APPLIED' as const
        }

        if (
          fresh.changeType === 'PROBATION_UPDATE' ||
          fresh.changeType === 'PROBATION_EXTENSION' ||
          fresh.changeType === 'PROBATION_CONFIRMATION'
        ) {
          await assertDueActorAuthorized(tx, fresh.actorUserId, options.actorUserId, false, fresh.employeeId, fresh.assignmentId ? fresh.companyId : null)

          const status =
            typeof nv.probationStatus === 'string' ? (nv.probationStatus as ProbationStatus) : null
          if (!status) {
            throw new ApiError(400, 'Missing probationStatus in scheduled probation payload')
          }

          // E07.1 safeguard: scheduled probation confirmation MUST be backed by an
          // approved ProbationActionRequest reviewed by an active SUPER_ADMIN.
          if (
            fresh.changeType === 'PROBATION_CONFIRMATION' ||
            status === PROBATION_STATUS.CONFIRMED
          ) {
            const approvedReqId =
              typeof nv.approvedProbationRequestId === 'string'
                ? nv.approvedProbationRequestId
                : null
            if (!approvedReqId) {
              throw new ApiError(
                403,
                'Scheduled probation confirmation lacks an approved Lifecycle workflow request'
              )
            }
            const approvedReq = await tx.probationActionRequest.findUnique({
              where: { id: approvedReqId },
              select: {
                id: true,
                employeeId: true,
                requestType: true,
                status: true,
                reviewedBy: { select: { role: true, isActive: true } },
              },
            })
            if (
              !approvedReq ||
              approvedReq.employeeId !== fresh.employeeId ||
              approvedReq.requestType !== 'CONFIRMATION' ||
              approvedReq.status !== 'APPROVED' ||
              !approvedReq.reviewedBy?.isActive ||
              approvedReq.reviewedBy.role !== ROLES.SUPER_ADMIN
            ) {
              throw new ApiError(
                403,
                'Scheduled probation confirmation is not backed by an active Super Admin approval'
              )
            }
          }

          const emp = await tx.employee.findUnique({
            where: { id: fresh.employeeId },
            select: {
              probationStatus: true,
              probationStartDate: true,
              probationEndDate: true,
              probationConfirmedAt: true,
            },
          })
          if (!emp) conflict('Employee no longer exists')
          if (
            'probationStatus' in pv &&
            (pv.probationStatus ?? null) !== (emp.probationStatus ?? null)
          ) {
            conflict('Probation status changed after this probation change was scheduled')
          }
          if (
            'probationStartDate' in pv &&
            !sameNullableString(prevString(pv, 'probationStartDate'), toIsoDateOnly(emp.probationStartDate))
          ) {
            conflict('Probation start date changed after this probation change was scheduled')
          }
          if (
            'probationEndDate' in pv &&
            !sameNullableString(prevString(pv, 'probationEndDate'), toIsoDateOnly(emp.probationEndDate))
          ) {
            conflict('Probation end date changed after this probation change was scheduled')
          }
          if (
            'probationConfirmedAt' in pv &&
            !sameNullableString(prevString(pv, 'probationConfirmedAt'), toIsoDateOnly(emp.probationConfirmedAt))
          ) {
            conflict('Probation confirmation date changed after this probation change was scheduled')
          }

          await applyProbationImmediate(tx, {
            employeeId: fresh.employeeId,
            probationStatus: status,
            probationStartDate:
              typeof nv.probationStartDate === 'string' ? nv.probationStartDate : null,
            probationEndDate:
              typeof nv.probationEndDate === 'string' ? nv.probationEndDate : null,
            probationConfirmedAt:
              typeof nv.probationConfirmedAt === 'string' ? nv.probationConfirmedAt : null,
            probationNotes: typeof nv.probationNotes === 'string' ? nv.probationNotes : null,
            effectiveDateObj: fresh.effectiveDate,
            reason: fresh.reason,
            actorUserId: options.actorUserId,
            existingChangeRecordId: fresh.id,
          })
          return 'APPLIED' as const
        }

        if (
          fresh.changeType === 'JOINING_DATE_CHANGE' &&
          !fresh.assignmentId &&
          typeof nv.groupJoinedAt === 'string'
        ) {
          await assertDueActorAuthorized(tx, fresh.actorUserId, options.actorUserId, false, fresh.employeeId, fresh.assignmentId ? fresh.companyId : null)

          const emp = await tx.employee.findUnique({
            where: { id: fresh.employeeId },
            select: {
              joinedAt: true,
              groupJoinedAt: true,
              assignments: {
                where: { isActive: true },
                select: { joinedAt: true },
              },
            },
          })
          if (!emp) conflict('Employee no longer exists')
          if (
            'groupJoinedAt' in pv &&
            !sameNullableString(
              prevString(pv, 'groupJoinedAt'),
              toIsoDateOnly(emp.groupJoinedAt ?? emp.joinedAt)
            )
          ) {
            conflict('Group joining date changed after this change was scheduled')
          }

          const nextGroupDate = parseIsoDateStrict(nv.groupJoinedAt)
          if (!nextGroupDate) conflict('Scheduled group joining date is invalid')
          for (const activeAssignment of emp.assignments) {
            const joinErr = validateJoiningDates({
              groupJoinedAt: nv.groupJoinedAt,
              companyJoinedAt: toIsoDateOnly(activeAssignment.joinedAt),
            })
            if (joinErr) {
              conflict(`Scheduled group joining date conflicts with an active company joining date: ${joinErr}`)
            }
          }

          await tx.employee.update({
            where: { id: fresh.employeeId },
            data: { groupJoinedAt: nextGroupDate },
          })
          return 'APPLIED' as const
        }

        // Assignment-level scheduled changes
        if (fresh.assignmentId && fresh.companyId) {
          await assertDueActorAuthorized(tx, fresh.actorUserId, options.actorUserId, false, fresh.employeeId, fresh.assignmentId ? fresh.companyId : null)
          const companyId = fresh.companyId
          await lockCompanyHierarchy(tx, companyId)

          const company = await tx.company.findUnique({
            where: { id: companyId },
            select: { isActive: true },
          })
          if (!company || !company.isActive) {
            conflict('Scheduled change company is inactive')
          }

          const assignment = await tx.employeeCompanyAssignment.findUnique({
            where: { id: fresh.assignmentId },
            select: {
              id: true,
              employeeId: true,
              companyId: true,
              isPrimary: true,
              isActive: true,
              departmentId: true,
              designationId: true,
              designation: true,
              managerId: true,
              joinedAt: true,
              employmentType: true,
              locationId: true,
              workMode: true,
              employee: { select: { managerId: true, designation: true } },
            },
          })
          if (
            !assignment ||
            !assignment.isActive ||
            assignment.employeeId !== fresh.employeeId
          ) {
            conflict('Target assignment is no longer active')
          }
          if (assignment.companyId !== companyId) {
            conflict('Target assignment no longer belongs to the scheduled company')
          }
          const effectiveAssignmentManagerId =
            assignment.managerId ?? (assignment.isPrimary ? assignment.employee.managerId : null)
          const effectiveAssignmentDesignation =
            assignment.designation ?? (assignment.isPrimary ? assignment.employee.designation : null)

          if (fresh.changeType === 'WORK_MODE_CHANGE' && 'workMode' in nv) {
            if ('workMode' in pv && !sameNullableString(prevString(pv, 'workMode'), assignment.workMode)) {
              conflict('Work mode changed after this change was scheduled')
            }
            const nextWorkMode =
              nv.workMode === null ? null : typeof nv.workMode === 'string' ? nv.workMode : undefined
            if (
              nextWorkMode === undefined ||
              (nextWorkMode !== null && !(WORK_MODES as readonly string[]).includes(nextWorkMode))
            ) {
              conflict('Scheduled work mode is invalid')
            }
            await tx.employeeCompanyAssignment.update({
              where: { id: assignment.id },
              data: { workMode: nextWorkMode },
            })
          } else if (fresh.changeType === 'EMPLOYMENT_TYPE_CHANGE' && 'employmentType' in nv) {
            if (
              'employmentType' in pv &&
              !sameNullableString(prevString(pv, 'employmentType'), assignment.employmentType)
            ) {
              conflict('Employment type changed after this change was scheduled')
            }
            const nextEmploymentType =
              nv.employmentType === null
                ? null
                : typeof nv.employmentType === 'string'
                  ? nv.employmentType
                  : undefined
            if (
              nextEmploymentType === undefined ||
              (nextEmploymentType !== null &&
                !(EMPLOYMENT_TYPES as readonly string[]).includes(nextEmploymentType))
            ) {
              conflict('Scheduled employment type is invalid')
            }
            await tx.employeeCompanyAssignment.update({
              where: { id: assignment.id },
              data: { employmentType: nextEmploymentType },
            })
          } else if (fresh.changeType === 'DEPARTMENT_CHANGE' && 'departmentId' in nv) {
            if (
              'departmentId' in pv &&
              !sameNullableString(prevString(pv, 'departmentId'), assignment.departmentId)
            ) {
              conflict('Department changed after this change was scheduled')
            }
            const deptId = typeof nv.departmentId === 'string' ? nv.departmentId : null
            if (deptId) {
              const dept = await tx.department.findUnique({
                where: { id: deptId },
                select: { companyId: true, isActive: true },
              })
              if (!dept || dept.companyId !== companyId || !dept.isActive) {
                conflict('Scheduled department is no longer active in this company')
              }
            }
            await tx.employeeCompanyAssignment.update({
              where: { id: assignment.id },
              data: { departmentId: deptId },
            })
          } else if (
            (fresh.changeType === 'DESIGNATION_CHANGE' || fresh.changeType === 'PROMOTION') &&
            ('designationId' in nv || 'designation' in nv)
          ) {
            if (
              'designationId' in pv &&
              !sameNullableString(prevString(pv, 'designationId'), assignment.designationId)
            ) {
              conflict('Designation master changed after this change was scheduled')
            }
            if (
              'designation' in pv &&
              !sameNullableString(prevString(pv, 'designation'), effectiveAssignmentDesignation)
            ) {
              conflict('Designation text changed after this change was scheduled')
            }
            const desigId = typeof nv.designationId === 'string' ? nv.designationId : null
            let desigName = typeof nv.designation === 'string' ? nv.designation : undefined
            if (desigId) {
              const desig = await tx.designation.findUnique({
                where: { id: desigId },
                select: { companyId: true, isActive: true, name: true },
              })
              if (!desig || desig.companyId !== companyId || !desig.isActive) {
                conflict('Scheduled designation is no longer active in this company')
              }
              desigName = desig.name
            }
            await tx.employeeCompanyAssignment.update({
              where: { id: assignment.id },
              data: {
                designationId: 'designationId' in nv ? desigId : undefined,
                designation: desigName,
              },
            })
            if (assignment.isPrimary) {
              await syncLegacyPrimaryFields(tx, fresh.employeeId)
            }
          } else if (fresh.changeType === 'LOCATION_CHANGE' && 'locationId' in nv) {
            if (
              'locationId' in pv &&
              !sameNullableString(prevString(pv, 'locationId'), assignment.locationId)
            ) {
              conflict('Office location changed after this change was scheduled')
            }
            const locId = typeof nv.locationId === 'string' ? nv.locationId : null
            if (locId) {
              const loc = await tx.officeLocation.findUnique({
                where: { id: locId },
                select: { companyId: true, isActive: true },
              })
              if (!loc || loc.companyId !== companyId || !loc.isActive) {
                conflict('Scheduled location is no longer active in this company')
              }
            }
            await tx.employeeCompanyAssignment.update({
              where: { id: assignment.id },
              data: { locationId: locId },
            })
          } else if (fresh.changeType === 'MANAGER_CHANGE' && 'managerId' in nv) {
            if (
              'managerId' in pv &&
              !sameNullableString(prevString(pv, 'managerId'), effectiveAssignmentManagerId)
            ) {
              conflict('Reporting manager changed after this manager change was scheduled')
            }
            const managerId = typeof nv.managerId === 'string' ? nv.managerId : null
            if (managerId) {
              if (managerId === fresh.employeeId) conflict('Self-reporting cycle')
              const mgrOk = await tx.employeeCompanyAssignment.findFirst({
                where: { employeeId: managerId, companyId, isActive: true },
                select: { id: true },
              })
              if (!mgrOk) conflict('Scheduled manager is no longer active in company')
              const edges = await loadActiveCompanyManagerEdges(tx, companyId)
              if (wouldCreateAssignmentCycle(fresh.employeeId, managerId, edges)) {
                conflict('Reporting hierarchy cycle detected')
              }
            }
            await tx.employeeCompanyAssignment.update({
              where: { id: assignment.id },
              data: { managerId },
            })
            if (assignment.isPrimary) {
              await syncLegacyPrimaryFields(tx, fresh.employeeId)
            }
          } else if (fresh.changeType === 'JOINING_DATE_CHANGE' && 'companyJoinedAt' in nv) {
            if (
              'companyJoinedAt' in pv &&
              !sameNullableString(prevString(pv, 'companyJoinedAt'), toIsoDateOnly(assignment.joinedAt))
            ) {
              conflict('Company joining date changed after this change was scheduled')
            }
            const nextJoinedDate =
              typeof nv.companyJoinedAt === 'string'
                ? parseIsoDateStrict(nv.companyJoinedAt)
                : null
            if (typeof nv.companyJoinedAt === 'string' && !nextJoinedDate) {
              conflict('Scheduled company joining date is invalid')
            }
            const empJoin = await tx.employee.findUnique({
              where: { id: fresh.employeeId },
              select: { joinedAt: true, groupJoinedAt: true },
            })
            if (!empJoin) conflict('Employee no longer exists')
            const joinErr = validateJoiningDates({
              groupJoinedAt: toIsoDateOnly(empJoin.groupJoinedAt ?? empJoin.joinedAt),
              companyJoinedAt: nextJoinedDate ? toIsoDateOnly(nextJoinedDate) : null,
            })
            if (joinErr) conflict(joinErr)
            await tx.employeeCompanyAssignment.update({
              where: { id: assignment.id },
              data: { joinedAt: nextJoinedDate },
            })
          } else if (fresh.changeType === 'SHIFT_CHANGE' && 'shiftId' in nv) {
            const currentShift = await tx.employeeShiftAssignment.findFirst({
              where: { employeeId: fresh.employeeId, effectiveTo: null, shift: { companyId } },
              orderBy: { effectiveFrom: 'desc' },
              select: { shiftId: true },
            })
            if (
              'shiftId' in pv &&
              !sameNullableString(prevString(pv, 'shiftId'), currentShift?.shiftId)
            ) {
              conflict('Shift changed after this shift change was scheduled')
            }
            const nextShiftId = typeof nv.shiftId === 'string' ? nv.shiftId : null
            if (nextShiftId) {
              const shift = await tx.shift.findUnique({
                where: { id: nextShiftId },
                select: { companyId: true },
              })
              if (!shift || shift.companyId !== companyId) {
                conflict('Scheduled shift does not belong to this company')
              }
            }
            const dayBefore = new Date(fresh.effectiveDate.getTime() - 24 * 60 * 60 * 1000)
            await tx.employeeShiftAssignment.updateMany({
              where: { employeeId: fresh.employeeId, effectiveTo: null, shift: { companyId } },
              data: { effectiveTo: dayBefore },
            })
            if (nextShiftId) {
              await tx.employeeShiftAssignment.create({
                data: {
                  employeeId: fresh.employeeId,
                  shiftId: nextShiftId,
                  effectiveFrom: fresh.effectiveDate,
                  effectiveTo: null,
                },
              })
            }
          } else {
            throw new ApiError(400, `Unsupported scheduled changeType: ${fresh.changeType}`)
          }

          return 'APPLIED' as const
        }

        throw new ApiError(400, `Unsupported scheduled changeType: ${fresh.changeType}`)
      })

      if (outcome === 'APPLIED') {
        applied += 1
      }
    } catch (err) {
      if (err instanceof DueChangeConflictError) {
        conflicts.push({ id: rec.id, changeType: rec.changeType, reason: err.message })
      } else {
        skipped.push({
          id: rec.id,
          reason: err instanceof Error ? err.message : 'Failed to apply scheduled change',
        })
      }
    }
  }

  return { applied, conflicts, skipped }
}

export interface ValidateCompanyManagerInput {
  employeeId: string
  companyId: string
  managerId: string
  administeredIds?: string[] | null
  checkAdminScope?: boolean
  selfErrorMessage?: string
  notFoundErrorMessage?: string
  notInCompanyErrorMessage?: string
  cycleErrorMessage?: string
}

/**
 * Validates that a reporting manager is active in the target company, within the
 * caller's administrative scope when required, and does not introduce a cycle.
 */
export async function validateCompanyManagerAssignment(
  tx: TxClient,
  input: ValidateCompanyManagerInput
): Promise<void> {
  if (input.managerId === input.employeeId) {
    throw new ApiError(400, input.selfErrorMessage ?? 'An employee cannot report to themselves')
  }

  await lockCompanyHierarchy(tx, input.companyId)

  if (input.checkAdminScope) {
    const candidateManager = await tx.employee.findUnique({
      where: { id: input.managerId },
      select: {
        id: true,
        assignments: {
          where: { isActive: true },
          select: { companyId: true },
        },
      },
    })
    if (!candidateManager) {
      throw new ApiError(400, input.notFoundErrorMessage ?? 'Selected reporting manager not found')
    }
    if (input.administeredIds !== undefined && input.administeredIds !== null) {
      const managerInScope = candidateManager.assignments.some((a) =>
        input.administeredIds!.includes(a.companyId)
      )
      if (!managerInScope) {
        throw new ApiError(403, 'Forbidden: reporting manager is outside administrative scope')
      }
    }
    const managerInCompany = candidateManager.assignments.some(
      (a) => a.companyId === input.companyId
    )
    if (!managerInCompany) {
      throw new ApiError(
        400,
        input.notInCompanyErrorMessage ??
          'Selected reporting manager must be an active employee of this company'
      )
    }
  } else {
    const mgrAssignment = await tx.employeeCompanyAssignment.findFirst({
      where: {
        employeeId: input.managerId,
        companyId: input.companyId,
        isActive: true,
      },
      select: { id: true },
    })
    if (!mgrAssignment) {
      throw new ApiError(
        400,
        input.notInCompanyErrorMessage ??
          'Selected reporting manager must be an active employee of this company'
      )
    }
  }

  const companyEdges = await loadActiveCompanyManagerEdges(tx, input.companyId)
  if (wouldCreateAssignmentCycle(input.employeeId, input.managerId, companyEdges)) {
    throw new ApiError(
      400,
      input.cycleErrorMessage ?? 'Reporting hierarchy cycle detected: cannot assign this manager'
    )
  }
}

/**
 * Orchestrates legacy PATCH /api/employees?id= updates inside a serialized
 * transaction, preserving self-edit, partial-scope, role/scope sync, and
 * effective-dated primary assignment change invariants.
 */
export async function updateEmployeeLegacy(input: {
  auth: AuthContext
  id: string
  body: z.infer<typeof employeeUpdateSchema>
  administeredIds: string[] | null
}): Promise<void> {
  const { auth, id, body, administeredIds } = input

  await db.$transaction(async (tx) => {
    await lockEmployeeEmployment(tx, id)

    const employee = await tx.employee.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        managerId: true,
        designation: true,
        baseSalary: true,
        user: { select: { id: true, role: true, isActive: true, passwordHash: true, tokenVersion: true } },
        assignments: {
          where: { isActive: true },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            companyId: true,
            isPrimary: true,
            managerId: true,
            designation: true,
            designationId: true,
          },
        },
      },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    const currentAssignmentCompanyIds = employee.assignments.map((a) => a.companyId)

    if (administeredIds) {
      const hasCurrentAdministeredCompany = currentAssignmentCompanyIds.some((cid) => administeredIds.includes(cid))
      if (!hasCurrentAdministeredCompany) {
        throw new ApiError(403, 'Forbidden: employee out of administrative scope')
      }
    }

    const isSelf = auth.userId === employee.userId || (auth.employeeId && auth.employeeId === employee.id)
    if (isSelf && body.baseSalary !== undefined) {
      throw new ApiError(403, `Forbidden: ${auth.role} cannot self-modify sensitive field 'baseSalary'`)
    }
    if (isSelf && auth.role !== 'SUPER_ADMIN') {
      const forbiddenSelfFields = [
        'baseSalary',
        'designation',
        'status',
        'role',
        'companyIds',
        'administeredCompanyIds',
        'managerId',
        'isActive',
        'name',
        'phone',
      ] as const
      for (const field of forbiddenSelfFields) {
        if (body[field] !== undefined) {
          throw new ApiError(403, `Forbidden: ${auth.role} cannot self-modify sensitive field '${field}'`)
        }
      }
    }

    const globalFields = [
      'baseSalary',
      'designation',
      'status',
      'managerId',
      'name',
      'phone',
      'role',
      'isActive',
      'administeredCompanyIds',
    ] as const

    const hasGlobalMutation = globalFields.some((f) => body[f] !== undefined)
    const isPartialScopeAdmin =
      administeredIds !== null &&
      !currentAssignmentCompanyIds.every((cid) => administeredIds.includes(cid))

    if (hasGlobalMutation && isPartialScopeAdmin) {
      throw new ApiError(
        403,
        'Forbidden: cannot modify global employee fields for a shared employee without administrative scope over all assigned companies'
      )
    }

    if (auth.role === ROLES.HR && body.role !== undefined) {
      throw new ApiError(403, 'Forbidden: HR cannot modify user roles')
    }
    if (body.isActive !== undefined && auth.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(403, 'Forbidden: only Super Admin can activate or deactivate login accounts')
    }

    if (body.isActive === true && !isLoginProvisioned(employee.user.passwordHash)) {
      throw new ApiError(409, 'This account has no login password. Provision it via /api/users first.')
    }

    const currentRole = employee.user.role
    const newRole = body.role
    let syncAdminScopes: string[] | null = null

    if (newRole !== undefined && newRole !== currentRole) {
      if (newRole === ROLES.SUPER_ADMIN && currentRole !== ROLES.SUPER_ADMIN) {
        throw new ApiError(
          403,
          'Forbidden: ordinary employees cannot be converted into Super Admin owner accounts.'
        )
      }
      if (auth.role === 'SUPER_ADMIN') {
        // Allowed
      } else if (auth.role === 'COMPANY_ADMIN') {
        if (!['HR', 'EMPLOYEE'].includes(newRole)) {
          throw new ApiError(403, 'Forbidden: Company Admin may patch only HR or Employee roles')
        }
        if (currentRole === 'SUPER_ADMIN' || currentRole === 'COMPANY_ADMIN') {
          throw new ApiError(403, 'Forbidden: Cannot modify Admin accounts')
        }
      } else {
        throw new ApiError(403, 'Forbidden: HR cannot modify user roles')
      }

      if (newRole === 'COMPANY_ADMIN' || newRole === 'HR') {
        if (!Array.isArray(body.administeredCompanyIds) || body.administeredCompanyIds.length === 0) {
          throw new ApiError(400, 'administeredCompanyIds array is required when promoting to administrative role')
        }
        syncAdminScopes = Array.from(new Set(body.administeredCompanyIds))
        for (const cid of syncAdminScopes) {
          assertCompanyInScope(cid, administeredIds)
        }
      }
    } else if (body.administeredCompanyIds !== undefined) {
      const effectiveRole = newRole ?? currentRole
      if (effectiveRole === 'COMPANY_ADMIN' || effectiveRole === 'HR') {
        syncAdminScopes = Array.from(new Set(body.administeredCompanyIds))
        for (const cid of syncAdminScopes) {
          assertCompanyInScope(cid, administeredIds)
        }
      }
    }

    const isSuperAdminDeactivation =
      employee.user.role === ROLES.SUPER_ADMIN &&
      employee.user.isActive &&
      body.isActive === false
    const isSuperAdminDemotion =
      employee.user.role === ROLES.SUPER_ADMIN &&
      employee.user.isActive &&
      newRole !== undefined &&
      newRole !== ROLES.SUPER_ADMIN

    if (isSuperAdminDeactivation || isSuperAdminDemotion) {
      const activeSuperAdmins = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "User"
        WHERE role = 'SUPER_ADMIN' AND "isActive" = true
        FOR UPDATE
      `
      if (
        activeSuperAdmins.length <= 1 &&
        activeSuperAdmins.some((u) => u.id === employee.userId)
      ) {
        throw new ApiError(409, 'Cannot deactivate or demote the last active Super Admin')
      }
    }

    let toDeleteCompanyIds: string[] = []
    let toAddCompanyIds: string[] = []

    if (Array.isArray(body.companyIds)) {
      const requestedCompanyIds = Array.from(new Set(body.companyIds))
      const currentOutsideScopeCompanyIds = currentAssignmentCompanyIds.filter(
        (cid) => administeredIds !== null && !administeredIds.includes(cid)
      )

      for (const cid of requestedCompanyIds) {
        if (!currentOutsideScopeCompanyIds.includes(cid)) {
          assertCompanyInScope(cid, administeredIds)
        }
      }

      if (administeredIds === null) {
        toDeleteCompanyIds = currentAssignmentCompanyIds.filter((cid) => !requestedCompanyIds.includes(cid))
        toAddCompanyIds = requestedCompanyIds.filter((cid) => !currentAssignmentCompanyIds.includes(cid))
      } else {
        const requestedInScope = requestedCompanyIds.filter((cid) => administeredIds.includes(cid))
        toDeleteCompanyIds = currentAssignmentCompanyIds.filter(
          (cid) => administeredIds.includes(cid) && !requestedInScope.includes(cid)
        )
        toAddCompanyIds = requestedInScope.filter((cid) => !currentAssignmentCompanyIds.includes(cid))
      }
    }

    const initialPrimaryAssignment = employee.assignments.find((a) => a.isPrimary) ?? null

    if (Array.isArray(body.companyIds)) {
      if (toDeleteCompanyIds.length > 0) {
        const removingPrimary = employee.assignments.some(
          (a) => a.isPrimary && toDeleteCompanyIds.includes(a.companyId)
        )
        if (removingPrimary && auth.role !== ROLES.SUPER_ADMIN) {
          throw new ApiError(
            403,
            'Forbidden: removing a primary company assignment requires Super Admin approval'
          )
        }
        await tx.employeeCompanyAssignment.updateMany({
          where: { employeeId: id, companyId: { in: toDeleteCompanyIds }, isActive: true },
          data: { isActive: false, isPrimary: false, endedAt: new Date() },
        })
      }
      if (toAddCompanyIds.length > 0) {
        for (const cid of toAddCompanyIds) {
          await tx.employeeCompanyAssignment.upsert({
            where: { employeeId_companyId: { employeeId: id, companyId: cid } },
            create: { employeeId: id, companyId: cid, isPrimary: false, isActive: true },
            update: { isActive: true, endedAt: null },
          })
        }
      }

      const remaining = await tx.employeeCompanyAssignment.findMany({
        where: { employeeId: id, isActive: true },
        orderBy: { createdAt: 'asc' },
        select: { id: true, isPrimary: true },
      })
      if (remaining.length > 0 && !remaining.some((a) => a.isPrimary)) {
        await tx.employeeCompanyAssignment.update({
          where: { id: remaining[0].id },
          data: { isPrimary: true },
        })
      }
    }

    const primaryAssignment = await tx.employeeCompanyAssignment.findFirst({
      where: { employeeId: id, isPrimary: true, isActive: true },
      select: {
        id: true,
        companyId: true,
        managerId: true,
        designation: true,
        designationId: true,
      },
    })

    const primaryChanged =
      (initialPrimaryAssignment?.id ?? null) !== (primaryAssignment?.id ?? null)

    if (primaryChanged) {
      if (body.managerId === undefined) {
        if (primaryAssignment) {
          await syncLegacyPrimaryManager(tx, id)
        } else {
          await tx.employee.update({ where: { id }, data: { managerId: null } })
        }
      }
      if (body.designation === undefined && primaryAssignment) {
        await syncLegacyPrimaryDesignation(tx, id)
      }
    }

    const legacyState = await tx.employee.findUnique({
      where: { id },
      select: { managerId: true, designation: true },
    })
    const currentManagerId = primaryAssignment
      ? (primaryAssignment.managerId ?? legacyState?.managerId ?? null)
      : null
    const currentDesignation = primaryAssignment
      ? (primaryAssignment.designation ?? legacyState?.designation ?? null)
      : (legacyState?.designation ?? null)

    let normalizedManagerId: string | null | undefined = undefined
    if (body.managerId !== undefined) {
      const trimmedManagerId = body.managerId?.trim() ?? ''
      normalizedManagerId = trimmedManagerId ? trimmedManagerId : null
    }
    const requestedDesignation =
      body.designation !== undefined ? body.designation.trim() : undefined

    const managerChanged =
      normalizedManagerId !== undefined && normalizedManagerId !== currentManagerId
    const designationChanged =
      requestedDesignation !== undefined && requestedDesignation !== currentDesignation

    if ((managerChanged || designationChanged) && !primaryAssignment) {
      throw new ApiError(400, 'Employee has no active primary company assignment')
    }

    if (managerChanged && normalizedManagerId !== null) {
      if (!primaryAssignment) {
        throw new ApiError(400, 'Employee has no active primary company assignment')
      }
      await validateCompanyManagerAssignment(tx, {
        employeeId: id,
        companyId: primaryAssignment.companyId,
        managerId: normalizedManagerId!,
        administeredIds,
        checkAdminScope: true,
        selfErrorMessage: 'Employee cannot report to themselves',
        notInCompanyErrorMessage:
          'Selected reporting manager must be an active employee of the primary company',
        cycleErrorMessage: 'Reporting cycle detected: selected manager reports to this employee',
      })
    }

    let effectiveDateObj: Date | null = null
    let changeReason = ''
    let isFutureChange = false

    if (managerChanged || designationChanged) {
      const rawEffectiveDate = body.effectiveDate?.trim() ?? ''
      effectiveDateObj = parseIsoDateStrict(rawEffectiveDate)
      if (!effectiveDateObj) {
        throw new ApiError(
          400,
          'Valid effective date (YYYY-MM-DD) is required for manager or designation changes'
        )
      }
      changeReason = body.reason?.trim() ?? ''
      if (changeReason.length < EMPLOYMENT_REASON_MIN) {
        throw new ApiError(
          400,
          `A change reason of at least ${EMPLOYMENT_REASON_MIN} characters is required for manager or designation changes`
        )
      }
      isFutureChange = isFutureEffectiveDate(rawEffectiveDate, todayISO())
    }

    const employmentChanges: Array<{
      changeType: string
      previousValue: Prisma.InputJsonValue
      newValue: Prisma.InputJsonValue
    }> = []

    if (managerChanged) {
      employmentChanges.push({
        changeType: 'MANAGER_CHANGE',
        previousValue: { managerId: currentManagerId },
        newValue: { managerId: normalizedManagerId ?? null },
      })
    }
    if (designationChanged) {
      employmentChanges.push({
        changeType: 'DESIGNATION_CHANGE',
        previousValue: {
          designationId: primaryAssignment!.designationId,
          designation: currentDesignation,
        },
        newValue: {
          designationId: null,
          designation: requestedDesignation ?? null,
        },
      })
    }

    if (employmentChanges.length > 0 && primaryAssignment && effectiveDateObj) {
      if (!isFutureChange) {
        await tx.employeeCompanyAssignment.update({
          where: { id: primaryAssignment.id },
          data: {
            ...(managerChanged ? { managerId: normalizedManagerId ?? null } : {}),
            ...(designationChanged
              ? { designation: requestedDesignation ?? null, designationId: null }
              : {}),
          },
        })
        if (managerChanged) {
          await syncLegacyPrimaryManager(tx, id)
        }
        if (designationChanged) {
          await syncLegacyPrimaryDesignation(tx, id)
        }
      }

      for (const change of employmentChanges) {
        await tx.employmentChangeRecord.create({
          data: {
            employeeId: employee.id,
            companyId: primaryAssignment.companyId,
            assignmentId: primaryAssignment.id,
            changeType: change.changeType,
            previousValue: change.previousValue,
            newValue: change.newValue,
            effectiveDate: effectiveDateObj,
            appliedAt: isFutureChange ? null : new Date(),
            reason: changeReason,
            actorUserId: auth.userId,
          },
        })
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYMENT_ASSIGNMENT_UPDATE,
        'EmployeeCompanyAssignment',
        primaryAssignment.id,
        {
          employeeId: employee.id,
          companyId: primaryAssignment.companyId,
          effectiveDate: body.effectiveDate,
          scheduled: isFutureChange,
          changeTypes: employmentChanges.map((c) => c.changeType),
          via: 'legacy-employee-patch',
        }
      )
    }

    const employeeUpdateData: Prisma.EmployeeUncheckedUpdateInput = {}
    if (body.status !== undefined) employeeUpdateData.status = body.status
    if (body.baseSalary != null && auth.role !== ROLES.HR) {
      employeeUpdateData.baseSalary = new Prisma.Decimal(String(body.baseSalary))
    }
    if (Object.keys(employeeUpdateData).length > 0) {
      await tx.employee.update({ where: { id }, data: employeeUpdateData })
    }

    const userUpdate: Record<string, unknown> = {}
    if (body.role !== undefined) userUpdate.role = body.role
    if (body.isActive !== undefined) {
      userUpdate.isActive = Boolean(body.isActive)
      if (body.isActive === false && employee.user.isActive) {
        userUpdate.tokenVersion = { increment: 1 }
      }
    }
    if (Object.keys(userUpdate).length > 0) {
      await tx.user.update({ where: { id: employee.userId }, data: userUpdate })
    }

    if (newRole !== undefined && newRole !== currentRole) {
      if (newRole === 'COMPANY_ADMIN' || newRole === 'HR') {
        await tx.userCompanyScope.deleteMany({ where: { userId: employee.userId } })
        if (syncAdminScopes && syncAdminScopes.length > 0) {
          await tx.userCompanyScope.createMany({
            data: syncAdminScopes.map((cid: string) => ({ userId: employee.userId, companyId: cid })),
          })
        }
      } else if (currentRole === 'COMPANY_ADMIN' || currentRole === 'HR') {
        await tx.userCompanyScope.deleteMany({ where: { userId: employee.userId } })
      }
    } else if (syncAdminScopes !== null) {
      await tx.userCompanyScope.deleteMany({ where: { userId: employee.userId } })
      if (syncAdminScopes.length > 0) {
        await tx.userCompanyScope.createMany({
          data: syncAdminScopes.map((cid: string) => ({ userId: employee.userId, companyId: cid })),
        })
      }
    }

    if (body.baseSalary != null && auth.role !== ROLES.HR) {
      const prevBase = new Prisma.Decimal(employee.baseSalary.toString())
      const nextBase = new Prisma.Decimal(String(body.baseSalary))
      if (!prevBase.equals(nextBase)) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.EMPLOYEE_SALARY_UPDATE, 'Employee', id, {
          employeeId: id,
          previousBase: serializeMoney(prevBase),
          newBase: serializeMoney(nextBase),
        })
      }
    }
    if (body.role !== undefined) {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.USER_ROLE_CHANGE, 'User', employee.userId, {
        employeeId: id,
        newRole: body.role,
        administeredCompanyIds: syncAdminScopes ?? undefined,
      })
    }
    if (body.isActive === false && employee.user.isActive) {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.USER_DEACTIVATE, 'User', employee.userId, {
        employeeId: id,
      })
    } else if (body.isActive === true && !employee.user.isActive) {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.USER_ACTIVATE, 'User', employee.userId, {
        employeeId: id,
      })
    }
  })
}

/**
 * Orchestrates PATCH /api/employees/[id]/employment updates inside a serialized
 * transaction, validating masters/managers, recording effective-dated history,
 * and applying live changes only when effectiveDate <= today.
 */
export async function updateEmploymentAssignment(input: {
  auth: AuthContext
  employeeId: string
  body: z.infer<typeof employmentAssignmentUpdateSchema>
  administeredIds: string[] | null
}) {
  const { auth, employeeId: id, body, administeredIds } = input

  const today = todayISO()
  const isFuture = isFutureEffectiveDate(body.effectiveDate, today)
  const effectiveDateObj = parseIsoDateStrict(body.effectiveDate)
  if (!effectiveDateObj) throw new ApiError(400, 'Invalid effective date')

  return db.$transaction(async (tx) => {
    await lockEmployeeEmployment(tx, id)
    await lockCompanyHierarchy(tx, body.companyId)

    const employee = await tx.employee.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        designation: true,
        joinedAt: true,
        groupJoinedAt: true,
        managerId: true,
        assignments: {
          select: {
            id: true,
            companyId: true,
            isPrimary: true,
            isActive: true,
            departmentId: true,
            designationId: true,
            designation: true,
            managerId: true,
            joinedAt: true,
            employmentType: true,
            locationId: true,
            workMode: true,
          },
        },
      },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    if (auth.userId === employee.userId || auth.employeeId === employee.id) {
      throw new ApiError(403, 'Forbidden: cannot modify your own employment record')
    }

    const assignment = employee.assignments.find((a) => a.companyId === body.companyId)
    if (!assignment) {
      throw new ApiError(404, 'Employee is not assigned to the specified company')
    }
    if (!assignment.isActive) {
      throw new ApiError(400, 'Cannot edit an inactive company assignment')
    }

    const nextGroupJoined = body.groupJoinedAt ?? toIsoDateOnly(employee.groupJoinedAt ?? employee.joinedAt)
    const nextCompanyJoined = body.companyJoinedAt !== undefined ? body.companyJoinedAt : toIsoDateOnly(assignment.joinedAt)
    const joinErr = validateJoiningDates({
      groupJoinedAt: nextGroupJoined,
      companyJoinedAt: nextCompanyJoined,
    })
    if (joinErr) throw new ApiError(400, joinErr)

    let nextDeptLabel: string | null | undefined = undefined
    if (body.departmentId !== undefined && body.departmentId !== null && body.departmentId !== assignment.departmentId) {
      const dept = await tx.department.findUnique({
        where: { id: body.departmentId },
        select: { id: true, companyId: true, isActive: true, name: true },
      })
      if (!dept || dept.companyId !== body.companyId) {
        throw new ApiError(400, 'Selected department does not belong to this company')
      }
      if (!dept.isActive) {
        throw new ApiError(400, 'Cannot assign an inactive department')
      }
      nextDeptLabel = dept.name
    }

    let nextDesigName: string | null | undefined = undefined
    if (body.designationId !== undefined && body.designationId !== null && body.designationId !== assignment.designationId) {
      const desig = await tx.designation.findUnique({
        where: { id: body.designationId },
        select: { id: true, companyId: true, isActive: true, name: true },
      })
      if (!desig || desig.companyId !== body.companyId) {
        throw new ApiError(400, 'Selected designation does not belong to this company')
      }
      if (!desig.isActive) {
        throw new ApiError(400, 'Cannot assign an inactive designation')
      }
      nextDesigName = desig.name
    }

    let nextLocationLabel: string | null | undefined = undefined
    if (body.locationId !== undefined && body.locationId !== null && body.locationId !== assignment.locationId) {
      const loc = await tx.officeLocation.findUnique({
        where: { id: body.locationId },
        select: { id: true, companyId: true, isActive: true, name: true, city: true },
      })
      if (!loc || loc.companyId !== body.companyId) {
        throw new ApiError(400, 'Selected office location does not belong to this company')
      }
      if (!loc.isActive) {
        throw new ApiError(400, 'Cannot assign an inactive office location')
      }
      nextLocationLabel = `${loc.name} (${loc.city})`
    }

    if (body.managerId !== undefined && body.managerId !== null) {
      await validateCompanyManagerAssignment(tx, {
        employeeId: employee.id,
        companyId: body.companyId,
        managerId: body.managerId,
        checkAdminScope: false,
      })
    }

    let nextShiftName: string | null = null
    let currentShiftId: string | null = null
    if (body.shiftId !== undefined) {
      const currentShift = await tx.employeeShiftAssignment.findFirst({
        where: { employeeId: employee.id, effectiveTo: null, shift: { companyId: body.companyId } },
        orderBy: { effectiveFrom: 'desc' },
        select: { id: true, shiftId: true, shift: { select: { name: true } } },
      })
      currentShiftId = currentShift?.shiftId ?? null
      if (body.shiftId !== null) {
        const shift = await tx.shift.findUnique({
          where: { id: body.shiftId },
          select: { id: true, companyId: true, name: true },
        })
        if (!shift || shift.companyId !== body.companyId) {
          throw new ApiError(400, 'Selected shift does not belong to this company')
        }
        nextShiftName = shift.name
      }
    }

    const changes: Array<{
      changeType: string
      previousValue: Record<string, unknown>
      newValue: Record<string, unknown>
    }> = []

    const effectiveAssignmentManagerId =
      assignment.managerId ?? (assignment.isPrimary ? employee.managerId : null)
    const effectiveAssignmentDesignation =
      assignment.designation ?? (assignment.isPrimary ? employee.designation : null)

    if (body.departmentId !== undefined && body.departmentId !== assignment.departmentId) {
      changes.push({
        changeType: 'DEPARTMENT_CHANGE',
        previousValue: { departmentId: assignment.departmentId },
        newValue: { departmentId: body.departmentId, name: nextDeptLabel ?? null },
      })
    }

    const resolvedDesigText =
      nextDesigName ??
      (body.designationText !== undefined ? body.designationText : undefined)

    if (
      (body.designationId !== undefined && body.designationId !== assignment.designationId) ||
      (resolvedDesigText !== undefined && resolvedDesigText !== effectiveAssignmentDesignation)
    ) {
      changes.push({
        changeType: body.isPromotion ? 'PROMOTION' : 'DESIGNATION_CHANGE',
        previousValue: {
          designationId: assignment.designationId,
          designation: effectiveAssignmentDesignation,
        },
        newValue: {
          designationId: body.designationId !== undefined ? body.designationId : assignment.designationId,
          designation: resolvedDesigText ?? effectiveAssignmentDesignation,
        },
      })
    }

    if (body.managerId !== undefined && body.managerId !== effectiveAssignmentManagerId) {
      changes.push({
        changeType: 'MANAGER_CHANGE',
        previousValue: { managerId: effectiveAssignmentManagerId },
        newValue: { managerId: body.managerId },
      })
    }

    if (body.locationId !== undefined && body.locationId !== assignment.locationId) {
      changes.push({
        changeType: 'LOCATION_CHANGE',
        previousValue: { locationId: assignment.locationId },
        newValue: { locationId: body.locationId, label: nextLocationLabel ?? null },
      })
    }

    if (body.workMode !== undefined && body.workMode !== assignment.workMode) {
      changes.push({
        changeType: 'WORK_MODE_CHANGE',
        previousValue: { workMode: assignment.workMode },
        newValue: { workMode: body.workMode },
      })
    }

    if (body.employmentType !== undefined && body.employmentType !== assignment.employmentType) {
      changes.push({
        changeType: 'EMPLOYMENT_TYPE_CHANGE',
        previousValue: { employmentType: assignment.employmentType },
        newValue: { employmentType: body.employmentType },
      })
    }

    if (body.companyJoinedAt !== undefined && body.companyJoinedAt !== toIsoDateOnly(assignment.joinedAt)) {
      changes.push({
        changeType: 'JOINING_DATE_CHANGE',
        previousValue: { companyJoinedAt: toIsoDateOnly(assignment.joinedAt) },
        newValue: { companyJoinedAt: body.companyJoinedAt },
      })
    }

    if (body.shiftId !== undefined && body.shiftId !== currentShiftId) {
      changes.push({
        changeType: 'SHIFT_CHANGE',
        previousValue: { shiftId: currentShiftId },
        newValue: { shiftId: body.shiftId, shiftName: nextShiftName },
      })
    }

    if (body.groupJoinedAt !== undefined) {
      const currentGroupJoined = toIsoDateOnly(employee.groupJoinedAt ?? employee.joinedAt)
      if (body.groupJoinedAt !== currentGroupJoined) {
        const coversAll =
          auth.role === ROLES.SUPER_ADMIN ||
          canAdminFullyScopeEmployee(
            administeredIds,
            employee.assignments.filter((a) => a.isActive).map((a) => a.companyId)
          )
        if (!coversAll) {
          throw new ApiError(403, 'Forbidden: cannot modify group joining date of a shared employee with partial scope')
        }
        changes.push({
          changeType: 'JOINING_DATE_CHANGE',
          previousValue: { groupJoinedAt: currentGroupJoined },
          newValue: { groupJoinedAt: body.groupJoinedAt },
        })
      }
    }

    if (changes.length === 0) {
      throw new ApiError(400, 'No employment changes detected')
    }

    const appliedAt = isFuture ? null : new Date()

    for (const ch of changes) {
      const isGroupJoin = ch.changeType === 'JOINING_DATE_CHANGE' && 'groupJoinedAt' in ch.newValue
      await tx.employmentChangeRecord.create({
        data: {
          employeeId: employee.id,
          companyId: isGroupJoin ? null : body.companyId,
          assignmentId: isGroupJoin ? null : assignment.id,
          changeType: ch.changeType,
          previousValue: ch.previousValue as object,
          newValue: ch.newValue as object,
          effectiveDate: effectiveDateObj,
          appliedAt,
          reason: body.reason,
          actorUserId: auth.userId,
        },
      })
    }

    let updatedAssignment = assignment
    if (!isFuture) {
      const nextDesig =
        body.designationId === null && body.designationText === undefined
          ? effectiveAssignmentDesignation
          : resolvedDesigText ?? effectiveAssignmentDesignation

      updatedAssignment = await tx.employeeCompanyAssignment.update({
        where: { id: assignment.id },
        data: {
          departmentId: body.departmentId !== undefined ? body.departmentId : undefined,
          designationId: body.designationId !== undefined ? body.designationId : undefined,
          designation: nextDesig ?? undefined,
          managerId: body.managerId !== undefined ? body.managerId : undefined,
          joinedAt:
            body.companyJoinedAt !== undefined
              ? body.companyJoinedAt
                ? parseIsoDateStrict(body.companyJoinedAt)
                : null
              : undefined,
          employmentType: body.employmentType !== undefined ? body.employmentType : undefined,
          locationId: body.locationId !== undefined ? body.locationId : undefined,
          workMode: body.workMode !== undefined ? body.workMode : undefined,
        },
        select: {
          id: true,
          companyId: true,
          isPrimary: true,
          isActive: true,
          departmentId: true,
          designationId: true,
          designation: true,
          managerId: true,
          joinedAt: true,
          employmentType: true,
          locationId: true,
          workMode: true,
        },
      })

      if (assignment.isPrimary) {
        await syncLegacyPrimaryFields(tx, employee.id)
      }
      if (body.groupJoinedAt !== undefined) {
        await tx.employee.update({
          where: { id: employee.id },
          data: { groupJoinedAt: body.groupJoinedAt ? parseIsoDateStrict(body.groupJoinedAt) : null },
        })
      }

      if (body.shiftId !== undefined && body.shiftId !== currentShiftId) {
        const dayBefore = new Date(effectiveDateObj.getTime() - 24 * 60 * 60 * 1000)
        await tx.employeeShiftAssignment.updateMany({
          where: {
            employeeId: employee.id,
            effectiveTo: null,
            shift: { companyId: body.companyId },
          },
          data: { effectiveTo: dayBefore },
        })
        if (body.shiftId) {
          await tx.employeeShiftAssignment.create({
            data: {
              employeeId: employee.id,
              shiftId: body.shiftId,
              effectiveFrom: effectiveDateObj,
              effectiveTo: null,
            },
          })
        }
      }
    }

    await logAudit(
      tx,
      auth.userId,
      AUDIT_ACTIONS.EMPLOYMENT_ASSIGNMENT_UPDATE,
      'EmployeeCompanyAssignment',
      assignment.id,
      {
        employeeId: employee.id,
        companyId: body.companyId,
        effectiveDate: body.effectiveDate,
        scheduled: isFuture,
        changeTypes: changes.map((c) => c.changeType),
      }
    )

    return {
      scheduled: isFuture,
      changeCount: changes.length,
      assignment: updatedAssignment,
    }
  })
}
