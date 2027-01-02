import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'
process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'false'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { AUDIT_ACTIONS, PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as recalcPOST } from '@/app/api/payroll/[id]/recalculate/route'
import { computeFinalPeriodSalary } from '@/lib/settlement/final-salary'
import { lockPayrollPeriod } from '@/lib/attendance/lock'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function withWatchdog<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Watchdog timeout (${timeoutMs}ms): ${label}`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function waitForAdvisoryWaiter(lockKey: string, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ holders: number; waiters: number }>>`
      SELECT
        COUNT(*) FILTER (WHERE granted = true)::int AS holders,
        COUNT(*) FILTER (WHERE granted = false)::int AS waiters
      FROM pg_locks
      WHERE locktype = 'advisory'
        AND objsubid = 1
        AND ((classid::bigint << 32) | (objid::bigint & 4294967295::bigint)) = hashtext(${lockKey})::bigint
    `
    const state = rows[0] ?? { holders: 0, waiters: 0 }
    if (state.holders >= 1 && state.waiters >= 1) return state
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error(`Timed out waiting for PostgreSQL advisory lock waiter on ${lockKey}`)
}

async function seedMonthAttendance(employeeId: string, companyId: string, year: number, month: number) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= days; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: dt.getUTCDay() === 0 ? 'WEEK_OFF' : 'PRESENT',
      isLop: false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('OPT-04M M4 (FIN-49) & M1 DB parity (unihr_test:5433)', () => {
  const suffix = `${Date.now().toString().slice(-6)}m4`
  const compAId = `f49_ca_${suffix}`
  const compBId = `f49_cb_${suffix}`
  const compNyId = `f49_cny_${suffix}`
  const saUserId = `f49_sa_${suffix}`
  const sa2UserId = `f49_sa2_${suffix}`
  const caBUserId = `f49_cab_${suffix}`
  const hrUserId = `f49_hr_${suffix}`
  const emp1UserId = `f49_u1_${suffix}`
  const emp2UserId = `f49_u2_${suffix}`
  const empNyUserId = `f49_uny_${suffix}`
  const emp1Id = `f49_e1_${suffix}`
  const emp2Id = `f49_e2_${suffix}`
  const empNyId = `f49_eny_${suffix}`
  const saEmail = `f49_sa_${suffix}@unihr.test`
  const sa2Email = `f49_sa2_${suffix}@unihr.test`
  const password = 'TestPassword123!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `F49 Co A ${suffix}`, code: `F49A${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, name: `F49 Co B ${suffix}`, code: `F49B${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compNyId, name: `F49 Co NY ${suffix}`, code: `F49N${suffix}`, timezone: 'America/New_York', weeklyOffDays: [0] },
      ],
    })
    await db.companyPayRule.createMany({
      data: [
        { companyId: compAId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: compBId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: compNyId, workingDaysBasis: 'CALENDAR', lopDeductionMode: 'GROSS', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'America/New_York' },
      ],
    })

    const passwordHash = hashPassword(password)
    await db.user.createMany({
      data: [
        { id: saUserId, email: saEmail, passwordHash, name: 'F49 SA', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: sa2UserId, email: sa2Email, passwordHash, name: 'F49 SA2', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: caBUserId, email: `f49_cab_${suffix}@unihr.test`, passwordHash, name: 'F49 CA B', role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: hrUserId, email: `f49_hr_${suffix}@unihr.test`, passwordHash, name: 'F49 HR', role: ROLES.HR, isActive: true },
        { id: emp1UserId, email: `f49_e1_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F49 Emp 1', role: ROLES.EMPLOYEE, isActive: true },
        { id: emp2UserId, email: `f49_e2_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F49 Emp 2', role: ROLES.EMPLOYEE, isActive: true },
        { id: empNyUserId, email: `f49_eny_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F49 Emp NY', role: ROLES.EMPLOYEE, isActive: true },
      ],
    })
    await db.userCompanyScope.create({ data: { userId: caBUserId, companyId: compBId } })

    const joinBasic = new Date('2025-01-01T00:00:00.000Z')
    // Genuine instant: 2026-10-16T02:00:00Z = 2026-10-15 22:00 EDT in America/New_York
    const joinNyInstant = new Date('2026-10-16T02:00:00.000Z')

    for (const [id, userId, code, companyId, joinedAt] of [
      [emp1Id, emp1UserId, `F49E1${suffix}`, compAId, joinBasic],
      [emp2Id, emp2UserId, `F49E2${suffix}`, compAId, joinBasic],
      [empNyId, empNyUserId, `F49EN${suffix}`, compNyId, joinNyInstant],
    ] as const) {
      await db.employee.create({
        data: {
          id,
          userId,
          employeeCode: code,
          designation: 'Engineer',
          baseSalary: new Prisma.Decimal('30000.00'),
          joinedAt,
          status: 'ACTIVE',
          assignments: {
            create: { companyId, isPrimary: true, isActive: true, joinedAt },
          },
          statutoryProfile: {
            create: { pfApplicable: false, pfCeiling: false, esiApplicable: false, ptState: '', tdsRegime: 'NEW' },
          },
          salaryStructures: {
            create: {
              companyId,
              effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
              components: {
                create: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('30000.00') }],
              },
            },
          },
        },
      })
    }

    await seedMonthAttendance(emp1Id, compAId, 2026, 9)
    await seedMonthAttendance(emp2Id, compAId, 2026, 9)
    await seedMonthAttendance(emp1Id, compAId, 2026, 10)
    await seedMonthAttendance(emp2Id, compAId, 2026, 10)
    await seedMonthAttendance(empNyId, compNyId, 2026, 10)
  })

  afterAll(async () => {
    const companyIds = [compAId, compBId, compNyId]
    const employeeIds = [emp1Id, emp2Id, empNyId]
    const userIds = [saUserId, sa2UserId, caBUserId, hrUserId, emp1UserId, emp2UserId, empNyUserId]

    await db.auditLog.deleteMany({ where: { OR: [{ companyId: { in: companyIds } }, { userId: { in: userIds } }] } })
    await db.notification.deleteMany({ where: { userId: { in: userIds } } })
    await db.payrollLine.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: employeeIds } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: employeeIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.employee.deleteMany({ where: { id: { in: employeeIds } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: userIds } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: companyIds } } })
    await db.company.deleteMany({ where: { id: { in: companyIds } } })
  })

  it('FIN-49: sequential same-status PATCH replays are idempotent with zero timestamp overwrite or spurious audit', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }

    const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 9, year: 2026 }))
    expect(genRes.status).toBe(200)
    const runId = (await genRes.json()).data.id as string

    // DRAFT -> DRAFT replay
    const draftBefore = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    const draftReplay = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.DRAFT }))
    expect(draftReplay.status).toBe(200)
    const draftAfter = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    expect(draftAfter.updatedAt.getTime()).toBe(draftBefore.updatedAt.getTime())
    const draftAudits = await db.auditLog.count({
      where: { entity: 'PayrollRun', entityId: runId, action: AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT },
    })
    expect(draftAudits).toBe(0)

    // DRAFT -> LOCKED
    const lockRes = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))
    expect(lockRes.status).toBe(200)
    const lockedOnce = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    expect(lockedOnce.lockedAt).not.toBeNull()

    // Ensure clock advances before replay check
    await new Promise((r) => setTimeout(r, 25))
    const lockReplay = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))
    expect(lockReplay.status).toBe(200)
    const lockedTwice = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    expect(lockedTwice.lockedAt?.getTime()).toBe(lockedOnce.lockedAt?.getTime())
    expect(lockedTwice.updatedAt.getTime()).toBe(lockedOnce.updatedAt.getTime())
    expect(
      await db.auditLog.count({ where: { entity: 'PayrollRun', entityId: runId, action: AUDIT_ACTIONS.PAYROLL_LOCK } })
    ).toBe(1)
    expect(
      await db.auditLog.count({ where: { entity: 'PayrollRun', entityId: runId, action: AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT } })
    ).toBe(0)

    // LOCKED -> PROCESSED
    const procRes = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))
    expect(procRes.status).toBe(200)
    const procOnce = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    expect(procOnce.processedAt).not.toBeNull()

    await new Promise((r) => setTimeout(r, 25))
    const procReplay = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))
    expect(procReplay.status).toBe(200)
    const procTwice = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    expect(procTwice.processedAt?.getTime()).toBe(procOnce.processedAt?.getTime())
    expect(procTwice.updatedAt.getTime()).toBe(procOnce.updatedAt.getTime())
    expect(
      await db.auditLog.count({ where: { entity: 'PayrollRun', entityId: runId, action: AUDIT_ACTIONS.PAYROLL_PROCESS } })
    ).toBe(1)
    expect(
      await db.auditLog.count({ where: { entity: 'PayrollRun', entityId: runId, action: AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT } })
    ).toBe(0)

    // Cross-company, unauthorized, missing, invalid status guards stay enforced on same-status
    currentAuthUser = { id: caBUserId, role: ROLES.COMPANY_ADMIN, employeeId: null }
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))).status).toBe(403)

    currentAuthUser = { id: hrUserId, role: ROLES.HR, employeeId: null }
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))).status).toBe(403)

    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    expect((await payrollPATCH(req('/api/payroll?id=missing_run', 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(404)
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'INVALID' }))).status).toBe(400)

    // PROCESSED -> PAID by distinct SUPER_ADMIN (separation of duties) then PAID immutability check
    currentAuthUser = { id: sa2UserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    const paidRes = await payrollPATCH(
      req(`/api/payroll?runId=${runId}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: sa2Email,
        password,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'REF-F49-1',
      })
    )
    expect(paidRes.status).toBe(200)
    const paidReplay = await payrollPATCH(
      req(`/api/payroll?runId=${runId}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: sa2Email,
        password,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'REF-F49-2',
      })
    )
    expect(paidReplay.status).toBe(400)
  })

  it('FIN-49: concurrent identical DRAFT -> LOCKED requests serialize via advisory lock with single audit and timestamp', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }

    const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 10, year: 2026 }))
    expect(genRes.status).toBe(200)
    const runId = (await genRes.json()).data.id as string

    const lockKey = `payroll_period:${compAId}:2026:10`
    const holderReady = createDeferred<void>()
    const releaseHolder = createDeferred<void>()

    const holderPromise = db.$transaction(async (tx) => {
      await lockPayrollPeriod(tx, compAId, 2026, 10)
      holderReady.resolve()
      await withWatchdog(releaseHolder.promise, 6000, 'release holder lock')
    })

    await withWatchdog(holderReady.promise, 6000, 'holder acquired advisory lock')

    const req1 = payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))
    await waitForAdvisoryWaiter(lockKey, 6000)

    const req2 = payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))
    releaseHolder.resolve()

    const [res1, res2] = await withWatchdog(Promise.all([holderPromise.then(() => req1), req2]), 10000, 'concurrent lock patch')
    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)

    expect(
      await db.auditLog.count({ where: { entity: 'PayrollRun', entityId: runId, action: AUDIT_ACTIONS.PAYROLL_LOCK } })
    ).toBe(1)
    expect(
      await db.auditLog.count({ where: { entity: 'PayrollRun', entityId: runId, action: AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT } })
    ).toBe(0)
  })

  it('FIN-49: standalone legacy Payroll same-status replay avoids updatedAt bump while DRAFT amount edits still apply', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    const legacy = await db.payroll.create({
      data: {
        employeeId: emp1Id,
        month: 8,
        year: 2026,
        basic: new Prisma.Decimal('20000.00'),
        allowances: new Prisma.Decimal('5000.00'),
        deductions: new Prisma.Decimal('1000.00'),
        netPay: new Prisma.Decimal('24000.00'),
        status: PAYROLL_STATUS.DRAFT,
        generatedById: saUserId,
      },
    })

    let replayTxUpdateManyCalls = 0
    const origTx = db.$transaction.bind(db)
    const txSpy = vi.spyOn(db, '$transaction').mockImplementation((async (fn: unknown) => {
      if (typeof fn !== 'function') {
        throw new Error('Unexpected batch transaction')
      }
      return origTx(async (tx) => {
        const proxy = new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop === 'payroll') {
              return new Proxy(target.payroll, {
                get(pTarget, pProp, pReceiver) {
                  if (pProp === 'updateMany') {
                    return (...args: Parameters<typeof pTarget.updateMany>) => {
                      replayTxUpdateManyCalls += 1
                      return pTarget.updateMany(...args)
                    }
                  }
                  return Reflect.get(pTarget, pProp, pReceiver)
                },
              })
            }
            return Reflect.get(target, prop, receiver)
          },
        })
        return (fn as (t: typeof tx) => Promise<unknown>)(proxy)
      })
    }) as typeof db.$transaction)

    try {
      const replayRes = await payrollPATCH(req(`/api/payroll?id=${legacy.id}`, 'PATCH', { status: PAYROLL_STATUS.DRAFT }))
      expect(replayRes.status).toBe(200)
      expect(replayTxUpdateManyCalls).toBe(0)
    } finally {
      txSpy.mockRestore()
    }

    // Combined status + editable field MUST still persist edit & log PAYROLL_MANUAL_EDIT
    const editRes = await payrollPATCH(
      req(`/api/payroll?id=${legacy.id}`, 'PATCH', { status: PAYROLL_STATUS.DRAFT, basic: '22000.00' })
    )
    expect(editRes.status).toBe(200)
    const afterEdit = await db.payroll.findUniqueOrThrow({ where: { id: legacy.id } })
    expect(afterEdit.basic.toFixed(2)).toBe('22000.00')
    expect(afterEdit.netPay.toFixed(2)).toBe('26000.00')
    expect(
      await db.auditLog.count({ where: { entity: 'Payroll', entityId: legacy.id, action: AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT } })
    ).toBe(1)
  })

  it('M1 DB parity: generatePayrollRun, recalculateDraftPayrollRun, and computeFinalPeriodSalary agree in America/New_York', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }

    // Genuine instant join: 2026-10-16T02:00:00Z = 2026-10-15 22:00 EDT in America/New_York
    // CALENDAR Oct 2026 (31 days): joined Oct 15 -> 14 unworked days, 17 paid days
    const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compNyId, month: 10, year: 2026 }))
    expect(genRes.status).toBe(200)
    const runId = (await genRes.json()).data.id as string

    const lineAfterGen = await db.payrollLine.findUniqueOrThrow({
      where: { runId_employeeId: { runId, employeeId: empNyId } },
    })
    expect(lineAfterGen.lopDays.toFixed(2)).toBe('14.00')
    expect(lineAfterGen.daysPaid.toFixed(2)).toBe('17.00')

    // DRAFT recalculation parity
    const recalcRes = await recalcPOST(req(`/api/payroll/${runId}/recalculate`, 'POST'), {
      params: Promise.resolve({ id: runId }),
    })
    expect(recalcRes.status).toBe(200)
    const lineAfterRecalc = await db.payrollLine.findUniqueOrThrow({
      where: { runId_employeeId: { runId, employeeId: empNyId } },
    })
    expect(lineAfterRecalc.lopDays.toFixed(2)).toBe(lineAfterGen.lopDays.toFixed(2))
    expect(lineAfterRecalc.daysPaid.toFixed(2)).toBe(lineAfterGen.daysPaid.toFixed(2))
    expect(lineAfterRecalc.gross.toFixed(2)).toBe(lineAfterGen.gross.toFixed(2))
    expect(lineAfterRecalc.net.toFixed(2)).toBe(lineAfterGen.net.toFixed(2))

    // F&F computeFinalPeriodSalary parity with exit at end of Oct 2026 (2026-10-31T00:00:00Z)
    const empRecord = await db.employee.findUniqueOrThrow({
      where: { id: empNyId },
      include: {
        assignments: { select: { companyId: true, isActive: true, joinedAt: true, endedAt: true } },
        salaryStructures: { include: { components: true } },
        salaryRevisions: true,
        statutoryProfile: true,
      },
    })
    const fnf = await db.$transaction((tx) =>
      computeFinalPeriodSalary(tx, {
        caseId: 'fnf_parity_ny',
        company: { id: compNyId, timezone: 'America/New_York' },
        employee: empRecord,
        exitDate: new Date('2026-10-31T00:00:00.000Z'),
      })
    )
    expect(fnf.draft.lopDays.toFixed(2)).toBe(lineAfterGen.lopDays.toFixed(2))
    expect(fnf.draft.daysPaid.toFixed(2)).toBe(lineAfterGen.daysPaid.toFixed(2))
    expect(fnf.draft.gross.toFixed(2)).toBe(lineAfterGen.gross.toFixed(2))
    expect(fnf.draft.net.toFixed(2)).toBe(lineAfterGen.net.toFixed(2))
  })
})
