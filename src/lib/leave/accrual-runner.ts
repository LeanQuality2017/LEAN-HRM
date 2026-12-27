import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { LEAVE_ACCRUAL_ENTRY_TYPE } from '@/lib/constants'
import {
  formatAccrualPeriod,
  getConfiguredLedgerStartPeriod,
  isPeriodBeforeStart,
  toDecimal,
  type AccrualPeriod,
} from './accrual'
import { LeaveBalanceError } from './errors'

export interface RunMonthlyAccrualParams {
  companyId: string
  year: number
  month: number
  tx?: Prisma.TransactionClient
  dryRun?: boolean
  runId?: string
  actorUserId?: string | null
  startPeriod?: AccrualPeriod | null
}

export interface MonthlyAccrualResult {
  companyId: string
  year: number
  month: number
  totalEmployees: number
  processedRecords: number
  creditedRecords: number
  skippedRecords: number
}

export class LeaveAccrualRunError extends Error {
  readonly cause: unknown
  readonly partialResult: MonthlyAccrualResult
  readonly writtenRecords: number

  constructor(cause: unknown, partialResult: MonthlyAccrualResult, writtenRecords: number) {
    super(cause instanceof Error ? cause.message : 'Leave accrual run failed')
    this.name = 'LeaveAccrualRunError'
    this.cause = cause
    this.partialResult = partialResult
    this.writtenRecords = writtenRecords
  }
}

interface AccrualLeaveTypeInput {
  id: string
  accrualRule: {
    frequency: string
    amount: Prisma.Decimal | string | number
    proRateOnJoin?: boolean
  } | null
}

type DbClientOrTx = Prisma.TransactionClient | typeof db

function hasLedgerModel(client: unknown): boolean {
  if (!client || typeof client !== 'object') return false
  const candidate = (client as { leaveAccrualLedger?: { create?: unknown; findFirst?: unknown } }).leaveAccrualLedger
  return Boolean(candidate && typeof candidate.create === 'function' && typeof candidate.findFirst === 'function')
}

function assertLedgerModel(client: unknown, context: string): void {
  if (!hasLedgerModel(client)) {
    throw new LeaveBalanceError(`LeaveAccrualLedger model is required for ${context}`)
  }
}

function getRetryablePrismaCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object' || !('code' in err)) return undefined
  const code = (err as { code: unknown }).code
  return code === 'P2002' || code === 'P2034' ? code : undefined
}

function computeRuleCreditAmount(
  rule: NonNullable<AccrualLeaveTypeInput['accrualRule']>,
  month: number
): Prisma.Decimal {
  const freq = (rule.frequency || '').toUpperCase()
  if (freq === 'MONTHLY') {
    return toDecimal(rule.amount)
  }
  if (freq === 'QUARTERLY') {
    // Quarter credits land on Jul (7), Oct (10), Jan (1)
    return [7, 10, 1].includes(month) ? toDecimal(rule.amount) : new Prisma.Decimal('0.00')
  }
  if (freq === 'UPFRONT' || freq === 'YEARLY') {
    // Upfront credit lands on April (month 4)
    return month === 4 ? toDecimal(rule.amount) : new Prisma.Decimal('0.00')
  }
  return new Prisma.Decimal('0.00')
}

