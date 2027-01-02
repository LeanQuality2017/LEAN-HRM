import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { EXIT_STATUS, ROLES, todayISO } from '@/lib/constants'
import { parseIsoDateStrict, toIsoDateOnly } from '@/lib/employees/employment-policy'
import { syncLegacyPrimaryFields } from '@/lib/employees/employment-service'
import { extractCompanyIds } from '@/lib/employees/lifecycle-policy'

type TxClient = Prisma.TransactionClient

/**
 * Returns the chronologically latest non-null exit date across employment periods.
 * Deterministic and independent of exit or settlement submission order.
 */
export function resolveLatestExitDate(
  dates: ReadonlyArray<Date | null | undefined>
): Date | null {
  let latest: Date | null = null
  for (const candidate of dates) {
    if (!candidate) continue
    if (!latest || candidate.getTime() > latest.getTime()) {
      latest = candidate
    }
  }
  return latest
}

/**
 * Transaction-scoped advisory lock per employee to serialize lifecycle
 * approvals, withdrawals, exit completions, and rejoining transitions.
 */
export async function lockEmployeeLifecycle(
  tx: TxClient,
  employeeId: string
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'emp_e07:' + employeeId}))`
}

/**
 * Creates scoped in-app notifications for lifecycle events (deduped user IDs).
 */
export async function notifyLifecycleUsers(
  tx: TxClient,
  userIds: ReadonlyArray<string>,
  title: string,
  message: string,
  link: string
): Promise<void> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)))
  if (uniqueIds.length === 0) return
  await tx.notification.createMany({
    data: uniqueIds.map((userId) => ({
      userId,
      title,
      message,
      link,
    })),
  })
}

const RECIPIENT_LOCK_TIMEOUT = '5000ms'

/**
 * Ensures lock waits for recipient row locks are bounded within the current
 * transaction without loosening any stricter caller-configured timeout.
 */
async function ensureBoundedLockTimeout(tx: TxClient): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ lockTimeout: string }>>`
    SELECT current_setting('lock_timeout') AS "lockTimeout"
  `
  if (rows[0]?.lockTimeout === '0') {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${RECIPIENT_LOCK_TIMEOUT}, true)`
  }
}

export async function findActiveSuperAdminUserIds(tx: TxClient): Promise<string[]> {
  await ensureBoundedLockTimeout(tx)
  // FOR KEY SHARE (without SKIP LOCKED) in deterministic id order:
  // - Waits for concurrent DELETE/FOR UPDATE transactions.
  // - Excludes committed deletions cleanly (no stale P2003 FK insert).
  // - Preserves temporarily locked active recipients and rolled-back deletions.
  // - Does not block ordinary non-key UPDATEs (FOR NO KEY UPDATE).
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "User"
    WHERE "role" = ${ROLES.SUPER_ADMIN}
      AND "isActive" = true
    ORDER BY "id" ASC
    FOR KEY SHARE
  `
  return rows.map((r) => r.id)
}

export async function findScopedHrUserIds(
  tx: TxClient,
  companyIds: ReadonlyArray<string>
): Promise<string[]> {
  if (companyIds.length === 0) return []
  await ensureBoundedLockTimeout(tx)
  const targetRoles = [ROLES.HR, ROLES.COMPANY_ADMIN]
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT u."id"
    FROM "User" u
    WHERE u."role" = ANY(${targetRoles}::text[])
      AND u."isActive" = true
      AND EXISTS (
        SELECT 1
        FROM "UserCompanyScope" s
        WHERE s."userId" = u."id"
          AND s."companyId" = ANY(${[...companyIds]}::text[])
      )
    ORDER BY u."id" ASC
    FOR KEY SHARE OF u
  `
  return rows.map((r) => r.id)
}

/**
 * Ends ONLY the approved company assignments for an exit record.
 * - Preserves all remaining active company assignments on shared employees.
 * - Re-promotes another active assignment to primary if the primary ended.
 * - NEVER disables User.isActive login automatically (owner decision: manual SA action only).
 * - Keeps historical records intact.
 */
