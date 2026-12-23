import { Prisma } from '@prisma/client'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, EMPLOYMENT_TYPES, HR_ROLES, PROBATION_STATUS, ROLES, WORK_MODES, type ProbationStatus } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import {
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