async function processAccrualPair(
  client: DbClientOrTx,
  companyId: string,
  employeeId: string,
  leaveType: AccrualLeaveTypeInput,
  year: number,
  month: number,
  runId?: string,
  actorUserId?: string | null
): Promise<{ outcome: 'credited' | 'skipped'; wrote: boolean }> {
  if (!leaveType.accrualRule) {
    return { outcome: 'skipped', wrote: false }
  }

  assertLedgerModel(client, 'leave accrual')

  const rule = leaveType.accrualRule
  const creditAmount = computeRuleCreditAmount(rule, month)
  if (!creditAmount.greaterThan(0)) {
    return { outcome: 'skipped', wrote: false }
  }

  if (!runId) {
    throw new LeaveBalanceError('runId is required for ledger accrual entries')
  }

  // Lock existing LeaveBalance row inside the transaction when running against real Postgres
  // so concurrent runs serialize rather than losing updates across periods.
  if (typeof (client as { $queryRaw?: unknown }).$queryRaw === 'function') {
    await (client as Prisma.TransactionClient).$queryRaw`
      SELECT id FROM "LeaveBalance"
      WHERE "employeeId" = ${employeeId} AND "leaveTypeId" = ${leaveType.id} AND "year" = ${year}
      FOR UPDATE
    `
  }

  const existingLedger = await client.leaveAccrualLedger.findFirst({
    where: {
      employeeId,
      leaveTypeId: leaveType.id,
      year,
      month,
      entryType: LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL,
    },
    select: { id: true },
  })

  if (existingLedger) {
    return { outcome: 'skipped', wrote: false }
  }

  const existingBalance = await client.leaveBalance.findUnique({
    where: {
      employeeId_leaveTypeId_year: {
        employeeId,
        leaveTypeId: leaveType.id,
        year,
      },
    },
  })

  await client.leaveAccrualLedger.create({
    data: {
      companyId,
      employeeId,
      leaveTypeId: leaveType.id,
      year,
      month,
      entryType: LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL,
      deltaDays: creditAmount,
      ruleSnapshot: JSON.stringify({
        frequency: rule.frequency,
        amount: toDecimal(rule.amount).toFixed(2),
        proRateOnJoin: rule.proRateOnJoin ?? true,
      }),
      runId,
      actorUserId: actorUserId ?? null,
    },
  })

  if (existingBalance) {
    const nextMonth = Math.max(existingBalance.lastAccruedMonth ?? 0, month)
    await client.leaveBalance.update({
      where: { id: existingBalance.id },
      data: {
        credited: existingBalance.credited.add(creditAmount),
        lastAccruedMonth: nextMonth,
      },
    })
  } else {
    await client.leaveBalance.create({
      data: {
        employeeId,
        leaveTypeId: leaveType.id,
        year,
        credited: creditAmount,
        used: new Prisma.Decimal('0.00'),
        carriedForward: new Prisma.Decimal('0.00'),
        lapsed: new Prisma.Decimal('0.00'),
        lastAccruedMonth: month,
      },
    })
  }

  return {
    outcome: 'credited',
    wrote: true,
  }
}

export interface BackfillLeaveBalancesParams {
  companyId: string
  year: number
  dryRun?: boolean
  tx?: Prisma.TransactionClient
}

export interface BackfillResult {
  companyId: string
  year: number
  dryRun: boolean
  totalEmployees: number
  eligibleRecords: number
  createdRecords: number
  skippedRecords: number
}

/**
 * Executes monthly accrual for all active employees and paid leave types in a company.
 * Completely idempotent: if a record already has `lastAccruedMonth === month`, it will not be credited twice.
 */