export async function applyExitAssignmentEndings(
  tx: TxClient,
  input: {
    exitRecordId: string
    endedAt: Date
  }
): Promise<{ endedCount: number; remainingActiveCount: number }> {
  const exit = await tx.employeeExitRecord.findUnique({
    where: { id: input.exitRecordId },
    select: {
      id: true,
      employeeId: true,
      companyIds: true,
      appliedAt: true,
      status: true,
    },
  })

  if (!exit || exit.status === EXIT_STATUS.CANCELLED) {
    return { endedCount: 0, remainingActiveCount: 0 }
  }

  const targetCompanyIds = extractCompanyIds(exit.companyIds)
  if (targetCompanyIds.length === 0) {
    return { endedCount: 0, remainingActiveCount: 0 }
  }

  // Match payroll's per-employee lock order before a multi-company update.
  if (targetCompanyIds.length > 1) {
    await tx.$queryRaw`
      SELECT "id" FROM "EmployeeCompanyAssignment"
      WHERE "employeeId" = ${exit.employeeId} AND "companyId" = ANY(${targetCompanyIds}::text[])
        AND "isActive" = true
      ORDER BY "companyId", "id" FOR UPDATE
    `
  }
  const ended = await tx.employeeCompanyAssignment.updateMany({
    where: {
      employeeId: exit.employeeId,
      companyId: { in: targetCompanyIds },
      isActive: true,
    },
    data: {
      isActive: false,
      isPrimary: false,
      endedAt: input.endedAt,
    },
  })

  const remaining = await tx.employeeCompanyAssignment.findMany({
    where: { employeeId: exit.employeeId, isActive: true },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    select: { id: true, isPrimary: true },
  })

  if (remaining.length > 0) {
    if (!remaining.some((a) => a.isPrimary)) {
      await tx.employeeCompanyAssignment.update({
        where: { id: remaining[0].id },
        data: { isPrimary: true },
      })
    }
    await syncLegacyPrimaryFields(tx, exit.employeeId)
  } else {
    // All assignments ended: derive global exitDate as the latest endedAt across all
    // completed employment periods so earlier exits completed later never move it backwards.
    // NEVER touch User.isActive login (owner decision: manual SA action only).
    const allAssignments = await tx.employeeCompanyAssignment.findMany({
      where: { employeeId: exit.employeeId },
      select: { endedAt: true },
    })
    const globalExitDate =
      resolveLatestExitDate([...allAssignments.map((a) => a.endedAt), input.endedAt]) ??
      input.endedAt
    await tx.employee.update({
      where: { id: exit.employeeId },
      data: {
        status: 'INACTIVE',
        exitDate: globalExitDate,
        managerId: null,
      },
    })
  }

  if (!exit.appliedAt) {
    await tx.employeeExitRecord.update({
      where: { id: exit.id },
      data: { appliedAt: new Date() },
    })
  }

  return { endedCount: ended.count, remainingActiveCount: remaining.length }
}

/**
 * Idempotent runner for due future-dated exits (NOT wired to any live scheduler).
 * Ends approved company assignments only when effectiveDate <= todayIso.
 */
export async function applyDueExitChanges(todayIso: string = todayISO()): Promise<{
  processedCount: number
}> {
  const todayObj = parseIsoDateStrict(todayIso)
  if (!todayObj) return { processedCount: 0 }

  const candidates = await db.employeeExitRecord.findMany({
    where: {
      appliedAt: null,
      status: { in: [EXIT_STATUS.SCHEDULED, EXIT_STATUS.IN_CLEARANCE] },
      effectiveDate: { lte: todayObj },
    },
    select: { id: true, employeeId: true, effectiveDate: true, actualLastWorkingDate: true },
    orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
  })

  let processedCount = 0
  for (const row of candidates) {
    await db.$transaction(async (tx) => {
      await lockEmployeeLifecycle(tx, row.employeeId)
      const fresh = await tx.employeeExitRecord.findUnique({
        where: { id: row.id },
        select: { id: true, appliedAt: true, status: true, effectiveDate: true, actualLastWorkingDate: true },
      })
      if (
        !fresh ||
        fresh.appliedAt !== null ||
        (fresh.status !== EXIT_STATUS.SCHEDULED && fresh.status !== EXIT_STATUS.IN_CLEARANCE)
      ) {
        return
      }
      const effIso = toIsoDateOnly(fresh.effectiveDate) ?? todayIso
      if (effIso > todayIso.slice(0, 10)) return

      const endedAt = fresh.actualLastWorkingDate ?? fresh.effectiveDate
      await applyExitAssignmentEndings(tx, { exitRecordId: fresh.id, endedAt })
      if (fresh.status === EXIT_STATUS.SCHEDULED) {
        await tx.employeeExitRecord.update({
          where: { id: fresh.id },
          data: { status: EXIT_STATUS.IN_CLEARANCE },
        })
      }
      processedCount += 1
    })
  }

  return { processedCount }
}
