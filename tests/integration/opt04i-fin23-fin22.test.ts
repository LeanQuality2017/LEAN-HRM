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

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

const { emailSpy } = vi.hoisted(() => ({
  emailSpy: vi.fn<(to: string, ...args: unknown[]) => Promise<void>>(async () => undefined),
}))
vi.mock('@/lib/mail', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/mail')>()
  return {
    ...actual,
    sendPayslipReadyEmail: emailSpy,
  }
})

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { AUDIT_ACTIONS, FULL_AND_FINAL_STATUS, PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as settlementPOST } from '@/app/api/payroll/settlement/route'
import { POST as computeSalaryPOST } from '@/app/api/payroll/settlement/[id]/compute-salary/route'
import { POST as lineItemsPOST } from '@/app/api/payroll/settlement/[id]/line-items/route'
import { POST as overlapReviewPOST } from '@/app/api/payroll/settlement/[id]/overlap-review/route'
import { PATCH as settlementStatusPATCH } from '@/app/api/payroll/settlement/[id]/status/route'
import { lockPayrollPeriod } from '@/lib/attendance/lock'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

interface Deferred<T = void> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/**
 * Bounded watchdog that FAILS the test if a promise stalls.
 * Never silently releases a barrier or lets a race succeed.
 */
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

function periodLockKey(companyId: string, year: number, month: number): string {
  return `payroll_period:${companyId}:${year}:${String(month).padStart(2, '0')}`
}

async function queryAdvisoryLockState(lockKey: string): Promise<{ holders: number; waiters: number }> {
  const rows = await db.$queryRaw<Array<{ holders: number; waiters: number }>>`
    SELECT
      COUNT(*) FILTER (WHERE granted = true)::int AS holders,
      COUNT(*) FILTER (WHERE granted = false)::int AS waiters
    FROM pg_locks
    WHERE locktype = 'advisory'
      AND objsubid = 1
      AND ((classid::bigint << 32) | (objid::bigint & 4294967295::bigint)) = hashtext(${lockKey})::bigint
  `
  return rows[0] ?? { holders: 0, waiters: 0 }
}

async function waitForLockWaiter(lockKey: string, timeoutMs = 6000): Promise<{ holders: number; waiters: number }> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const state = await queryAdvisoryLockState(lockKey)
    if (state.holders >= 1 && state.waiters >= 1) {
      return state
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const finalState = await queryAdvisoryLockState(lockKey)
  const allAdvisory = await db.$queryRaw<Array<{ pid: number; classid: string; objid: string; granted: boolean }>>`
    SELECT pid, classid::text, objid::text, granted FROM pg_locks WHERE locktype = 'advisory'
  `
  throw new Error(
    `Timed out waiting for PostgreSQL advisory lock waiter on ${lockKey}: holders=${finalState.holders}, waiters=${finalState.waiters}, allAdvisory=${JSON.stringify(allAdvisory)}`
  )
}

async function seedMonthAttendance(employeeId: string, companyId: string, year: number, month: number) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: dt.getUTCDay() === 0 ? 'WEEKOFF' : 'PRESENT',
      isLop: false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

interface ActiveTxHook {
  targetLockKey: string
  hitCount: number
  onFirstAcquired?: () => void
  waitBeforeFirstProceed?: Promise<void>
  onSecondEnteredAfterLock?: () => void
  throwAfterFirstLock?: Error
}

let activeTxHook: ActiveTxHook | null = null
let txSpy: ReturnType<typeof vi.spyOn> | null = null

/**
 * Configures the single shared db.$transaction hook for a specific lockKey
 * to deterministically prove lock acquisition order and PostgreSQL contention.
 * Never chains or leaks spy wrappers across tests.
 */
function hookPeriodLock(
  targetLockKey: string,
  opts: {
    onFirstAcquired?: () => void
    waitBeforeFirstProceed?: Promise<void>
    onSecondEnteredAfterLock?: () => void
    throwAfterFirstLock?: Error
  }
) {
  const state: ActiveTxHook = {
    targetLockKey,
    hitCount: 0,
    ...opts,
  }
  activeTxHook = state
  return {
    restore: () => {
      if (activeTxHook === state) {
        activeTxHook = null
      }
    },
    getHitCount: () => state.hitCount,
  }
}