export async function runMonthlyAccrual({
  companyId,
  year,
  month,
  tx,
  dryRun = false,
  runId,
  actorUserId,
  startPeriod,
}: RunMonthlyAccrualParams): Promise<MonthlyAccrualResult> {
  const effectiveStart = startPeriod !== undefined ? startPeriod : getConfiguredLedgerStartPeriod()
  if (!dryRun && !effectiveStart) {
    throw new LeaveBalanceError(
      'LEAVE_ACCRUAL_LEDGER_START configuration is required for live leave accrual'
    )
  }
  if (effectiveStart && isPeriodBeforeStart({ year, month }, effectiveStart)) {
    throw new LeaveBalanceError(
      `Accrual period ${formatAccrualPeriod({ year, month })} precedes configured ledger start period ${formatAccrualPeriod(effectiveStart)}`
    )
  }

  const client = tx || db
  assertLedgerModel(client, dryRun ? 'leave accrual preview' : 'live leave accrual')
  if (!dryRun && !runId) {
    throw new LeaveBalanceError('runId is required for live ledger accrual runs')
  }
  if (!dryRun) {
    await assertLiveAccrualReconciled({ companyId, year, tx })
  }

  // 1 & 2. Fetch active employees and paid leave types in parallel (deterministic order)
  const [employees, leaveTypes] = await Promise.all([
    client.employee.findMany({
      where: {
        status: 'ACTIVE',
        assignments: { some: { companyId } },
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
      },
      select: {
        id: true,
        employeeCode: true,
        joinedAt: true,
      },
      orderBy: { id: 'asc' },
    }),
    client.leaveType.findMany({
      where: {
        companyId,
        isUnpaid: false,
        accrualRule: { isNot: null },
      },
      include: {
        accrualRule: true,
      },
      orderBy: { id: 'asc' },
    }),
  ])

  let processedCount = 0
  let creditedCount = 0
  let skippedCount = 0
  let writtenRecords = 0

  // Read-only dry-run preview: never writes LeaveBalance, LeaveAccrualLedger, or LeaveAccrualRun
  if (dryRun) {
    if (typeof client.leaveAccrualLedger.findMany !== 'function') {
      throw new LeaveBalanceError('LeaveAccrualLedger.findMany is required for leave accrual preview')
    }
    const accruedKeys = new Set<string>()
    const existingEntries = await client.leaveAccrualLedger.findMany({
      where: {
        companyId,
        year,
        month,
        entryType: LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL,
      },
      select: { employeeId: true, leaveTypeId: true },
    })
    for (const entry of existingEntries) {
      accruedKeys.add(`${entry.employeeId}:${entry.leaveTypeId}`)
    }

    for (const emp of employees) {
      for (const lt of leaveTypes) {
        if (!lt.accrualRule) continue
        processedCount++

        if (accruedKeys.has(`${emp.id}:${lt.id}`)) {
          skippedCount++
          continue
        }

        const creditAmount = computeRuleCreditAmount(lt.accrualRule, month)
        if (creditAmount.greaterThan(0)) {
          creditedCount++
        } else {
          skippedCount++
        }
      }
    }

    return {
      companyId,
      year,
      month,
      totalEmployees: employees.length,
      processedRecords: processedCount,
      creditedRecords: creditedCount,
      skippedRecords: skippedCount,
    }
  }

  const MAX_TX_ATTEMPTS = 3

  // Pre-filter pairs already accrued in this period when running standalone against PostgreSQL
  // so re-runs skip unnecessary per-pair transactions (processAccrualPair remains atomic inside tx).
  const alreadyAccruedKeys = new Set<string>()
  if (!tx && typeof client.leaveAccrualLedger.findMany === 'function') {
    const existingEntries = await client.leaveAccrualLedger.findMany({
      where: {
        companyId,
        year,
        month,
        entryType: LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL,
      },
      select: { employeeId: true, leaveTypeId: true },
    })
    for (const entry of existingEntries) {
      alreadyAccruedKeys.add(`${entry.employeeId}:${entry.leaveTypeId}`)
    }
  }

  for (const emp of employees) {
    for (const lt of leaveTypes) {
      if (!lt.accrualRule) continue
      if (alreadyAccruedKeys.has(`${emp.id}:${lt.id}`)) {
        processedCount++
        skippedCount++
        continue
      }

      let pairResult: { outcome: 'credited' | 'skipped'; wrote: boolean } | undefined

      if (tx) {
        pairResult = await processAccrualPair(
          tx,
          companyId,
          emp.id,
          lt,
          year,
          month,
          runId,
          actorUserId
        )
      } else {
        for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt++) {
          try {
            pairResult = await db.$transaction((itemTx) =>
              processAccrualPair(
                itemTx,
                companyId,
                emp.id,
                lt,
                year,
                month,
                runId,
                actorUserId
              )
            )
            break
          } catch (err) {
            const retryableCode = getRetryablePrismaCode(err)
            if (retryableCode && attempt < MAX_TX_ATTEMPTS - 1) {
              continue
            }
            throw new LeaveAccrualRunError(
              err,
              {
                companyId,
                year,
                month,
                totalEmployees: employees.length,
                processedRecords: processedCount,
                creditedRecords: creditedCount,
                skippedRecords: skippedCount,
              },
              writtenRecords
            )
          }
        }
      }

      processedCount++
      if (pairResult?.wrote) {
        writtenRecords++
      }
      if (pairResult?.outcome === 'credited') {
        creditedCount++
      } else {
        skippedCount++
      }
    }
  }

  return {
    companyId,
    year,
    month,
    totalEmployees: employees.length,
    processedRecords: processedCount,
    creditedRecords: creditedCount,
    skippedRecords: skippedCount,
  }
}

