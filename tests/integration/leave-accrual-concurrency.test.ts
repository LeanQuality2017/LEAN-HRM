import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma, PrismaClient } from '@prisma/client'
import { AUDIT_ACTIONS, LEAVE_ACCRUAL_ENTRY_TYPE } from '@/lib/constants'
import type { POST as AccrualPostFn } from '@/app/api/leave/accrual/route'
import type {
  backfillLeaveBalances as BackfillFn,
  reconcileLeaveBalanceLedger as ReconcileFn,
  snapshotOpeningLeaveBalances as SnapshotFn,
} from '@/lib/leave/accrual-runner'

const APPROVED_HOST = '127.0.0.1'
const APPROVED_PORT = '5433'
const APPROVED_DB = 'unihr_test'
const APPROVED_USER = 'unihr_tester'

function parseAndAssertApprovedUrl(envName: string, raw: string | undefined): string {
  const trimmed = raw?.trim()
  if (!trimmed) {
    throw new Error(`${envName} environment variable is required for integration tests`)
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`${envName} is not a valid database URL`)
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(`${envName} protocol must be postgresql/postgres, got ${parsed.protocol}`)
  }
  const dbName = parsed.pathname.replace(/^\//, '')
  const port = parsed.port || '5432'
  const user = decodeURIComponent(parsed.username)
  if (
    parsed.hostname !== APPROVED_HOST ||
    port !== APPROVED_PORT ||
    dbName !== APPROVED_DB ||
    user !== APPROVED_USER
  ) {
    throw new Error(
      `${envName} target mismatch: got ${user}@${parsed.hostname}:${port}/${dbName}, expected ${APPROVED_USER}@${APPROVED_HOST}:${APPROVED_PORT}/${APPROVED_DB}`
    )
  }
  return trimmed
}