describe('OPT-04I — FIN-23 (Deterministic Concurrency + Legacy Reverse Overlap) & FIN-22 (HR Self-Settlement) (unihr_test)', () => {
  const suffix = `${Date.now().toString().slice(-6)}i`
  const compAId = `f23_ca_${suffix}`
  const compBId = `f23_cb_${suffix}`
  const saUserId = `f23_sa_${suffix}`
  const sa2UserId = `f23_sa2_${suffix}`
  const hrUserId = `f23_hr_${suffix}`
  const hrOtherUserId = `f23_hro_${suffix}`
  const emp1UserId = `f23_u1_${suffix}`
  const emp2UserId = `f23_u2_${suffix}`
  const hrEmpId = `f23_ehr_${suffix}`
  const emp1Id = `f23_e1_${suffix}`
  const emp2Id = `f23_e2_${suffix}`
  const saEmail = `f23_sa_${suffix}@unihr.test`
  const sa2Email = `f23_sa2_${suffix}@unihr.test`
  const password = 'TestPassword123!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const origTx = db.$transaction.bind(db)
    txSpy = vi.spyOn(db, '$transaction').mockImplementation((async (fn: unknown, opts?: unknown) => {
      const hook = activeTxHook
      if (!hook || typeof fn !== 'function') {
        return (origTx as (...args: unknown[]) => Promise<unknown>)(fn, opts)
      }
      return origTx(
        async (tx) => {
          const proxiedTx = new Proxy(tx, {
            get(target, prop, receiver) {
              if (prop === '$executeRaw') {
                return async (strings: TemplateStringsArray, ...values: unknown[]) => {
                  const res = await (target.$executeRaw as (...a: unknown[]) => Promise<unknown>)(strings, ...values)
                  const joined = Array.isArray(strings) ? strings.join('') : ''
                  if (activeTxHook === hook && joined.includes('pg_advisory_xact_lock') && values.includes(hook.targetLockKey)) {
                    hook.hitCount += 1
                    if (hook.hitCount === 1) {
                      hook.onFirstAcquired?.()
                      if (hook.waitBeforeFirstProceed) {
                        await hook.waitBeforeFirstProceed
                      }
                      if (hook.throwAfterFirstLock) {
                        throw hook.throwAfterFirstLock
                      }
                    } else if (hook.hitCount === 2) {
                      hook.onSecondEnteredAfterLock?.()
                    }
                  }
                  return res
                }
              }
              const value = Reflect.get(target, prop, receiver)
              return typeof value === 'function' ? value.bind(target) : value
            },
          })
          return (fn as (client: typeof tx) => Promise<unknown>)(proxiedTx)
        },
        { maxWait: 10000, timeout: 15000 }
      )
    }) as typeof db.$transaction)

    await db.company.createMany({
      data: [
        { id: compAId, name: `F23 Co A ${suffix}`, code: `F23A${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, name: `F23 Co B ${suffix}`, code: `F23B${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })
    await db.companyPayRule.createMany({
      data: [
        { companyId: compAId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: compBId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
      ],
    })

    const passwordHash = hashPassword(password)
    await db.user.createMany({
      data: [
        { id: saUserId, email: saEmail, passwordHash, name: 'F23 SA1', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: sa2UserId, email: sa2Email, passwordHash, name: 'F23 SA2', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: hrUserId, email: `f23_hr_${suffix}@unihr.test`, passwordHash, name: 'F23 HR Self', role: ROLES.HR, isActive: true },
        { id: hrOtherUserId, email: `f23_hro_${suffix}@unihr.test`, passwordHash, name: 'F23 HR Other', role: ROLES.HR, isActive: true },
        { id: emp1UserId, email: `f23_e1_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F23 Emp 1', role: ROLES.EMPLOYEE, isActive: true },
        { id: emp2UserId, email: `f23_e2_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'F23 Emp 2', role: ROLES.EMPLOYEE, isActive: true },
      ],
    })
    await db.userCompanyScope.createMany({
      data: [
        { userId: hrUserId, companyId: compAId },
        { userId: hrUserId, companyId: compBId },
        { userId: hrOtherUserId, companyId: compAId },
      ],
    })

    const makeEmp = async (id: string, userId: string, code: string, companyIds: string[]) => {
      await db.employee.create({
        data: {
          id,
          userId,
          employeeCode: code,
          status: 'ACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          baseSalary: new Prisma.Decimal('30000.00'),
          assignments: {
            create: companyIds.map((companyId, idx) => ({ companyId, isPrimary: idx === 0 })),
          },
          statutoryProfile: { create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false, ptState: '' } },
          salaryStructures: {
            create: companyIds.map((companyId) => ({
              companyId,
              effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
              components: {
                create: [
                  { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00'), isTaxable: true, isStatutory: true },
                  { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('12000.00'), isTaxable: true, isStatutory: false },
                ],
              },
            })),
          },
        },
      })
    }

    await makeEmp(hrEmpId, hrUserId, `F23HR_${suffix}`, [compAId, compBId])
    await makeEmp(emp1Id, emp1UserId, `F23E1_${suffix}`, [compAId])
    await makeEmp(emp2Id, emp2UserId, `F23E2_${suffix}`, [compAId, compBId])
  })

  afterAll(async () => {
    activeTxHook = null
    txSpy?.mockRestore()
    txSpy = null
    await db.notification.deleteMany({ where: { userId: { in: [saUserId, sa2UserId, hrUserId, hrOtherUserId, emp1UserId, emp2UserId] } } })
    await db.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: [saUserId, sa2UserId, hrUserId, hrOtherUserId] } },
          { companyId: { in: [compAId, compBId] } },
        ],
      },
    })
    await db.payrollAdjustment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.latePunchQueue.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: [compAId, compBId] } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: [compAId, compBId] } } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [hrEmpId, emp1Id, emp2Id] } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: [hrEmpId, emp1Id, emp2Id] } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: [hrEmpId, emp1Id, emp2Id] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [hrEmpId, emp1Id, emp2Id] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [hrEmpId, emp1Id, emp2Id] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [hrUserId, hrOtherUserId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, sa2UserId, hrUserId, hrOtherUserId, emp1UserId, emp2UserId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  async function cleanupPeriod(month: number, year: number) {
    await db.notification.deleteMany({ where: { userId: { in: [emp1UserId, emp2UserId, hrUserId] } } })
    await db.auditLog.deleteMany({
      where: {
        companyId: { in: [compAId, compBId] },
        entity: { in: ['PayrollRun', 'Payroll', 'FullAndFinalCase', 'FullAndFinalLineItem'] },
      },
    })
    await db.payrollAdjustment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: [compAId, compBId] } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: [compAId, compBId] }, month, year } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [hrEmpId, emp1Id, emp2Id] }, month, year } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] }, month, year } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] }, month, year } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employeeCompanyAssignment.updateMany({
      where: { employeeId: { in: [hrEmpId, emp1Id, emp2Id] } },
      data: { endedAt: null, isActive: true },
    })
    await db.employee.updateMany({
      where: { id: { in: [hrEmpId, emp1Id, emp2Id] } },
      data: { exitDate: null, status: 'ACTIVE' },
    })
  }

  async function prepareFnfCase(companyId: string, employeeId: string, exitDate: string) {
    const createRes = await settlementPOST(
      req('/api/payroll/settlement', 'POST', { companyId, employeeId, exitDate })
    )
    expect(createRes.status).toBe(201)
    const caseId = ((await createRes.json()) as { data: { id: string } }).data.id
    expect(
      (await computeSalaryPOST(req(`/api/payroll/settlement/${caseId}/compute-salary`, 'POST'), { params: Promise.resolve({ id: caseId }) })).status
    ).toBe(200)
    expect(
      (await settlementStatusPATCH(req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PREPARED }), { params: Promise.resolve({ id: caseId }) })).status
    ).toBe(200)
    return caseId
  }

  it('FIN-23 Order A (deterministic): generatePayrollRun holds period lock first, F&F APPROVED contends and is rejected (400)', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    emailSpy.mockClear()
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 4)
      await seedMonthAttendance(emp2Id, compAId, 2026, 4)
      await seedMonthAttendance(hrEmpId, compAId, 2026, 4)

      const caseId = await prepareFnfCase(compAId, emp1Id, '2026-04-15')
      const lockKey = periodLockKey(compAId, 2026, 4)
      const payrollAcquired = createDeferred()
      const releasePayroll = createDeferred()
      let fnfEnteredAfterLock = false
      let fnfSettled = false

      const hook = hookPeriodLock(lockKey, {
        onFirstAcquired: () => payrollAcquired.resolve(),
        waitBeforeFirstProceed: releasePayroll.promise,
        onSecondEnteredAfterLock: () => {
          fnfEnteredAfterLock = true
        },
      })

      let genPromise: Promise<Response> | undefined
      let appPromise: Promise<Response> | undefined
      let genRes!: Response
      let appRes!: Response
      try {
        genPromise = payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 4, year: 2026 }))
        await withWatchdog(payrollAcquired.promise, 5000, 'generatePayrollRun must acquire period lock first')

        appPromise = settlementStatusPATCH(
          req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
          { params: Promise.resolve({ id: caseId }) }
        ).finally(() => {
          fnfSettled = true
        })

        const contention = await waitForLockWaiter(lockKey, 6000)
        expect(contention.holders).toBeGreaterThanOrEqual(1)
        expect(contention.waiters).toBeGreaterThanOrEqual(1)
        expect(fnfSettled).toBe(false)
        expect(fnfEnteredAfterLock).toBe(false)

        releasePayroll.resolve()
        ;[genRes, appRes] = await withWatchdog(Promise.all([genPromise, appPromise]), 8000, 'Order A transactions must complete')
      } finally {
        releasePayroll.resolve()
        await Promise.allSettled([genPromise, appPromise].filter(Boolean))
        hook.restore()
      }

      expect(hook.getHitCount()).toBe(2)
      expect(fnfEnteredAfterLock).toBe(true)
      expect(genRes.status).toBe(200)
      expect(appRes.status).toBe(400)
      const appJson = (await appRes.json()) as { error: string }
      expect(appJson.error).toMatch(/Exit-month payroll overlaps this settlement/i)

      const genData = ((await genRes.json()) as { data: { id: string } }).data
      const emp1Line = await db.payrollLine.findUnique({
        where: { runId_employeeId: { runId: genData.id, employeeId: emp1Id } },
      })
      const fnfAfter = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(emp1Line).not.toBeNull()
      expect(emp1Line?.net.toFixed(2)).toBe('15000.00')
      // Status transaction rolled back cleanly on 400
      expect(fnfAfter.status).toBe(FULL_AND_FINAL_STATUS.PREPARED)
      expect(await db.auditLog.count({ where: { action: AUDIT_ACTIONS.FULL_AND_FINAL_APPROVE, entityId: caseId } })).toBe(0)

      // Retry of APPROVED must still reject deterministically with zero mutations
      const retryApp = await settlementStatusPATCH(
        req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(retryApp.status).toBe(400)
      expect(await db.auditLog.count({ where: { action: AUDIT_ACTIONS.FULL_AND_FINAL_APPROVE, entityId: caseId } })).toBe(0)
      expect(await db.payrollLine.count({ where: { runId: genData.id, employeeId: emp1Id } })).toBe(1)
    } finally {
      await cleanupPeriod(4, 2026)
    }
  })

  it('FIN-23 Order B (deterministic): F&F APPROVED holds period lock first, generatePayrollRun contends and excludes settled employee', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    emailSpy.mockClear()
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 3)
      await seedMonthAttendance(emp2Id, compAId, 2026, 3)
      await seedMonthAttendance(hrEmpId, compAId, 2026, 3)

      const caseId = await prepareFnfCase(compAId, emp1Id, '2026-03-15')
      const lockKey = periodLockKey(compAId, 2026, 3)
      const fnfAcquired = createDeferred()
      const releaseFnf = createDeferred()
      let payrollEnteredAfterLock = false
      let payrollSettled = false

      const hook = hookPeriodLock(lockKey, {
        onFirstAcquired: () => fnfAcquired.resolve(),
        waitBeforeFirstProceed: releaseFnf.promise,
        onSecondEnteredAfterLock: () => {
          payrollEnteredAfterLock = true
        },
      })

      let appPromise: Promise<Response> | undefined
      let genPromise: Promise<Response> | undefined
      let appRes!: Response
      let genRes!: Response
      try {
        appPromise = settlementStatusPATCH(
          req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
          { params: Promise.resolve({ id: caseId }) }
        )
        await withWatchdog(fnfAcquired.promise, 5000, 'F&F APPROVED must acquire period lock first')

        genPromise = payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 3, year: 2026 })).finally(() => {
          payrollSettled = true
        })

        const contention = await waitForLockWaiter(lockKey, 6000)
        expect(contention.holders).toBeGreaterThanOrEqual(1)
        expect(contention.waiters).toBeGreaterThanOrEqual(1)
        expect(payrollSettled).toBe(false)
        expect(payrollEnteredAfterLock).toBe(false)

        releaseFnf.resolve()
        ;[appRes, genRes] = await withWatchdog(Promise.all([appPromise, genPromise]), 8000, 'Order B transactions must complete')
      } finally {
        releaseFnf.resolve()
        await Promise.allSettled([appPromise, genPromise].filter(Boolean))
        hook.restore()
      }

      expect(hook.getHitCount()).toBe(2)
      expect(payrollEnteredAfterLock).toBe(true)
      expect(appRes.status).toBe(200)
      expect(genRes.status).toBe(200)

      const genJson = (await genRes.json()) as {
        data: { id: string; skipped: Array<{ employeeId: string; reason: string }> }
      }
      expect(genJson.data.skipped.some((s) => s.employeeId === emp1Id && /Full & Final/i.test(s.reason))).toBe(true)

      const fnfAfter = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(fnfAfter.status).toBe(FULL_AND_FINAL_STATUS.APPROVED)
      expect(fnfAfter.finalSalaryIncluded).toBe(true)
      expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: genJson.data.id, employeeId: emp1Id } } })).toBeNull()
      expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: genJson.data.id, employeeId: emp2Id } } })).not.toBeNull()

      // Idempotent retry of APPROVED creates no duplicate approve audit
      const approveAuditBefore = await db.auditLog.count({ where: { action: AUDIT_ACTIONS.FULL_AND_FINAL_APPROVE, entityId: caseId } })
      expect(approveAuditBefore).toBe(1)
      const retryApp = await settlementStatusPATCH(
        req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(retryApp.status).toBe(200)
      expect(await db.auditLog.count({ where: { action: AUDIT_ACTIONS.FULL_AND_FINAL_APPROVE, entityId: caseId } })).toBe(1)
    } finally {
      await cleanupPeriod(3, 2026)
    }
  })

  it('FIN-23 rollback releases advisory lock cleanly; independent companies & periods do not block each other', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 9)
      await seedMonthAttendance(emp2Id, compAId, 2026, 9)
      await seedMonthAttendance(emp2Id, compBId, 2026, 9)
      await seedMonthAttendance(emp1Id, compAId, 2026, 10)

      // 1. Rollback releases lock so waiter finishes cleanly
      const lockKey = periodLockKey(compAId, 2026, 9)
      const firstAcquired = createDeferred()
      const releaseFirst = createDeferred()
      let secondEntered = false

      const hook = hookPeriodLock(lockKey, {
        onFirstAcquired: () => firstAcquired.resolve(),
        waitBeforeFirstProceed: releaseFirst.promise,
        throwAfterFirstLock: new Error('INJECTED_ROLLBACK_FOR_LOCK_TEST'),
        onSecondEnteredAfterLock: () => {
          secondEntered = true
        },
      })

      let failPromise: Promise<Response> | undefined
      let okPromise: Promise<Response> | undefined
      let failRes!: Response
      let okRes!: Response
      try {
        failPromise = payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 9, year: 2026 }))
        await withWatchdog(firstAcquired.promise, 5000, 'first tx must acquire lock')

        okPromise = payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 9, year: 2026 }))
        await waitForLockWaiter(lockKey, 6000)
        expect(secondEntered).toBe(false)

        releaseFirst.resolve()
        ;[failRes, okRes] = await withWatchdog(Promise.all([failPromise, okPromise]), 8000, 'rollback + waiter completion')
      } finally {
        releaseFirst.resolve()
        await Promise.allSettled([failPromise, okPromise].filter(Boolean))
        hook.restore()
      }

      expect(failRes.status).toBe(500)
      expect(okRes.status).toBe(200)
      expect(secondEntered).toBe(true)
      expect(await db.payrollRun.count({ where: { companyId: compAId, month: 9, year: 2026 } })).toBe(1)

      // 2. Retry generatePayrollRun -> 409, zero duplicate runs/audits
      const dupGen = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 9, year: 2026 }))
      expect(dupGen.status).toBe(409)
      expect(await db.payrollRun.count({ where: { companyId: compAId, month: 9, year: 2026 } })).toBe(1)

      // 3. Independent company (compB 2026-09) and independent period (compA 2026-10) proceed WHILE compA 2026-09 is locked
      const holdDone = createDeferred()
      const holdAcquired = createDeferred()
      const holderPromise = db.$transaction(async (tx) => {
        await lockPayrollPeriod(tx, compAId, 2026, 9)
        holdAcquired.resolve()
        await holdDone.promise
      })

      try {
        await withWatchdog(holdAcquired.promise, 5000, 'holder must lock compA 2026-09')
        const [compBRes, octRes] = await withWatchdog(
          Promise.all([
            payrollPOST(req('/api/payroll', 'POST', { companyId: compBId, month: 9, year: 2026 })),
            payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 10, year: 2026 })),
          ]),
          6000,
          'independent company and period must NOT block on compA 2026-09 lock'
        )
        expect(compBRes.status).toBe(200)
        expect(octRes.status).toBe(200)
      } finally {
        holdDone.resolve()
        await holderPromise
      }
    } finally {
      await cleanupPeriod(9, 2026)
      await cleanupPeriod(10, 2026)
    }
  })

  it('FIN-23 legacy reverse overlap: standalone PAID first excludes salary, preserves manual items, requires overlap review, and keeps PAID immutable', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    emailSpy.mockClear()
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 2)

      // 1. Standalone legacy Payroll reaches PAID with NO PayrollRun
      const legacy = await db.payroll.create({
        data: {
          employeeId: emp1Id,
          month: 2,
          year: 2026,
          basic: new Prisma.Decimal('18000.00'),
          allowances: new Prisma.Decimal('12000.00'),
          deductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('30000.00'),
          status: PAYROLL_STATUS.DRAFT,
        },
      })
      expect((await payrollPATCH(req(`/api/payroll?id=${legacy.id}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)
      expect((await payrollPATCH(req(`/api/payroll?id=${legacy.id}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))).status).toBe(200)
      expect(
        (await payrollPATCH(req(`/api/payroll?id=${legacy.id}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-LEG-REV',
          email: saEmail,
          password,
        }))).status
      ).toBe(200)
      expect(await db.payrollRun.count({ where: { companyId: compAId, month: 2, year: 2026 } })).toBe(0)

      // 2. Create F&F, compute salary -> salary excluded automatically, overlapReviewRequired=true, overlapPayrollRunId=null
      const createRes = await settlementPOST(
        req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp1Id, exitDate: '2026-02-15' })
      )
      expect(createRes.status).toBe(201)
      const caseId = ((await createRes.json()) as { data: { id: string } }).data.id
      const compRes = await computeSalaryPOST(
        req(`/api/payroll/settlement/${caseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(compRes.status).toBe(200)
      const compData = ((await compRes.json()) as { data: { finalSalaryIncluded: boolean; overlapReviewRequired: boolean; overlapPayrollRunId: string | null; netPayable: string; finalNet: string } }).data
      expect(compData.finalSalaryIncluded).toBe(false)
      expect(compData.overlapReviewRequired).toBe(true)
      expect(compData.overlapPayrollRunId).toBeNull()
      expect(new Prisma.Decimal(compData.finalNet).greaterThan(0)).toBe(true)
      expect(compData.netPayable).toBe('0.00')

      // 3. Unrelated manual settlement component is preserved!
      const lineRes = await lineItemsPOST(
        req(`/api/payroll/settlement/${caseId}/line-items`, 'POST', {
          type: 'ADDITION',
          category: 'GRATUITY',
          label: 'Gratuity component',
          amount: '2500.00',
          reason: 'Statutory gratuity unrelated to monthly salary',
        }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(lineRes.status).toBe(201)
      const lineData = ((await lineRes.json()) as { data: { finalSalaryIncluded: boolean; netPayable: string } }).data
      expect(lineData.finalSalaryIncluded).toBe(false)
      expect(lineData.netPayable).toBe('2500.00')

      // 4. PREPARED succeeds, APPROVED blocked (400) until overlap review recorded
      expect((await settlementStatusPATCH(req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PREPARED }), { params: Promise.resolve({ id: caseId }) })).status).toBe(200)
      const unreviewedApp = await settlementStatusPATCH(
        req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(unreviewedApp.status).toBe(400)

      // 5. Record overlap review for legacy payroll (audited with legacyPayrollId, overlapPayrollRunId stays null)
      const revRes = await overlapReviewPOST(
        req(`/api/payroll/settlement/${caseId}/overlap-review`, 'POST', {
          note: 'Legacy payroll already paid February salary; only gratuity is settled here.',
        }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(revRes.status).toBe(200)
      const revAudit = await db.auditLog.findFirst({
        where: { action: AUDIT_ACTIONS.FULL_AND_FINAL_OVERLAP_REVIEW, entityId: caseId },
        orderBy: { createdAt: 'desc' },
      })
      expect(revAudit).not.toBeNull()
      expect(JSON.parse(revAudit?.meta ?? '{}')).toMatchObject({
        legacyPayrollId: legacy.id,
        legacyPayrollStatus: PAYROLL_STATUS.PAID,
      })

      // 6. Approve and pay -> ONLY ₹2,500.00 gratuity paid; salary remains excluded; legacy PAID untouched
      expect((await settlementStatusPATCH(req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }), { params: Promise.resolve({ id: caseId }) })).status).toBe(200)

      // Even if legacy row disappears after APPROVED, existing approved exclusion MUST stay false!
      const approvedRow = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(approvedRow.finalSalaryIncluded).toBe(false)
      expect(approvedRow.netPayable.toFixed(2)).toBe('2500.00')

      const paidRes = await settlementStatusPATCH(
        req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', {
          status: FULL_AND_FINAL_STATUS.PAID,
          email: saEmail,
          password,
          paymentNote: 'Gratuity only — salary paid via legacy payroll',
        }),
        { params: Promise.resolve({ id: caseId }) }
      )
      expect(paidRes.status).toBe(200)
      const paidCase = await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseId } })
      expect(paidCase.finalSalaryIncluded).toBe(false)
      expect(paidCase.netPayable.toFixed(2)).toBe('2500.00')
      expect((await db.payroll.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe(PAYROLL_STATUS.PAID)

      // PAID settlement remains immutable (400)
      expect(
        (await settlementStatusPATCH(
          req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PAID, email: saEmail, password }),
          { params: Promise.resolve({ id: caseId }) }
        )).status
      ).toBe(400)
    } finally {
      await cleanupPeriod(2, 2026)
    }
  })

  it('FIN-23 legacy payment appearing between F&F PREPARED and APPROVED blocks approval (400) and concurrent legacy <-> F&F both orders prevent double pay', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 1)

      // Sub-test 1: Legacy PAID appears between F&F PREPARED and APPROVED -> APPROVED blocked (400)
      const caseMidId = await prepareFnfCase(compAId, emp1Id, '2026-01-15')
      const midLegacy = await db.payroll.create({
        data: {
          employeeId: emp1Id,
          month: 1,
          year: 2026,
          basic: new Prisma.Decimal('18000.00'),
          allowances: new Prisma.Decimal('12000.00'),
          deductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('30000.00'),
          status: PAYROLL_STATUS.PAID,
          paidAt: new Date(),
        },
      })
      const blockedApp = await settlementStatusPATCH(
        req(`/api/payroll/settlement/${caseMidId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
        { params: Promise.resolve({ id: caseMidId }) }
      )
      expect(blockedApp.status).toBe(400)
      expect((await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseMidId } })).status).toBe(FULL_AND_FINAL_STATUS.PREPARED)

      // Clean up sub-test 1 rows before concurrent Order A/B on the same period
      await db.fullAndFinalCase.delete({ where: { id: caseMidId } })
      await db.payroll.delete({ where: { id: midLegacy.id } })
      await db.employeeCompanyAssignment.updateMany({ where: { employeeId: emp1Id }, data: { endedAt: null, isActive: true } })
      await db.employee.update({ where: { id: emp1Id }, data: { exitDate: null, status: 'ACTIVE' } })

      // Sub-test 2: Concurrent Legacy Order A (legacy holds lock first, F&F APPROVED contends)
      // Pre-create F&F case in PREPARED with endedAt=null to exercise pure lock-order protection
      // (normal POST /settlement sets endedAt which separately blocks transitionLegacyPayroll with MID_MONTH_EXIT 409).
      const caseA = await db.fullAndFinalCase.create({
        data: {
          companyId: compAId,
          employeeId: emp1Id,
          exitDate: new Date('2026-01-15T00:00:00.000Z'),
          status: FULL_AND_FINAL_STATUS.PREPARED,
          salaryMonth: 1,
          salaryYear: 2026,
          salaryComputedAt: new Date(),
          finalGross: new Prisma.Decimal('15000.00'),
          finalNet: new Prisma.Decimal('15000.00'),
          finalSalaryIncluded: true,
          netPayable: new Prisma.Decimal('15000.00'),
          totalAdditions: new Prisma.Decimal('15000.00'),
          createdById: saUserId,
          preparedById: saUserId,
        },
      })
      const legA = await db.payroll.create({
        data: {
          employeeId: emp1Id,
          month: 1,
          year: 2026,
          basic: new Prisma.Decimal('18000.00'),
          allowances: new Prisma.Decimal('12000.00'),
          deductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('30000.00'),
          status: PAYROLL_STATUS.PROCESSED,
        },
      })

      const lockKey = periodLockKey(compAId, 2026, 1)
      const legAcquired = createDeferred()
      const releaseLeg = createDeferred()
      let fnfEnteredA = false
      const hookA = hookPeriodLock(lockKey, {
        onFirstAcquired: () => legAcquired.resolve(),
        waitBeforeFirstProceed: releaseLeg.promise,
        onSecondEnteredAfterLock: () => {
          fnfEnteredA = true
        },
      })

      let pLeg: Promise<Response> | undefined
      let pApp: Promise<Response> | undefined
      let legResA!: Response
      let appResA!: Response
      try {
        pLeg = payrollPATCH(req(`/api/payroll?id=${legA.id}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-LEG-CONC-A',
          email: saEmail,
          password,
        }))
        await withWatchdog(legAcquired.promise, 5000, 'legacy payment must acquire lock first')
        pApp = settlementStatusPATCH(
          req(`/api/payroll/settlement/${caseA.id}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
          { params: Promise.resolve({ id: caseA.id }) }
        )
        await waitForLockWaiter(lockKey, 6000)
        expect(fnfEnteredA).toBe(false)

        releaseLeg.resolve()
        ;[legResA, appResA] = await withWatchdog(Promise.all([pLeg, pApp]), 8000, 'legacy Order A completion')
      } finally {
        releaseLeg.resolve()
        await Promise.allSettled([pLeg, pApp].filter(Boolean))
        hookA.restore()
      }

      expect(legResA.status).toBe(200)
      expect(appResA.status).toBe(400)
      expect(((await appResA.json()) as { error: string }).error).toMatch(/Exit-month payroll overlaps/i)
      expect((await db.payroll.findUniqueOrThrow({ where: { id: legA.id } })).status).toBe(PAYROLL_STATUS.PAID)
      expect((await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseA.id } })).status).toBe(FULL_AND_FINAL_STATUS.PREPARED)

      // Sub-test 3: Concurrent Legacy Order B (F&F APPROVED holds lock first while legacy PROCESSED already exists)
      // Because refreshOverlapState treats any standalone legacy Payroll (DRAFT/LOCKED/PROCESSED/PAID) as an overlap,
      // F&F APPROVED refuses to include salary (400, rolls back to PREPARED), then legacy wakes up and pays cleanly (200).
      // Zero double payment occurs.
      await db.fullAndFinalCase.delete({ where: { id: caseA.id } })
      await db.payroll.delete({ where: { id: legA.id } })

      const caseB = await db.fullAndFinalCase.create({
        data: {
          companyId: compAId,
          employeeId: emp1Id,
          exitDate: new Date('2026-01-15T00:00:00.000Z'),
          status: FULL_AND_FINAL_STATUS.PREPARED,
          salaryMonth: 1,
          salaryYear: 2026,
          salaryComputedAt: new Date(),
          finalGross: new Prisma.Decimal('15000.00'),
          finalNet: new Prisma.Decimal('15000.00'),
          finalSalaryIncluded: true,
          netPayable: new Prisma.Decimal('15000.00'),
          totalAdditions: new Prisma.Decimal('15000.00'),
          createdById: saUserId,
          preparedById: saUserId,
        },
      })
      const legB = await db.payroll.create({
        data: {
          employeeId: emp1Id,
          month: 1,
          year: 2026,
          basic: new Prisma.Decimal('18000.00'),
          allowances: new Prisma.Decimal('12000.00'),
          deductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('30000.00'),
          status: PAYROLL_STATUS.PROCESSED,
        },
      })

      const fnfAcquiredB = createDeferred()
      const releaseFnfB = createDeferred()
      let legEnteredB = false
      const hookB = hookPeriodLock(lockKey, {
        onFirstAcquired: () => fnfAcquiredB.resolve(),
        waitBeforeFirstProceed: releaseFnfB.promise,
        onSecondEnteredAfterLock: () => {
          legEnteredB = true
        },
      })

      let pAppB: Promise<Response> | undefined
      let pLegB: Promise<Response> | undefined
      let appResB!: Response
      let legResB!: Response
      try {
        pAppB = settlementStatusPATCH(
          req(`/api/payroll/settlement/${caseB.id}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }),
          { params: Promise.resolve({ id: caseB.id }) }
        )
        await withWatchdog(fnfAcquiredB.promise, 5000, 'F&F APPROVED must acquire lock first')
        pLegB = payrollPATCH(req(`/api/payroll?id=${legB.id}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-LEG-CONC-B',
          email: saEmail,
          password,
        }))
        await waitForLockWaiter(lockKey, 6000)
        expect(legEnteredB).toBe(false)

        releaseFnfB.resolve()
        ;[appResB, legResB] = await withWatchdog(Promise.all([pAppB, pLegB]), 8000, 'legacy Order B completion')
      } finally {
        releaseFnfB.resolve()
        await Promise.allSettled([pAppB, pLegB].filter(Boolean))
        hookB.restore()
      }

      expect(legEnteredB).toBe(true)
      expect(appResB.status).toBe(400)
      expect(((await appResB.json()) as { error: string }).error).toMatch(/Exit-month payroll overlaps/i)
      expect(legResB.status).toBe(200)
      expect((await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseB.id } })).status).toBe(FULL_AND_FINAL_STATUS.PREPARED)
      expect((await db.payroll.findUniqueOrThrow({ where: { id: legB.id } })).status).toBe(PAYROLL_STATUS.PAID)

      // Sub-test 4: Already-APPROVED F&F (finalSalaryIncluded: true) vs concurrent legacy PROCESSED -> PAID:
      // BOTH fail closed under lock (F&F PAID -> 400 overlap; legacy PAID -> 409 already covered by APPROVED F&F).
      await db.fullAndFinalCase.update({
        where: { id: caseB.id },
        data: { status: FULL_AND_FINAL_STATUS.APPROVED, approvedAt: new Date(), approvedById: sa2UserId },
      })
      await db.payroll.update({
        where: { id: legB.id },
        data: { status: PAYROLL_STATUS.PROCESSED, paidAt: null },
      })

      const fnfAcquiredC = createDeferred()
      const releaseFnfC = createDeferred()
      let legEnteredC = false
      const hookC = hookPeriodLock(lockKey, {
        onFirstAcquired: () => fnfAcquiredC.resolve(),
        waitBeforeFirstProceed: releaseFnfC.promise,
        onSecondEnteredAfterLock: () => {
          legEnteredC = true
        },
      })

      let pPaidC: Promise<Response> | undefined
      let pLegC: Promise<Response> | undefined
      let paidResC!: Response
      let legResC!: Response
      try {
        pPaidC = settlementStatusPATCH(
          req(`/api/payroll/settlement/${caseB.id}/status`, 'PATCH', {
            status: FULL_AND_FINAL_STATUS.PAID,
            email: saEmail,
            password,
          }),
          { params: Promise.resolve({ id: caseB.id }) }
        )
        await withWatchdog(fnfAcquiredC.promise, 5000, 'F&F PAID must acquire lock first')
        pLegC = payrollPATCH(req(`/api/payroll?id=${legB.id}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-LEG-CONC-C',
          email: saEmail,
          password,
        }))
        await waitForLockWaiter(lockKey, 6000)
        expect(legEnteredC).toBe(false)

        releaseFnfC.resolve()
        ;[paidResC, legResC] = await withWatchdog(Promise.all([pPaidC, pLegC]), 8000, 'fail-closed both directions completion')
      } finally {
        releaseFnfC.resolve()
        await Promise.allSettled([pPaidC, pLegC].filter(Boolean))
        hookC.restore()
      }

      expect(legEnteredC).toBe(true)
      expect(paidResC.status).toBe(400)
      expect(legResC.status).toBe(409)
      expect(((await legResC.json()) as { error: string }).error).toMatch(/already covered by an APPROVED Full & Final settlement/i)
      expect((await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: caseB.id } })).status).toBe(FULL_AND_FINAL_STATUS.APPROVED)
      expect((await db.payroll.findUniqueOrThrow({ where: { id: legB.id } })).status).toBe(PAYROLL_STATUS.PROCESSED)
    } finally {
      await cleanupPeriod(1, 2026)
    }
  })

  it('FIN-23 shared employees, canonical mirror vs ambiguous legacy ownership, and unrelated company/month isolation', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    try {
      await seedMonthAttendance(emp2Id, compAId, 2025, 12)
      await seedMonthAttendance(emp2Id, compBId, 2025, 12)
      await seedMonthAttendance(emp1Id, compAId, 2025, 12)

      // 1. Standalone legacy Payroll for shared employee (active in BOTH compA & compB, NO PayrollRun) -> 409 fail closed!
      const ambLegacy = await db.payroll.create({
        data: {
          employeeId: emp2Id,
          month: 12,
          year: 2025,
          basic: new Prisma.Decimal('18000.00'),
          allowances: new Prisma.Decimal('12000.00'),
          deductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('30000.00'),
          status: PAYROLL_STATUS.PAID,
        },
      })

      const emp2CreateRes = await settlementPOST(
        req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp2Id, exitDate: '2025-12-15' })
      )
      expect(emp2CreateRes.status).toBe(201)
      const emp2CaseId = ((await emp2CreateRes.json()) as { data: { id: string } }).data.id

      const ambCompute = await computeSalaryPOST(
        req(`/api/payroll/settlement/${emp2CaseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: emp2CaseId }) }
      )
      expect(ambCompute.status).toBe(409)
      expect(((await ambCompute.json()) as { error: string }).error).toMatch(/Ambiguous legacy payroll ownership/i)
      expect((await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: emp2CaseId } })).salaryComputedAt).toBeNull()

      // 2. Divergent canonical PayrollRun in compB (DRAFT) vs legacy PAID -> STILL 409 ambiguous!
      const compBRun = await db.payrollRun.create({
        data: {
          companyId: compBId,
          month: 12,
          year: 2025,
          status: PAYROLL_STATUS.DRAFT,
          totalGross: new Prisma.Decimal('30000.00'),
          totalNet: new Prisma.Decimal('30000.00'),
          lines: {
            create: [{
              employeeId: emp2Id,
              gross: new Prisma.Decimal('30000.00'),
              deductions: new Prisma.Decimal('0.00'),
              statutory: new Prisma.Decimal('0.00'),
              tds: new Prisma.Decimal('0.00'),
              net: new Prisma.Decimal('30000.00'),
              daysPaid: new Prisma.Decimal('30.00'),
              lopDays: new Prisma.Decimal('0.00'),
            }],
          },
        },
      })
      const divCompute = await computeSalaryPOST(
        req(`/api/payroll/settlement/${emp2CaseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: emp2CaseId }) }
      )
      expect(divCompute.status).toBe(409)
      expect(((await divCompute.json()) as { error: string }).error).toMatch(/Ambiguous legacy payroll ownership/i)

      // 3. Exact canonical PayrollRun mirror in compB (same status, gross, deductions, net) -> compA F&F includes compA salary cleanly!
      await db.payroll.update({
        where: { id: ambLegacy.id },
        data: { status: PAYROLL_STATUS.DRAFT },
      })
      const mirrorCompute = await computeSalaryPOST(
        req(`/api/payroll/settlement/${emp2CaseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: emp2CaseId }) }
      )
      expect(mirrorCompute.status).toBe(200)
      const mirrorData = ((await mirrorCompute.json()) as { data: { finalSalaryIncluded: boolean; overlapReviewRequired: boolean } }).data
      expect(mirrorData.finalSalaryIncluded).toBe(true)
      expect(mirrorData.overlapReviewRequired).toBe(false)

      // 4. Canonical PayrollRun in compA WITH legacy mirror -> overlapPayrollRunId === run.id (no double count)
      const compARun = await db.payrollRun.create({
        data: {
          companyId: compAId,
          month: 12,
          year: 2025,
          status: PAYROLL_STATUS.DRAFT,
        },
      })
      const canonCompute = await computeSalaryPOST(
        req(`/api/payroll/settlement/${emp2CaseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: emp2CaseId }) }
      )
      expect(canonCompute.status).toBe(200)
      const canonData = ((await canonCompute.json()) as { data: { finalSalaryIncluded: boolean; overlapReviewRequired: boolean; overlapPayrollRunId: string | null } }).data
      expect(canonData.finalSalaryIncluded).toBe(false)
      expect(canonData.overlapReviewRequired).toBe(true)
      expect(canonData.overlapPayrollRunId).toBe(compARun.id)
      expect(compBRun.id).not.toBe(compARun.id)

      // 5. Unrelated month legacy Payroll (2025-11) does NOT affect 2025-12 settlement for emp1
      await db.payroll.create({
        data: {
          employeeId: emp1Id,
          month: 11,
          year: 2025,
          basic: new Prisma.Decimal('18000.00'),
          allowances: new Prisma.Decimal('12000.00'),
          deductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('30000.00'),
          status: PAYROLL_STATUS.PAID,
        },
      })
      await db.payrollRun.delete({ where: { id: compARun.id } })
      const emp1CreateRes = await settlementPOST(
        req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: emp1Id, exitDate: '2025-12-15' })
      )
      const emp1CaseId = ((await emp1CreateRes.json()) as { data: { id: string } }).data.id
      const unrelatedCompute = await computeSalaryPOST(
        req(`/api/payroll/settlement/${emp1CaseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: emp1CaseId }) }
      )
      expect(unrelatedCompute.status).toBe(200)
      expect(((await unrelatedCompute.json()) as { data: { finalSalaryIncluded: boolean; overlapReviewRequired: boolean } }).data).toMatchObject({
        finalSalaryIncluded: true,
        overlapReviewRequired: false,
      })

      // 6. Shared employee exited compB BEFORE compA's exit month -> unambiguously compA standalone legacy overlap
      await db.payrollLine.deleteMany({ where: { runId: compBRun.id } })
      await db.payrollRun.delete({ where: { id: compBRun.id } })
      await db.employeeCompanyAssignment.update({
        where: { employeeId_companyId: { employeeId: emp2Id, companyId: compBId } },
        data: { endedAt: new Date('2025-11-30T00:00:00.000Z'), isActive: false },
      })
      await db.payroll.update({
        where: { id: ambLegacy.id },
        data: { status: PAYROLL_STATUS.PAID },
      })
      const histCompute = await computeSalaryPOST(
        req(`/api/payroll/settlement/${emp2CaseId}/compute-salary`, 'POST'),
        { params: Promise.resolve({ id: emp2CaseId }) }
      )
      expect(histCompute.status).toBe(200)
      expect(((await histCompute.json()) as { data: { finalSalaryIncluded: boolean; overlapReviewRequired: boolean; overlapPayrollRunId: string | null } }).data).toMatchObject({
        finalSalaryIncluded: false,
        overlapReviewRequired: true,
        overlapPayrollRunId: null,
      })
    } finally {
      await db.payroll.deleteMany({ where: { employeeId: emp1Id, month: 11, year: 2025 } })
      await cleanupPeriod(12, 2025)
    }
  })

  it('FIN-23: F&F APPROVED wins first excludes employee from generatePayrollRun and blocks legacy Payroll payment (409)', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 7)
      await seedMonthAttendance(emp2Id, compAId, 2026, 7)
      await seedMonthAttendance(hrEmpId, compAId, 2026, 7)

      const caseId = await prepareFnfCase(compAId, emp1Id, '2026-07-15')
      expect((await settlementStatusPATCH(req(`/api/payroll/settlement/${caseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.APPROVED }), { params: Promise.resolve({ id: caseId }) })).status).toBe(200)

      // Now generatePayrollRun runs -> emp1 MUST be excluded!
      const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 7, year: 2026 }))
      expect(genRes.status).toBe(200)
      const runId = ((await genRes.json()) as { data: { id: string } }).data.id
      expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId, employeeId: emp1Id } } })).toBeNull()
      expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId, employeeId: emp2Id } } })).not.toBeNull()

      // Individual legacy Payroll payment attempt for emp1 MUST be rejected (409)
      const emp1Legacy = await db.payroll.create({
        data: {
          employeeId: emp1Id,
          month: 7,
          year: 2026,
          basic: new Prisma.Decimal('9000.00'),
          allowances: new Prisma.Decimal('6000.00'),
          deductions: new Prisma.Decimal('0.00'),
          netPay: new Prisma.Decimal('15000.00'),
          status: PAYROLL_STATUS.PROCESSED,
        },
      })
      const legacyPayRes = await payrollPATCH(
        req(`/api/payroll?id=${emp1Legacy.id}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-DUP-FNF',
          email: saEmail,
          password,
        })
      )
      expect(legacyPayRes.status).toBe(409)
      expect((await db.payroll.findUniqueOrThrow({ where: { id: emp1Legacy.id } })).status).toBe(PAYROLL_STATUS.PROCESSED)
    } finally {
      await cleanupPeriod(7, 2026)
    }
  })

  it('FIN-23: stale freshLines fix — deleted settled employee never gets legacy PAID sync, notification, or email', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    emailSpy.mockClear()
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 5)
      await seedMonthAttendance(emp2Id, compAId, 2026, 5)
      await seedMonthAttendance(hrEmpId, compAId, 2026, 5)

      const emp1Adj = await db.payrollAdjustment.create({
        data: {
          companyId: compAId,
          employeeId: emp1Id,
          type: 'ADDITION',
          amount: new Prisma.Decimal('500.00'),
          reason: 'Should release when F&F excludes emp1',
          status: 'PENDING',
          targetMonth: 5,
          targetYear: 2026,
        },
      })

      const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 5, year: 2026 }))
      expect(genRes.status).toBe(200)
      const runId = ((await genRes.json()) as { data: { id: string } }).data.id
      expect((await db.payrollAdjustment.findUniqueOrThrow({ where: { id: emp1Adj.id } })).status).toBe('APPLIED')

      expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)

      await db.fullAndFinalCase.create({
        data: {
          companyId: compAId,
          employeeId: emp1Id,
          exitDate: new Date('2026-05-15T00:00:00.000Z'),
          status: FULL_AND_FINAL_STATUS.APPROVED,
          salaryMonth: 5,
          salaryYear: 2026,
          finalSalaryIncluded: true,
          finalGross: new Prisma.Decimal('15000.00'),
          finalNet: new Prisma.Decimal('15000.00'),
          createdById: saUserId,
          preparedById: saUserId,
          approvedById: sa2UserId,
        },
      })

      const procRes = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))
      expect(procRes.status).toBe(200)

      expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId, employeeId: emp1Id } } })).toBeNull()
      const emp1LegacyAfterProc = await db.payroll.findUniqueOrThrow({
        where: { employeeId_month_year: { employeeId: emp1Id, month: 5, year: 2026 } },
      })
      expect(emp1LegacyAfterProc.status).toBe(PAYROLL_STATUS.LOCKED)

      const releasedAdj = await db.payrollAdjustment.findUniqueOrThrow({ where: { id: emp1Adj.id } })
      expect(releasedAdj.status).toBe('PENDING')
      expect(releasedAdj.appliedRunId).toBeNull()

      currentAuthUser = { id: sa2UserId, role: ROLES.SUPER_ADMIN, employeeId: null }
      const paidRes = await payrollPATCH(
        req(`/api/payroll?runId=${runId}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-FIN23-PAID',
          email: sa2Email,
          password,
        })
      )
      expect(paidRes.status).toBe(200)

      expect(await db.notification.findMany({ where: { userId: emp1UserId } })).toHaveLength(0)
      expect(emailSpy.mock.calls.filter((call) => call[0] === `f23_e1_${suffix}@unihr.test`)).toHaveLength(0)
      expect(await db.notification.findMany({ where: { userId: emp2UserId } })).toHaveLength(1)
    } finally {
      await cleanupPeriod(5, 2026)
    }
  })

  it('FIN-23: all-excluded LOCKED -> PROCESSED edge case zeros totals and sends zero notifications/emails', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    emailSpy.mockClear()
    try {
      await seedMonthAttendance(emp1Id, compAId, 2026, 8)
      await seedMonthAttendance(emp2Id, compAId, 2026, 8)
      await seedMonthAttendance(hrEmpId, compAId, 2026, 8)

      const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 8, year: 2026 }))
      expect(genRes.status).toBe(200)
      const runId = ((await genRes.json()) as { data: { id: string } }).data.id
      expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)

      for (const empId of [emp1Id, emp2Id, hrEmpId]) {
        await db.fullAndFinalCase.create({
          data: {
            companyId: compAId,
            employeeId: empId,
            exitDate: new Date('2026-08-15T00:00:00.000Z'),
            status: FULL_AND_FINAL_STATUS.APPROVED,
            salaryMonth: 8,
            salaryYear: 2026,
            finalSalaryIncluded: true,
            finalGross: new Prisma.Decimal('15000.00'),
            finalNet: new Prisma.Decimal('15000.00'),
            createdById: saUserId,
            preparedById: saUserId,
            approvedById: sa2UserId,
          },
        })
      }

      const procRes = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))
      expect(procRes.status).toBe(200)
      const runAfter = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
      expect(runAfter.totalGross.toFixed(2)).toBe('0.00')
      expect(runAfter.totalNet.toFixed(2)).toBe('0.00')
      expect(await db.payrollLine.count({ where: { runId } })).toBe(0)

      currentAuthUser = { id: sa2UserId, role: ROLES.SUPER_ADMIN, employeeId: null }
      const paidRes = await payrollPATCH(
        req(`/api/payroll?runId=${runId}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-FIN23-EMPTY',
          email: sa2Email,
          password,
        })
      )
      expect(paidRes.status).toBe(200)
      expect(await db.notification.count({ where: { userId: { in: [emp1UserId, emp2UserId, hrUserId] } } })).toBe(0)
      expect(emailSpy).not.toHaveBeenCalled()
    } finally {
      await cleanupPeriod(8, 2026)
    }
  })

  it('FIN-22: HR self-create & self-prepare (incl. shared-company and idempotent PREPARED) return 403 with zero mutations', async () => {
    try {
      currentAuthUser = { id: hrUserId, role: ROLES.HR, employeeId: hrEmpId }
      expect(
        (await settlementPOST(req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: hrEmpId, exitDate: '2026-06-15' }))).status
      ).toBe(403)
      expect(
        (await settlementPOST(req('/api/payroll/settlement', 'POST', { companyId: compBId, employeeId: hrEmpId, exitDate: '2026-06-15' }))).status
      ).toBe(403)
      expect(await db.fullAndFinalCase.count({ where: { employeeId: hrEmpId } })).toBe(0)
      expect((await db.employee.findUniqueOrThrow({ where: { id: hrEmpId } })).exitDate).toBeNull()

      await seedMonthAttendance(hrEmpId, compAId, 2026, 6)
      currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
      const saCreate = await settlementPOST(
        req('/api/payroll/settlement', 'POST', { companyId: compAId, employeeId: hrEmpId, exitDate: '2026-06-15' })
      )
      expect(saCreate.status).toBe(201)
      const hrCaseId = ((await saCreate.json()) as { data: { id: string } }).data.id
      expect((await computeSalaryPOST(req(`/api/payroll/settlement/${hrCaseId}/compute-salary`, 'POST'), { params: Promise.resolve({ id: hrCaseId }) })).status).toBe(200)

      currentAuthUser = { id: hrUserId, role: ROLES.HR, employeeId: hrEmpId }
      expect(
        (await settlementStatusPATCH(req(`/api/payroll/settlement/${hrCaseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PREPARED }), { params: Promise.resolve({ id: hrCaseId }) })).status
      ).toBe(403)
      expect((await db.fullAndFinalCase.findUniqueOrThrow({ where: { id: hrCaseId } })).status).toBe(FULL_AND_FINAL_STATUS.DRAFT)

      currentAuthUser = { id: hrOtherUserId, role: ROLES.HR, employeeId: null }
      expect(
        (await settlementStatusPATCH(req(`/api/payroll/settlement/${hrCaseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PREPARED }), { params: Promise.resolve({ id: hrCaseId }) })).status
      ).toBe(200)

      currentAuthUser = { id: hrUserId, role: ROLES.HR, employeeId: hrEmpId }
      expect(
        (await settlementStatusPATCH(req(`/api/payroll/settlement/${hrCaseId}/status`, 'PATCH', { status: FULL_AND_FINAL_STATUS.PREPARED }), { params: Promise.resolve({ id: hrCaseId }) })).status
      ).toBe(403)
    } finally {
      await cleanupPeriod(6, 2026)
    }
  })
})