export interface SnapshotOpeningBalancesParams {
  companyId: string
  year?: number
  actorUserId?: string | null
  reason?: string
  tx?: Prisma.TransactionClient
}

export interface SnapshotOpeningBalancesResult {
  companyId: string
  scannedBalances: number
  createdSnapshots: number
  skippedSnapshots: number
}

/**
 * Idempotently snapshots existing LeaveBalance.credited rows into OPENING_LEGACY
 * ledger entries without modifying LeaveBalance values or inventing past monthly entries.
 * Fails closed if any target balance/year already has ACCRUAL ledger entries without an
 * existing OPENING_LEGACY snapshot, and locks + re-reads LeaveBalance inside the transaction.
 */
export async function snapshotOpeningLeaveBalances({
  companyId,
  year,
  actorUserId,
  reason = 'Pre-ledger LeaveBalance opening snapshot',
  tx,
}: SnapshotOpeningBalancesParams): Promise<SnapshotOpeningBalancesResult> {
  const client = tx || db
  assertLedgerModel(client, 'opening leave balance snapshot')

  const balances = await client.leaveBalance.findMany({
    where: {
      ...(year !== undefined ? { year } : {}),
      leaveType: { companyId },
      OR: [
        { credited: { gt: new Prisma.Decimal('0.00') } },
        { lastAccruedMonth: { not: null } },
      ],
    },
    select: {
      employeeId: true,
      leaveTypeId: true,
      year: true,
      credited: true,
    },
    orderBy: [{ year: 'asc' }, { employeeId: 'asc' }, { leaveTypeId: 'asc' }],
  })

  // Fail closed before any snapshot writes if any balance/year already has ACCRUAL entries
  // without an OPENING_LEGACY snapshot.
  if (balances.length > 0 && typeof client.leaveAccrualLedger.findMany === 'function') {
    const ledgerEntries = await client.leaveAccrualLedger.findMany({
      where: {
        companyId,
        ...(year !== undefined ? { year } : {}),
        entryType: { in: [LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY, LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL] },
      },
      select: { employeeId: true, leaveTypeId: true, year: true, entryType: true },
    })
    const openingSet = new Set<string>()
    const accrualSet = new Set<string>()
    for (const entry of ledgerEntries) {
      const k = `${entry.employeeId}:${entry.leaveTypeId}:${entry.year}`
      if (entry.entryType === LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY) openingSet.add(k)
      else if (entry.entryType === LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL) accrualSet.add(k)
    }
    for (const bal of balances) {
      const k = `${bal.employeeId}:${bal.leaveTypeId}:${bal.year}`
      if (!openingSet.has(k) && accrualSet.has(k)) {
        throw new LeaveBalanceError(
          `Cannot snapshot opening leave balance for employee ${bal.employeeId} leave type ${bal.leaveTypeId} year ${bal.year}: ACCRUAL ledger entries already exist`
        )
      }
    }
  } else {
    for (const bal of balances) {
      const existingOpening = await client.leaveAccrualLedger.findFirst({
        where: {
          employeeId: bal.employeeId,
          leaveTypeId: bal.leaveTypeId,
          year: bal.year,
          entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
        },
        select: { id: true },
      })
      if (existingOpening) continue

      const existingAccrual = await client.leaveAccrualLedger.findFirst({
        where: {
          employeeId: bal.employeeId,
          leaveTypeId: bal.leaveTypeId,
          year: bal.year,
          entryType: LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL,
        },
        select: { id: true },
      })
      if (existingAccrual) {
        throw new LeaveBalanceError(
          `Cannot snapshot opening leave balance for employee ${bal.employeeId} leave type ${bal.leaveTypeId} year ${bal.year}: ACCRUAL ledger entries already exist`
        )
      }
    }
  }

  const snapshotPair = async (itemTx: DbClientOrTx, bal: { employeeId: string; leaveTypeId: string; year: number }): Promise<boolean> => {
    assertLedgerModel(itemTx, 'opening leave balance snapshot')

    if (typeof (itemTx as { $queryRaw?: unknown }).$queryRaw === 'function') {
      await (itemTx as Prisma.TransactionClient).$queryRaw`
        SELECT id FROM "LeaveBalance"
        WHERE "employeeId" = ${bal.employeeId} AND "leaveTypeId" = ${bal.leaveTypeId} AND "year" = ${bal.year}
        FOR UPDATE
      `
    }

    const currentBalance = await itemTx.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: {
          employeeId: bal.employeeId,
          leaveTypeId: bal.leaveTypeId,
          year: bal.year,
        },
      },
      select: {
        credited: true,
        lastAccruedMonth: true,
      },
    })
    if (!currentBalance) {
      return false
    }

    const existingOpening = await itemTx.leaveAccrualLedger.findFirst({
      where: {
        employeeId: bal.employeeId,
        leaveTypeId: bal.leaveTypeId,
        year: bal.year,
        entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
      },
      select: { id: true },
    })
    if (existingOpening) return false

    const existingAccrual = await itemTx.leaveAccrualLedger.findFirst({
      where: {
        employeeId: bal.employeeId,
        leaveTypeId: bal.leaveTypeId,
        year: bal.year,
        entryType: LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL,
      },
      select: { id: true },
    })
    if (existingAccrual) {
      throw new LeaveBalanceError(
        `Cannot snapshot opening leave balance for employee ${bal.employeeId} leave type ${bal.leaveTypeId} year ${bal.year}: ACCRUAL ledger entries already exist`
      )
    }

    if (currentBalance.credited.lessThanOrEqualTo(0) && currentBalance.lastAccruedMonth === null) {
      return false
    }

    await itemTx.leaveAccrualLedger.create({
      data: {
        companyId,
        employeeId: bal.employeeId,
        leaveTypeId: bal.leaveTypeId,
        year: bal.year,
        month: 0,
        entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
        deltaDays: currentBalance.credited,
        reason,
        runId: null,
        actorUserId: actorUserId ?? null,
      },
    })
    return true
  }

  let createdSnapshots = 0
  let skippedSnapshots = 0
  const MAX_TX_ATTEMPTS = 3

  for (const bal of balances) {
    let createdThisRow = false
    if (tx) {
      createdThisRow = await snapshotPair(tx, bal)
    } else {
      for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt++) {
        try {
          createdThisRow = await db.$transaction((itemTx) => snapshotPair(itemTx, bal))
          break
        } catch (err) {
          const retryableCode = getRetryablePrismaCode(err)
          if (retryableCode && attempt < MAX_TX_ATTEMPTS - 1) {
            continue
          }
          throw err
        }
      }
    }

    if (createdThisRow) {
      createdSnapshots++
    } else {
      skippedSnapshots++
    }
  }

  return {
    companyId,
    scannedBalances: balances.length,
    createdSnapshots,
    skippedSnapshots,
  }
}