let currentAuthUser = { id: '', role: 'HR', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

let verifiedDb: PrismaClient | null = null
vi.mock('@/lib/db', () => ({
  get db() {
    if (!verifiedDb) {
      throw new Error('Integration test database client accessed before target verification')
    }
    return verifiedDb
  },
}))

let db: PrismaClient
let accrualPOST: typeof AccrualPostFn
let backfillLeaveBalances: typeof BackfillFn
let reconcileLeaveBalanceLedger: typeof ReconcileFn
let snapshotOpeningLeaveBalances: typeof SnapshotFn

function postAccrual(body: Record<string, unknown>) {
  return accrualPOST(
    new Request('http://localhost/api/leave/accrual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  )
}

describe('Leave Accrual Ledger Real-Postgres Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compId = `lac_comp_${suffix}`
  const compRetroId = `lac_retro_${suffix}`
  const compZeroId = `lac_zero_${suffix}`
  const compBfId = `lac_bf_${suffix}`
  const hrUserId = `lac_hr_${suffix}`
  const emp1UserId = `lac_u1_${suffix}`
  const emp2UserId = `lac_u2_${suffix}`
  const empRUserId = `lac_ur_${suffix}`
  const empZUserId = `lac_uz_${suffix}`
  const empB1UserId = `lac_ub1_${suffix}`
  const empB2UserId = `lac_ub2_${suffix}`
  const empB3UserId = `lac_ub3_${suffix}`
  const emp1Id = `lac_e1_${suffix}`
  const emp2Id = `lac_e2_${suffix}`
  const empRId = `lac_er_${suffix}`
  const empZId = `lac_ez_${suffix}`
  const empB1Id = `lac_eb1_${suffix}`
  const empB2Id = `lac_eb2_${suffix}`
  const empB3Id = `lac_eb3_${suffix}`
  const ltId = `lac_lt_${suffix}`
  const ltRetroId = `lac_ltr_${suffix}`
  const ltZeroId = `lac_ltz_${suffix}`
  const ltBfId = `lac_ltb_${suffix}`
  const ruleId = `lac_rule_${suffix}`
  const ruleRetroId = `lac_ruler_${suffix}`
  const ruleZeroId = `lac_rulez_${suffix}`
  let prevEnvLedgerStart: string | undefined
  let hasSavedLedgerStart = false
  let targetVerified = false
  let fixtureWritesStarted = false

  beforeAll(async () => {
    const approvedTestUrl = parseAndAssertApprovedUrl('TEST_DATABASE_URL', process.env.TEST_DATABASE_URL)
    const approvedDbUrl = parseAndAssertApprovedUrl('DATABASE_URL', process.env.DATABASE_URL)
    const testParsed = new URL(approvedTestUrl)
    const dbParsed = new URL(approvedDbUrl)
    if (
      testParsed.hostname !== dbParsed.hostname ||
      testParsed.port !== dbParsed.port ||
      testParsed.pathname !== dbParsed.pathname ||
      testParsed.username !== dbParsed.username
    ) {
      throw new Error('TEST_DATABASE_URL and DATABASE_URL must target the exact same approved test database')
    }

    const client = new PrismaClient({
      datasources: { db: { url: approvedTestUrl } },
    })
    try {
      const rows = (await client.$queryRawUnsafe(
        'SELECT current_database() AS db, current_user AS usr'
      )) as Array<{ db: string; usr: string }>
      expect(rows[0]?.db).toBe(APPROVED_DB)
      expect(rows[0]?.usr).toBe(APPROVED_USER)
    } catch (err) {
      await client.$disconnect().catch(() => {})
      throw err
    }

    verifiedDb = client
    db = client
    targetVerified = true

    prevEnvLedgerStart = process.env.LEAVE_ACCRUAL_LEDGER_START
    hasSavedLedgerStart = true
    process.env.LEAVE_ACCRUAL_LEDGER_START = '2026-01'

    const routeMod = await import('@/app/api/leave/accrual/route')
    const runnerMod = await import('@/lib/leave/accrual-runner')
    accrualPOST = routeMod.POST
    backfillLeaveBalances = runnerMod.backfillLeaveBalances
    reconcileLeaveBalanceLedger = runnerMod.reconcileLeaveBalanceLedger
    snapshotOpeningLeaveBalances = runnerMod.snapshotOpeningLeaveBalances

    fixtureWritesStarted = true
    await db.company.createMany({
      data: [
        {
          id: compId,
          name: `Accrual Int Co ${suffix}`,
          code: `LAC_${suffix}`,
          type: 'NORMAL',
          isActive: true,
          timezone: 'Asia/Kolkata',
        },
        {
          id: compRetroId,
          name: `Accrual Retro Co ${suffix}`,
          code: `LAR_${suffix}`,
          type: 'NORMAL',
          isActive: true,
          timezone: 'Asia/Kolkata',
        },
        {
          id: compZeroId,
          name: `Accrual Zero Co ${suffix}`,
          code: `LAZ_${suffix}`,
          type: 'NORMAL',
          isActive: true,
          timezone: 'Asia/Kolkata',
        },
        {
          id: compBfId,
          name: `Accrual Backfill Co ${suffix}`,
          code: `LAB_${suffix}`,
          type: 'NORMAL',
          isActive: true,
          timezone: 'Asia/Kolkata',
        },
      ],
    })

    await db.user.createMany({
      data: [
        { id: hrUserId, email: `lac_hr_${suffix}@unihr.test`, name: 'LAC HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: emp1UserId, email: `lac_e1_${suffix}@unihr.test`, name: 'LAC Emp 1', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: emp2UserId, email: `lac_e2_${suffix}@unihr.test`, name: 'LAC Emp 2', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empRUserId, email: `lac_er_${suffix}@unihr.test`, name: 'LAC Emp R', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empZUserId, email: `lac_ez_${suffix}@unihr.test`, name: 'LAC Emp Z', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empB1UserId, email: `lac_eb1_${suffix}@unihr.test`, name: 'LAC Emp B1', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empB2UserId, email: `lac_eb2_${suffix}@unihr.test`, name: 'LAC Emp B2', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empB3UserId, email: `lac_eb3_${suffix}@unihr.test`, name: 'LAC Emp B3', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrUserId, companyId: compId },
        { userId: hrUserId, companyId: compRetroId },
        { userId: hrUserId, companyId: compZeroId },
        { userId: hrUserId, companyId: compBfId },
      ],
    })

    await db.employee.createMany({
      data: [
        {
          id: emp1Id,
          userId: emp1UserId,
          employeeCode: `LAC-1-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: emp2Id,
          userId: emp2UserId,
          employeeCode: `LAC-2-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empRId,
          userId: empRUserId,
          employeeCode: `LAR-1-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empZId,
          userId: empZUserId,
          employeeCode: `LAZ-1-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empB1Id,
          userId: empB1UserId,
          employeeCode: `LAB-1-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empB2Id,
          userId: empB2UserId,
          employeeCode: `LAB-2-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empB3Id,
          userId: empB3UserId,
          employeeCode: `LAB-3-${suffix}`,
          designation: 'Staff',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: emp1Id, companyId: compId, isPrimary: true },
        { employeeId: emp2Id, companyId: compId, isPrimary: true },
        { employeeId: empRId, companyId: compRetroId, isPrimary: true },
        { employeeId: empZId, companyId: compZeroId, isPrimary: true },
        { employeeId: empB1Id, companyId: compBfId, isPrimary: true },
        { employeeId: empB2Id, companyId: compBfId, isPrimary: true },
        { employeeId: empB3Id, companyId: compBfId, isPrimary: true },
      ],
    })

    await db.leaveType.createMany({
      data: [
        {
          id: ltId,
          companyId: compId,
          name: `Casual Leave ${suffix}`,
          daysPerYear: 18,
          isUnpaid: false,
        },
        {
          id: ltRetroId,
          companyId: compRetroId,
          name: `Earned Leave ${suffix}`,
          daysPerYear: 18,
          isUnpaid: false,
        },
        {
          id: ltZeroId,
          companyId: compZeroId,
          name: `Quarterly Leave ${suffix}`,
          daysPerYear: 18,
          isUnpaid: false,
        },
        {
          id: ltBfId,
          companyId: compBfId,
          name: `Backfill Leave ${suffix}`,
          daysPerYear: 12,
          isUnpaid: false,
        },
      ],
    })

    await db.leaveAccrualRule.createMany({
      data: [
        {
          id: ruleId,
          leaveTypeId: ltId,
          frequency: 'MONTHLY',
          amount: '1.50',
        },
        {
          id: ruleRetroId,
          leaveTypeId: ltRetroId,
          frequency: 'MONTHLY',
          amount: '1.50',
        },
        {
          id: ruleZeroId,
          leaveTypeId: ltZeroId,
          frequency: 'QUARTERLY',
          amount: '4.50',
        },
      ],
    })

    // Seed pre-ledger balance with lastAccruedMonth = 5 on compRetroId without altering it
    await db.leaveBalance.create({
      data: {
        employeeId: empRId,
        leaveTypeId: ltRetroId,
        year: 2026,
        credited: new Prisma.Decimal('7.50'),
        used: new Prisma.Decimal('0.00'),
        carriedForward: new Prisma.Decimal('0.00'),
        lapsed: new Prisma.Decimal('0.00'),
        lastAccruedMonth: 5,
      },
    })

    // Seed backfill-safety test fixtures on compBfId:
    // empB2 has an existing 0.00 LeaveBalance (must NOT be overwritten by backfill)
    // empB3 has an existing 5.00 LeaveBalance + matching OPENING_LEGACY ledger entry
    await db.leaveBalance.createMany({
      data: [
        {
          employeeId: empB2Id,
          leaveTypeId: ltBfId,
          year: 2026,
          credited: new Prisma.Decimal('0.00'),
          used: new Prisma.Decimal('0.00'),
          carriedForward: new Prisma.Decimal('0.00'),
          lapsed: new Prisma.Decimal('0.00'),
        },
        {
          employeeId: empB3Id,
          leaveTypeId: ltBfId,
          year: 2026,
          credited: new Prisma.Decimal('5.00'),
          used: new Prisma.Decimal('0.00'),
          carriedForward: new Prisma.Decimal('0.00'),
          lapsed: new Prisma.Decimal('0.00'),
        },
      ],
    })
    await db.leaveAccrualLedger.create({
      data: {
        companyId: compBfId,
        employeeId: empB3Id,
        leaveTypeId: ltBfId,
        year: 2026,
        month: 0,
        entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
        deltaDays: new Prisma.Decimal('5.00'),
        reason: 'Existing opening snapshot',
        runId: null,
        actorUserId: hrUserId,
      },
    })

    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: null }
  })

  afterAll(async () => {
    if (hasSavedLedgerStart) {
      if (prevEnvLedgerStart === undefined) {
        delete process.env.LEAVE_ACCRUAL_LEDGER_START
      } else {
        process.env.LEAVE_ACCRUAL_LEDGER_START = prevEnvLedgerStart
      }
    }

    try {
      if (!targetVerified || !fixtureWritesStarted || !verifiedDb) {
        return
      }

      const allCompanies = [compId, compRetroId, compZeroId, compBfId]
      const allEmployees = [emp1Id, emp2Id, empRId, empZId, empB1Id, empB2Id, empB3Id]
      const allLeaveTypes = [ltId, ltRetroId, ltZeroId, ltBfId]
      const allUsers = [hrUserId, emp1UserId, emp2UserId, empRUserId, empZUserId, empB1UserId, empB2UserId, empB3UserId]

      await verifiedDb.auditLog.deleteMany({
        where: { userId: hrUserId, entity: 'Company', entityId: { in: allCompanies } },
      })
      await verifiedDb.leaveAccrualLedger.deleteMany({
        where: { companyId: { in: allCompanies } },
      })
      await verifiedDb.leaveAccrualRun.deleteMany({
        where: { companyId: { in: allCompanies } },
      })
      await verifiedDb.leaveBalance.deleteMany({
        where: { employeeId: { in: allEmployees } },
      })
      await verifiedDb.leaveAccrualRule.deleteMany({ where: { id: { in: [ruleId, ruleRetroId, ruleZeroId] } } })
      await verifiedDb.leaveType.deleteMany({ where: { id: { in: allLeaveTypes } } })
      await verifiedDb.employeeCompanyAssignment.deleteMany({
        where: { employeeId: { in: allEmployees } },
      })
      await verifiedDb.employee.deleteMany({ where: { id: { in: allEmployees } } })
      await verifiedDb.userCompanyScope.deleteMany({ where: { userId: hrUserId } })
      await verifiedDb.user.deleteMany({ where: { id: { in: allUsers } } })
      await verifiedDb.company.deleteMany({ where: { id: { in: allCompanies } } })
    } finally {
      if (verifiedDb) {
        await verifiedDb.$disconnect()
        verifiedDb = null
      }
    }
  })

  it('1. dry-run writes zero LeaveBalance, LeaveAccrualLedger, and LeaveAccrualRun rows while recording dryRun audit log', async () => {
    const res = await postAccrual({ companyId: compId, year: 2026, month: 3, dryRun: true })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({
      ok: true,
      data: {
        companyId: compId,
        year: 2026,
        month: 3,
        totalEmployees: 2,
        processedRecords: 2,
        creditedRecords: 2,
        skippedRecords: 0,
        dryRun: true,
      },
    })

    expect(
      await db.leaveBalance.count({ where: { employeeId: { in: [emp1Id, emp2Id] }, year: 2026 } })
    ).toBe(0)
    expect(
      await db.leaveAccrualLedger.count({ where: { companyId: compId, year: 2026 } })
    ).toBe(0)
    expect(
      await db.leaveAccrualRun.count({ where: { companyId: compId, year: 2026 } })
    ).toBe(0)

    const audits = await db.auditLog.findMany({
      where: {
        userId: hrUserId,
        action: AUDIT_ACTIONS.LEAVE_ACCRUAL_RUN,
        entityId: compId,
      },
      orderBy: { createdAt: 'desc' },
      take: 1,
    })
    expect(audits).toHaveLength(1)
    const meta = JSON.parse(audits[0].meta || '{}') as Record<string, unknown>
    expect(meta.dryRun).toBe(true)
    expect(meta.creditedRecords).toBe(2)
  })

  it('2. concurrent first-time balance creation handles P2002 safely and credits once per employee', async () => {
    const [resA, resB] = await Promise.all([
      postAccrual({ companyId: compId, year: 2026, month: 3 }),
      postAccrual({ companyId: compId, year: 2026, month: 3 }),
    ])

    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    const jsonA = await resA.json()
    const jsonB = await resB.json()
    expect(Object.keys(jsonA.data).sort()).toEqual([
      'companyId',
      'creditedRecords',
      'dryRun',
      'month',
      'processedRecords',
      'skippedRecords',
      'totalEmployees',
      'year',
    ])
    expect(jsonA.data.creditedRecords + jsonB.data.creditedRecords).toBe(2)
    expect(jsonA.data.skippedRecords + jsonB.data.skippedRecords).toBe(2)

    const balances = await db.leaveBalance.findMany({
      where: { employeeId: { in: [emp1Id, emp2Id] }, leaveTypeId: ltId, year: 2026 },
      orderBy: { employeeId: 'asc' },
    })
    expect(balances).toHaveLength(2)
    for (const bal of balances) {
      expect(bal.credited.toFixed(2)).toBe('1.50')
      expect(bal.lastAccruedMonth).toBe(3)
    }

    const ledgerRows = await db.leaveAccrualLedger.findMany({
      where: { companyId: compId, year: 2026, month: 3, entryType: 'ACCRUAL' },
    })
    expect(ledgerRows).toHaveLength(2)
    expect(ledgerRows.every((r) => Boolean(r.runId))).toBe(true)
  })

  it('3. concurrent same-month updates and same-month reruns credit once and reconcile', async () => {
    const [resA, resB] = await Promise.all([
      postAccrual({ companyId: compId, year: 2026, month: 4 }),
      postAccrual({ companyId: compId, year: 2026, month: 4 }),
    ])

    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    const jsonA = await resA.json()
    const jsonB = await resB.json()
    expect(jsonA.data.creditedRecords + jsonB.data.creditedRecords).toBe(2)
    expect(jsonA.data.skippedRecords + jsonB.data.skippedRecords).toBe(2)

    // Sequential rerun for same month skips everything
    const rerunRes = await postAccrual({ companyId: compId, year: 2026, month: 4 })
    expect(rerunRes.status).toBe(200)
    const rerunJson = await rerunRes.json()
    expect(rerunJson.data.creditedRecords).toBe(0)
    expect(rerunJson.data.skippedRecords).toBe(2)

    const balances = await db.leaveBalance.findMany({
      where: { employeeId: { in: [emp1Id, emp2Id] }, leaveTypeId: ltId, year: 2026 },
      orderBy: { employeeId: 'asc' },
    })
    for (const bal of balances) {
      expect(bal.credited.toFixed(2)).toBe('3.00')
      expect(bal.lastAccruedMonth).toBe(4)
    }

    const recon = await reconcileLeaveBalanceLedger({ companyId: compId, year: 2026 })
    expect(recon.mismatches).toEqual([])
    expect(recon.matched).toBe(2)
  })

  it('4. concurrent cross-month accruals (month 5 + month 6) lose zero updates and reconcile cleanly', async () => {
    const [res5, res6] = await Promise.all([
      postAccrual({ companyId: compId, year: 2026, month: 5 }),
      postAccrual({ companyId: compId, year: 2026, month: 6 }),
    ])

    expect(res5.status).toBe(200)
    expect(res6.status).toBe(200)

    const balances = await db.leaveBalance.findMany({
      where: { employeeId: { in: [emp1Id, emp2Id] }, leaveTypeId: ltId, year: 2026 },
    })
    for (const bal of balances) {
      expect(bal.credited.toFixed(2)).toBe('6.00')
      expect(bal.lastAccruedMonth).toBe(6)
    }

    const recon = await reconcileLeaveBalanceLedger({ companyId: compId, year: 2026 })
    expect(recon.mismatches).toEqual([])
    expect(recon.matched).toBe(2)
  })

  it('5. partial mid-run failure tracks PARTIAL_FAILED run + audit entry, and rerun resumes cleanly', async () => {
    const origTx = db.$transaction.bind(db)
    let txCalls = 0
    const spy = vi.spyOn(db, '$transaction').mockImplementation((async (fn: unknown, opts?: unknown) => {
      txCalls++
      if (txCalls === 2) {
        throw new Error('Simulated DB transient interruption on second employee')
      }
      return origTx(fn as Parameters<typeof db.$transaction>[0], opts as Parameters<typeof db.$transaction>[1])
    }) as typeof db.$transaction)

    let failRes: Response
    try {
      failRes = await postAccrual({ companyId: compId, year: 2026, month: 7 })
    } finally {
      spy.mockRestore()
    }

    expect(failRes.status).toBe(500)

    const sortedIds = [emp1Id, emp2Id].sort()
    const afterFail = await db.leaveBalance.findMany({
      where: { employeeId: { in: sortedIds }, leaveTypeId: ltId, year: 2026 },
    })
    const firstBal = afterFail.find((b) => b.employeeId === sortedIds[0])!
    const secondBal = afterFail.find((b) => b.employeeId === sortedIds[1])!
    expect(firstBal.credited.toFixed(2)).toBe('7.50')
    expect(firstBal.lastAccruedMonth).toBe(7)
    expect(secondBal.credited.toFixed(2)).toBe('6.00')
    expect(secondBal.lastAccruedMonth).toBe(6)

    const failedRuns = await db.leaveAccrualRun.findMany({
      where: { companyId: compId, year: 2026, month: 7 },
      orderBy: { startedAt: 'desc' },
      take: 1,
    })
    expect(failedRuns).toHaveLength(1)
    expect(failedRuns[0].status).toBe('PARTIAL_FAILED')
    expect(failedRuns[0].writtenRecords).toBe(1)

    const auditsAfterFail = await db.auditLog.findMany({
      where: { userId: hrUserId, action: AUDIT_ACTIONS.LEAVE_ACCRUAL_RUN, entityId: compId },
      orderBy: { createdAt: 'desc' },
      take: 1,
    })
    expect(auditsAfterFail).toHaveLength(1)
    const failMeta = JSON.parse(auditsAfterFail[0].meta || '{}') as Record<string, unknown>
    expect(failMeta.partial).toBe(true)
    expect(failMeta.writtenRecords).toBe(1)

    const rerunRes = await postAccrual({ companyId: compId, year: 2026, month: 7 })
    expect(rerunRes.status).toBe(200)
    const rerunJson = await rerunRes.json()
    expect(rerunJson.data.creditedRecords).toBe(1)
    expect(rerunJson.data.skippedRecords).toBe(1)

    const afterRerun = await db.leaveBalance.findMany({
      where: { employeeId: { in: sortedIds }, leaveTypeId: ltId, year: 2026 },
    })
    for (const bal of afterRerun) {
      expect(bal.credited.toFixed(2)).toBe('7.50')
      expect(bal.lastAccruedMonth).toBe(7)
    }

    const recon = await reconcileLeaveBalanceLedger({ companyId: compId, year: 2026 })
    expect(recon.mismatches).toEqual([])
    expect(recon.matched).toBe(2)
  })

  it('6. opening snapshot is idempotent, preserves LeaveBalance, enforces start period, and prevents 5->7->6->7 double credit', async () => {
    // 1. Opening snapshot on pre-ledger balance (credited=7.50, lastAccruedMonth=5)
    const snap1 = await snapshotOpeningLeaveBalances({
      companyId: compRetroId,
      year: 2026,
      actorUserId: hrUserId,
    })
    expect(snap1.scannedBalances).toBe(1)
    expect(snap1.createdSnapshots).toBe(1)
    expect(snap1.skippedSnapshots).toBe(0)

    // Rerunning snapshot is idempotent
    const snap2 = await snapshotOpeningLeaveBalances({
      companyId: compRetroId,
      year: 2026,
      actorUserId: hrUserId,
    })
    expect(snap2.createdSnapshots).toBe(0)
    expect(snap2.skippedSnapshots).toBe(1)

    // Existing LeaveBalance value untouched
    const balInitial = await db.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: { employeeId: empRId, leaveTypeId: ltRetroId, year: 2026 },
      },
    })
    expect(balInitial?.credited.toFixed(2)).toBe('7.50')
    expect(balInitial?.lastAccruedMonth).toBe(5)

    // 2. Enforce configurable start period (2026-06): month 5 is blocked, 7 -> 6 -> 7 is allowed & idempotent
    const prevStart = process.env.LEAVE_ACCRUAL_LEDGER_START
    process.env.LEAVE_ACCRUAL_LEDGER_START = '2026-06'
    try {
      const blocked = await postAccrual({ companyId: compRetroId, year: 2026, month: 5 })
      expect(blocked.status).toBe(400)

      // 5 (opening) -> run 7 -> run 6 -> rerun 7
      const res7a = await postAccrual({ companyId: compRetroId, year: 2026, month: 7 })
      expect(res7a.status).toBe(200)
      expect((await res7a.json()).data.creditedRecords).toBe(1)

      const res6 = await postAccrual({ companyId: compRetroId, year: 2026, month: 6 })
      expect(res6.status).toBe(200)
      expect((await res6.json()).data.creditedRecords).toBe(1)

      const res7b = await postAccrual({ companyId: compRetroId, year: 2026, month: 7 })
      expect(res7b.status).toBe(200)
      const json7b = await res7b.json()
      expect(json7b.data.creditedRecords).toBe(0)
      expect(json7b.data.skippedRecords).toBe(1)
    } finally {
      if (prevStart === undefined) {
        delete process.env.LEAVE_ACCRUAL_LEDGER_START
      } else {
        process.env.LEAVE_ACCRUAL_LEDGER_START = prevStart
      }
    }

    // Total must be 7.50 (opening) + 1.50 (m7) + 1.50 (m6) = 10.50 (m7 NOT credited twice)
    const balFinal = await db.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: { employeeId: empRId, leaveTypeId: ltRetroId, year: 2026 },
      },
    })
    expect(balFinal?.credited.toFixed(2)).toBe('10.50')
    expect(balFinal?.lastAccruedMonth).toBe(7)

    const recon = await reconcileLeaveBalanceLedger({ companyId: compRetroId, year: 2026 })
    expect(recon.mismatches).toEqual([])
    expect(recon.matched).toBe(1)
  })

  it('7. missing LEAVE_ACCRUAL_LEDGER_START fails closed before any run row or balance write (even for old periods)', async () => {
    const saved = process.env.LEAVE_ACCRUAL_LEDGER_START
    delete process.env.LEAVE_ACCRUAL_LEDGER_START

    try {
      const res = await postAccrual({ companyId: compZeroId, year: 2020, month: 1 })
      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json).toEqual({
        error: 'LEAVE_ACCRUAL_LEDGER_START configuration is required for live leave accrual',
      })

      expect(await db.leaveAccrualRun.count({ where: { companyId: compZeroId } })).toBe(0)
      expect(await db.leaveAccrualLedger.count({ where: { companyId: compZeroId } })).toBe(0)
      expect(await db.leaveBalance.count({ where: { employeeId: empZId } })).toBe(0)
    } finally {
      if (saved === undefined) {
        delete process.env.LEAVE_ACCRUAL_LEDGER_START
      } else {
        process.env.LEAVE_ACCRUAL_LEDGER_START = saved
      }
    }
  })

  it('8. zero-credit month writes no ledger entry or balance update and counts as skipped', async () => {
    const res = await postAccrual({ companyId: compZeroId, year: 2026, month: 5 })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({
      ok: true,
      data: {
        companyId: compZeroId,
        year: 2026,
        month: 5,
        totalEmployees: 1,
        processedRecords: 1,
        creditedRecords: 0,
        skippedRecords: 1,
        dryRun: false,
      },
    })

    expect(await db.leaveAccrualLedger.count({ where: { companyId: compZeroId } })).toBe(0)
    expect(await db.leaveBalance.count({ where: { employeeId: empZId } })).toBe(0)

    const runs = await db.leaveAccrualRun.findMany({ where: { companyId: compZeroId } })
    expect(runs).toHaveLength(1)
    expect(runs[0].status).toBe('COMPLETED')
    expect(runs[0].writtenRecords).toBe(0)
    expect(runs[0].skippedRecords).toBe(1)
  })

  it('9. backfillLeaveBalances never overwrites existing credited (even 0.00), preserves reconciliation, and matches dry-run', async () => {
    const dryRes = await backfillLeaveBalances({ companyId: compBfId, year: 2026, dryRun: true })
    expect(dryRes).toEqual({
      companyId: compBfId,
      year: 2026,
      dryRun: true,
      totalEmployees: 3,
      eligibleRecords: 1,
      createdRecords: 1,
      skippedRecords: 2,
    })

    // Dry-run must leave empB1 untouched
    expect(
      await db.leaveBalance.findUnique({
        where: { employeeId_leaveTypeId_year: { employeeId: empB1Id, leaveTypeId: ltBfId, year: 2026 } },
      })
    ).toBeNull()

    const liveRes = await backfillLeaveBalances({ companyId: compBfId, year: 2026, dryRun: false })
    expect(liveRes).toEqual({
      companyId: compBfId,
      year: 2026,
      dryRun: false,
      totalEmployees: 3,
      eligibleRecords: 1,
      createdRecords: 1,
      skippedRecords: 2,
    })

    // Rerun is idempotent (all 3 skipped)
    const rerunRes = await backfillLeaveBalances({ companyId: compBfId, year: 2026, dryRun: false })
    expect(rerunRes.createdRecords).toBe(0)
    expect(rerunRes.skippedRecords).toBe(3)

    const bal1 = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empB1Id, leaveTypeId: ltBfId, year: 2026 } },
    })
    const bal2 = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empB2Id, leaveTypeId: ltBfId, year: 2026 } },
    })
    const bal3 = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empB3Id, leaveTypeId: ltBfId, year: 2026 } },
    })

    expect(bal1?.credited.toFixed(2)).toBe('12.00')
    expect(bal2?.credited.toFixed(2)).toBe('0.00')
    expect(bal3?.credited.toFixed(2)).toBe('5.00')

    const recon = await reconcileLeaveBalanceLedger({ companyId: compBfId, year: 2026 })
    expect(recon.mismatches).toEqual([])
    expect(recon.matched).toBe(3)
  })
})