export interface LedgerReconciliationMismatch {
  employeeId: string
  leaveTypeId: string
  year: number
  balanceCredited: string
  ledgerSum: string
}

export interface ReconcileLeaveBalanceLedgerResult {
  companyId: string
  checkedBalances: number
  matched: number
  mismatches: LedgerReconciliationMismatch[]
}

function assertReconcileModels(client: unknown): void {
  const balanceModel = (client as { leaveBalance?: { findMany?: unknown } } | null)?.leaveBalance
  const ledgerModel = (client as { leaveAccrualLedger?: { groupBy?: unknown } } | null)?.leaveAccrualLedger
  if (
    !balanceModel ||
    typeof balanceModel.findMany !== 'function' ||
    !ledgerModel ||
    typeof ledgerModel.groupBy !== 'function'
  ) {
    throw new LeaveBalanceError(
      'LeaveBalance.findMany and LeaveAccrualLedger.groupBy are required for ledger reconciliation'
    )
  }
}

/**
 * Verifies that every LeaveBalance.credited matches the signed sum of credit-bucket
 * ledger deltas (ACCRUAL + OPENING_LEGACY + CARRY_FORWARD). CARRY_FORWARD entries are
 * negative reclassifications from credited to carriedForward; ENCASHMENT entries are
 * debits tracked by LeaveBalance.encashed and therefore excluded from credited.
 */
export async function reconcileLeaveBalanceLedger({
  companyId,
  year,
  tx,
}: {
  companyId: string
  year?: number
  tx?: Prisma.TransactionClient
}): Promise<ReconcileLeaveBalanceLedgerResult> {
  const client = tx || db
  assertReconcileModels(client)

  if (typeof (client as { $queryRaw?: unknown }).$queryRaw === 'function') {
    type RawReconRow = {
      employeeId: string
      leaveTypeId: string
      year: number
      hasBalance: boolean
      balanceCredited: Prisma.Decimal | string | number
      ledgerSum: Prisma.Decimal | string | number
    }
    const rawClient = client as Prisma.TransactionClient
    const rows =
      year !== undefined
        ? await rawClient.$queryRaw<RawReconRow[]>`
            WITH bal AS (
              SELECT lb."employeeId", lb."leaveTypeId", lb."year", lb."credited"
              FROM "LeaveBalance" lb
              INNER JOIN "LeaveType" lt ON lt."id" = lb."leaveTypeId"
              WHERE lt."companyId" = ${companyId} AND lb."year" = ${year}
            ),
            led AS (
              SELECT "employeeId", "leaveTypeId", "year", COALESCE(SUM("deltaDays"), 0) AS "ledgerSum"
              FROM "LeaveAccrualLedger"
              WHERE "companyId" = ${companyId} AND "year" = ${year}
                AND "entryType" <> ${LEAVE_ACCRUAL_ENTRY_TYPE.ENCASHMENT}
              GROUP BY "employeeId", "leaveTypeId", "year"
            )
            SELECT
              COALESCE(bal."employeeId", led."employeeId") AS "employeeId",
              COALESCE(bal."leaveTypeId", led."leaveTypeId") AS "leaveTypeId",
              COALESCE(bal."year", led."year") AS "year",
              (bal."employeeId" IS NOT NULL) AS "hasBalance",
              COALESCE(bal."credited", 0) AS "balanceCredited",
              COALESCE(led."ledgerSum", 0) AS "ledgerSum"
            FROM bal
            FULL OUTER JOIN led
              ON bal."employeeId" = led."employeeId"
              AND bal."leaveTypeId" = led."leaveTypeId"
              AND bal."year" = led."year"
          `
        : await rawClient.$queryRaw<RawReconRow[]>`
            WITH bal AS (
              SELECT lb."employeeId", lb."leaveTypeId", lb."year", lb."credited"
              FROM "LeaveBalance" lb
              INNER JOIN "LeaveType" lt ON lt."id" = lb."leaveTypeId"
              WHERE lt."companyId" = ${companyId}
            ),
            led AS (
              SELECT "employeeId", "leaveTypeId", "year", COALESCE(SUM("deltaDays"), 0) AS "ledgerSum"
              FROM "LeaveAccrualLedger"
              WHERE "companyId" = ${companyId}
                AND "entryType" <> ${LEAVE_ACCRUAL_ENTRY_TYPE.ENCASHMENT}
              GROUP BY "employeeId", "leaveTypeId", "year"
            )
            SELECT
              COALESCE(bal."employeeId", led."employeeId") AS "employeeId",
              COALESCE(bal."leaveTypeId", led."leaveTypeId") AS "leaveTypeId",
              COALESCE(bal."year", led."year") AS "year",
              (bal."employeeId" IS NOT NULL) AS "hasBalance",
              COALESCE(bal."credited", 0) AS "balanceCredited",
              COALESCE(led."ledgerSum", 0) AS "ledgerSum"
            FROM bal
            FULL OUTER JOIN led
              ON bal."employeeId" = led."employeeId"
              AND bal."leaveTypeId" = led."leaveTypeId"
              AND bal."year" = led."year"
          `

    const mismatches: LedgerReconciliationMismatch[] = []
    let checkedBalances = 0
    let matched = 0

    for (const row of rows) {
      const balDec = toDecimal(row.balanceCredited)
      const ledDec = toDecimal(row.ledgerSum)
      if (row.hasBalance) {
        checkedBalances++
        if (balDec.equals(ledDec)) {
          matched++
        } else {
          mismatches.push({
            employeeId: row.employeeId,
            leaveTypeId: row.leaveTypeId,
            year: Number(row.year),
            balanceCredited: balDec.toFixed(2),
            ledgerSum: ledDec.toFixed(2),
          })
        }
      } else if (!ledDec.isZero()) {
        mismatches.push({
          employeeId: row.employeeId,
          leaveTypeId: row.leaveTypeId,
          year: Number(row.year),
          balanceCredited: '0.00',
          ledgerSum: ledDec.toFixed(2),
        })
      }
    }

    return {
      companyId,
      checkedBalances,
      matched,
      mismatches,
    }
  }

  const [balances, ledgerGroups] = await Promise.all([
    client.leaveBalance.findMany({
      where: {
        ...(year !== undefined ? { year } : {}),
        leaveType: { companyId },
      },
      select: {
        employeeId: true,
        leaveTypeId: true,
        year: true,
        credited: true,
      },
    }),
    client.leaveAccrualLedger.groupBy({
      by: ['employeeId', 'leaveTypeId', 'year'],
      where: {
        companyId,
        entryType: { not: LEAVE_ACCRUAL_ENTRY_TYPE.ENCASHMENT },
        ...(year !== undefined ? { year } : {}),
      },
      _sum: { deltaDays: true },
    }),
  ])

  const ledgerByKey = new Map<string, Prisma.Decimal>()
  for (const grp of ledgerGroups) {
    ledgerByKey.set(
      `${grp.employeeId}:${grp.leaveTypeId}:${grp.year}`,
      grp._sum.deltaDays ?? new Prisma.Decimal('0.00')
    )
  }

  const mismatches: LedgerReconciliationMismatch[] = []
  let matched = 0

  for (const bal of balances) {
    const key = `${bal.employeeId}:${bal.leaveTypeId}:${bal.year}`
    const ledgerSum = ledgerByKey.get(key) ?? new Prisma.Decimal('0.00')
    ledgerByKey.delete(key)

    if (bal.credited.equals(ledgerSum)) {
      matched++
    } else {
      mismatches.push({
        employeeId: bal.employeeId,
        leaveTypeId: bal.leaveTypeId,
        year: bal.year,
        balanceCredited: bal.credited.toFixed(2),
        ledgerSum: ledgerSum.toFixed(2),
      })
    }
  }

  // Flag any orphan ledger totals that lack a LeaveBalance projection row
  for (const [key, ledgerSum] of ledgerByKey.entries()) {
    if (!ledgerSum.isZero()) {
      const [employeeId, leaveTypeId, yearStr] = key.split(':')
      mismatches.push({
        employeeId,
        leaveTypeId,
        year: Number(yearStr),
        balanceCredited: '0.00',
        ledgerSum: ledgerSum.toFixed(2),
      })
    }
  }

  return {
    companyId,
    checkedBalances: balances.length,
    matched,
    mismatches,
  }
}

export async function assertLiveAccrualReconciled({
  companyId,
  year,
  tx,
}: {
  companyId: string
  year: number
  tx?: Prisma.TransactionClient
}): Promise<void> {
  const recon = await reconcileLeaveBalanceLedger({ companyId, year, tx })
  if (recon.mismatches.length > 0) {
    throw new LeaveBalanceError(
      `Leave balances for company ${companyId} (${year}) do not reconcile with LeaveAccrualLedger (${recon.mismatches.length} mismatch(es)). Snapshot opening legacy balances before running live accrual.`
    )
  }
}

/**
 * Backfills opening leave balances from LeaveType.daysPerYear.
 * In dry-run mode, computes the exact counts and reports without writing any changes to the database.
 * Fail-closed gate: requires LeaveAccrualLedger, never overwrites any existing LeaveBalance row,
 * and skips pairs that already have any ledger history so reconciliation cannot be broken.
 */
export async function backfillLeaveBalances({
  companyId,
  year,
  dryRun = false,
  tx,
}: BackfillLeaveBalancesParams): Promise<BackfillResult> {
  const client = tx || db
  assertLedgerModel(client, 'leave balance backfill')

  const employees = await client.employee.findMany({
    where: {
      status: 'ACTIVE',
      assignments: { some: { companyId } },
      ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
    },
    select: { id: true },
  })

  const leaveTypes = await client.leaveType.findMany({
    where: {
      companyId,
      isUnpaid: false,
    },
    select: {
      id: true,
      daysPerYear: true,
    },
  })

  let eligibleCount = 0
  let createdCount = 0
  let skippedCount = 0
  const MAX_TX_ATTEMPTS = 3

  for (const emp of employees) {
    for (const lt of leaveTypes) {
      const openingDays = toDecimal(lt.daysPerYear)
      if (!openingDays.greaterThan(0)) {
        skippedCount++
        continue
      }

      if (dryRun) {
        const [existing, existingLedger] = await Promise.all([
          client.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: emp.id,
                leaveTypeId: lt.id,
                year,
              },
            },
            select: { id: true },
          }),
          client.leaveAccrualLedger.findFirst({
            where: {
              employeeId: emp.id,
              leaveTypeId: lt.id,
              year,
            },
            select: { id: true },
          }),
        ])

        if (existing || existingLedger) {
          skippedCount++
        } else {
          eligibleCount++
          createdCount++
        }
        continue
      }

      const writePair = async (writeClient: DbClientOrTx): Promise<boolean> => {
        assertLedgerModel(writeClient, 'leave balance backfill')

        const [existing, existingLedger] = await Promise.all([
          writeClient.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: emp.id,
                leaveTypeId: lt.id,
                year,
              },
            },
            select: { id: true },
          }),
          writeClient.leaveAccrualLedger.findFirst({
            where: {
              employeeId: emp.id,
              leaveTypeId: lt.id,
              year,
            },
            select: { id: true },
          }),
        ])

        if (existing || existingLedger) {
          return false
        }

        await writeClient.leaveAccrualLedger.create({
          data: {
            companyId,
            employeeId: emp.id,
            leaveTypeId: lt.id,
            year,
            month: 0,
            entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
            deltaDays: openingDays,
            reason: 'Opening leave balance backfill',
            runId: null,
          },
        })

        await writeClient.leaveBalance.create({
          data: {
            employeeId: emp.id,
            leaveTypeId: lt.id,
            year,
            credited: openingDays,
            used: new Prisma.Decimal('0.00'),
            carriedForward: new Prisma.Decimal('0.00'),
            lapsed: new Prisma.Decimal('0.00'),
          },
        })

        return true
      }

      let createdThisPair = false
      if (tx) {
        createdThisPair = await writePair(tx)
      } else {
        for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt++) {
          try {
            createdThisPair = await db.$transaction((itemTx) => writePair(itemTx))
            break
          } catch (err) {
            const retryableCode = getRetryablePrismaCode(err)
            if (retryableCode && attempt < MAX_TX_ATTEMPTS - 1) {
              continue
            }
            throw err
          }
        }
      }

      if (createdThisPair) {
        eligibleCount++
        createdCount++
      } else {
        skippedCount++
      }
    }
  }

  return {
    companyId,
    year,
    dryRun: !!dryRun,
    totalEmployees: employees.length,
    eligibleRecords: eligibleCount,
    createdRecords: createdCount,
    skippedRecords: skippedCount,
  }
}

