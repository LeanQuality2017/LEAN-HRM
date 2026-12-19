import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as resolveExceptionPOST } from '@/app/api/payroll/[id]/exceptions/route'
import { PATCH as reviewRegularisationPATCH } from '@/app/api/attendance/regularisation/[id]/route'
import { recalculateDraftEmployeeLine } from '@/lib/payroll/recalculate-draft'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function seedMonthAttendance(
  employeeId: string,
  companyId: string,
  year: number,
  month: number,
  skipDays: number[] = []
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    if (skipDays.includes(d)) continue
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    const isSun = dt.getUTCDay() === 0
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: isSun ? 'WEEKOFF' : 'PRESENT',
      isLop: false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

async function assertTotalsMatchSqlSum(runId: string) {
  const run = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
  const rows = (await db.$queryRawUnsafe(
    `SELECT COALESCE(SUM(gross), 0) AS g, COALESCE(SUM(deductions), 0) AS d, COALESCE(SUM(statutory), 0) AS s, COALESCE(SUM(net), 0) AS n FROM "PayrollLine" WHERE "runId" = $1`,
    runId
  )) as Array<{ g: Prisma.Decimal; d: Prisma.Decimal; s: Prisma.Decimal; n: Prisma.Decimal }>
  expect(run.totalGross.toFixed(2)).toBe(new Prisma.Decimal(rows[0].g.toString()).toFixed(2))
  expect(run.totalDeductions.toFixed(2)).toBe(new Prisma.Decimal(rows[0].d.toString()).toFixed(2))
  expect(run.totalStatutory.toFixed(2)).toBe(new Prisma.Decimal(rows[0].s.toString()).toFixed(2))
  expect(run.totalNet.toFixed(2)).toBe(new Prisma.Decimal(rows[0].n.toString()).toFixed(2))
}

describe('Concurrent Payroll Locking & Serialization (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compId = `cp_comp_${suffix}`
  const shiftId = `cp_shf_${suffix}`
  const saUserId = `cp_sa_${suffix}`
  const saEmail = `cp_sa_${suffix}@unihr.test`
  const saPassword = `CpPass_${suffix}!9`
  const sa2UserId = `cp_sa2_${suffix}`
  const sa2Email = `cp_sa2_${suffix}@unihr.test`
  const sa2Password = `CpPass2_${suffix}!9`
  const emp1UserId = `cp_u1_${suffix}`
  const emp2UserId = `cp_u2_${suffix}`
  const emp1Id = `cp_e1_${suffix}`
  const emp2Id = `cp_e2_${suffix}`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.create({
      data: {
        id: compId,
        name: `Concurrency Co ${suffix}`,
        code: `CPC${suffix}`,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })

    await db.companyPayRule.create({
      data: {
        companyId: compId,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: new Prisma.Decimal('0.00'),
        timezone: 'Asia/Kolkata',
      },
    })

    await db.shift.create({
      data: {
        id: shiftId,
        companyId: compId,
        name: 'General',
        startTime: '09:00',
        endTime: '18:00',
        graceMinutes: 15,
        isDefault: true,
      },
    })

    await db.user.createMany({
      data: [
        {
          id: saUserId,
          email: saEmail,
          passwordHash: hashPassword(saPassword),
          name: 'CP Super Admin',
          role: 'SUPER_ADMIN',
          isActive: true,
        },
        {
          id: sa2UserId,
          email: sa2Email,
          passwordHash: hashPassword(sa2Password),
          name: 'CP Super Admin 2',
          role: 'SUPER_ADMIN',
          isActive: true,
        },
        {
          id: emp1UserId,
          email: `cp_e1_${suffix}@unihr.test`,
          passwordHash: 'dummy',
          name: 'CP Emp 1',
          role: 'EMPLOYEE',
          isActive: true,
        },
        {
          id: emp2UserId,
          email: `cp_e2_${suffix}@unihr.test`,
          passwordHash: 'dummy',
          name: 'CP Emp 2',
          role: 'EMPLOYEE',
          isActive: true,
        },
      ],
    })

    for (const [id, userId, code] of [
      [emp1Id, emp1UserId, `CPE1_${suffix}`],
      [emp2Id, emp2UserId, `CPE2_${suffix}`],
    ] as const) {
      await db.employee.create({
        data: {
          id,
          userId,
          employeeCode: code,
          status: 'ACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          baseSalary: new Prisma.Decimal('30000.00'),
          assignments: { create: { companyId: compId, isPrimary: true } },
          statutoryProfile: {
            create: {
              tdsRegime: 'NEW',
              pfApplicable: false,
              esiApplicable: false,
              ptState: '',
            },
          },
          salaryStructures: {
            create: {
              effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
              components: {
                create: [
                  { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00'), isTaxable: true, isStatutory: true },
                  { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('12000.00'), isTaxable: true, isStatutory: false },
                ],
              },
            },
          },
        },
      })
    }

    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
  })

  afterAll(async () => {
    await db.notification.deleteMany({ where: { userId: { in: [saUserId, sa2UserId, emp1UserId, emp2UserId] } } })
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, sa2UserId] } } })
    await db.attendanceRegularisation.deleteMany({ where: { companyId: compId } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: compId } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compId } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: compId } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.payrollRun.deleteMany({ where: { companyId: compId } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: [emp1Id, emp2Id] } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: { in: [emp1Id, emp2Id] } } })
    await db.shift.deleteMany({ where: { companyId: compId } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, sa2UserId, emp1UserId, emp2UserId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: compId } })
    await db.company.deleteMany({ where: { id: compId } })
    await db.$disconnect()
  })

  async function cleanupPeriod(runId: string, year: number, month: number) {
    await db.attendanceRegularisation.deleteMany({ where: { companyId: compId } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: compId } })
    await db.payrollLine.deleteMany({ where: { runId } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] }, month, year } })
    await db.payrollRun.deleteMany({ where: { id: runId } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compId, month, year } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
  }

  it('1. Admin A locks payroll while Admin B marks LOP concurrently — never mutates a LOCKED PayrollLine', async () => {
    for (const month of [1, 2, 3]) {
      await seedMonthAttendance(emp1Id, compId, 2026, month, [8])
      await seedMonthAttendance(emp2Id, compId, 2026, month)

      const createRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compId, month, year: 2026 }))
      expect(createRes.status).toBe(200)
      const runId = (await createRes.json()).data.id as string

      const dateStr = `2026-${String(month).padStart(2, '0')}-08`
      const [lockRes, exRes] = await Promise.all([
        payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'LOCKED' })),
        resolveExceptionPOST(
          req(`/api/payroll/${runId}/exceptions`, 'POST', {
            employeeId: emp1Id,
            date: dateStr,
            action: 'MARK_LOP',
            reason: 'Concurrent lock vs LOP',
          }),
          { params: Promise.resolve({ id: runId }) }
        ),
      ])

      expect(lockRes.status).toBe(200)
      expect(exRes.status).toBe(200)
      const exJson = (await exRes.json()) as { recalculated: boolean }

      const run = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
      const line1 = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp1Id } } })
      expect(run.status).toBe('LOCKED')
      await assertTotalsMatchSqlSum(runId)

      if (exJson.recalculated) {
        // Exception ran and committed BEFORE LOCKED acquired row lock -> locked snapshot reflects 1.00 LOP
        expect(line1.lopDays.toFixed(2)).toBe('1.00')
        expect(line1.gross.toFixed(2)).toBe('29400.00')
        expect(run.totalGross.toFixed(2)).toBe('59400.00')
      } else {
        // LOCKED acquired row lock FIRST -> exception saw LOCKED and MUST NOT mutate PayrollLine or run totals
        expect(line1.lopDays.toFixed(2)).toBe('0.00')
        expect(line1.gross.toFixed(2)).toBe('30000.00')
        expect(run.totalGross.toFixed(2)).toBe('60000.00')
      }

      await cleanupPeriod(runId, 2026, month)
    }
  })

  it('2. Two admins resolve exceptions simultaneously on DRAFT — totals match SQL SUM and adjustments are not duplicated', async () => {
    await seedMonthAttendance(emp1Id, compId, 2026, 4, [8])
    await seedMonthAttendance(emp2Id, compId, 2026, 4, [9])

    const adj = await db.payrollAdjustment.create({
      data: {
        companyId: compId,
        employeeId: emp1Id,
        type: 'ADDITION',
        amount: new Prisma.Decimal('1000.00'),
        reason: 'Concurrent test adjustment',
        status: 'PENDING',
        targetMonth: 4,
        targetYear: 2026,
      },
    })

    const createRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compId, month: 4, year: 2026 }))
    expect(createRes.status).toBe(200)
    const runId = (await createRes.json()).data.id as string

    const [res1, res2] = await Promise.all([
      resolveExceptionPOST(
        req(`/api/payroll/${runId}/exceptions`, 'POST', {
          employeeId: emp1Id,
          date: '2026-04-08',
          action: 'MARK_LOP',
          reason: 'Emp1 LOP',
        }),
        { params: Promise.resolve({ id: runId }) }
      ),
      resolveExceptionPOST(
        req(`/api/payroll/${runId}/exceptions`, 'POST', {
          employeeId: emp2Id,
          date: '2026-04-09',
          action: 'REGULARIZE_HALF_DAY',
          reason: 'Emp2 Half Day',
        }),
        { params: Promise.resolve({ id: runId }) }
      ),
    ])

    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)

    const line1 = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp1Id } } })
    const line2 = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp2Id } } })
    expect(line1.lopDays.toFixed(2)).toBe('1.00')
    expect(line1.gross.toFixed(2)).toBe('30400.00') // 30000 - 600 + 1000
    expect(line2.lopDays.toFixed(2)).toBe('0.50')
    expect(line2.gross.toFixed(2)).toBe('29700.00') // 30000 - 300

    await assertTotalsMatchSqlSum(runId)

    const adjRows = await db.payrollAdjustment.findMany({ where: { appliedRunId: runId } })
    expect(adjRows).toHaveLength(1)
    expect(adjRows[0].id).toBe(adj.id)

    await cleanupPeriod(runId, 2026, 4)
  })

  it('3. Concurrent regularisation approval and LOCKED -> PROCESSED serialize cleanly with zero inconsistent state', async () => {
    for (const month of [5, 6]) {
      await seedMonthAttendance(emp1Id, compId, 2026, month)
      await seedMonthAttendance(emp2Id, compId, 2026, month)

      // Mark day 12 ABSENT so regularising it to PRESENT changes LOP 1 -> 0
      const targetDate = new Date(Date.UTC(2026, month - 1, 12, 0, 0, 0, 0))
      await db.attendance.update({
        where: { employeeId_companyId_date: { employeeId: emp1Id, companyId: compId, date: targetDate } },
        data: { status: 'ABSENT', isLop: true },
      })

      const createRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compId, month, year: 2026 }))
      expect(createRes.status).toBe(200)
      const runId = (await createRes.json()).data.id as string
      expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)

      const reg = await db.attendanceRegularisation.create({
        data: {
          employeeId: emp1Id,
          companyId: compId,
          date: targetDate,
          requestedStatus: 'PRESENT',
          requestedCheckIn: new Date(Date.UTC(2026, month - 1, 12, 3, 30, 0, 0)), // 09:00 IST
          requestedCheckOut: new Date(Date.UTC(2026, month - 1, 12, 12, 30, 0, 0)), // 18:00 IST
          reason: 'Concurrent regularisation test',
          status: 'PENDING',
        },
      })

      // Regularisation on a LOCKED month is blocked by assertAttendanceNotLocked (409).
      // Also run concurrently against LOCKED -> PROCESSED to confirm strict serialization.
      const [regRes, procRes] = await Promise.all([
        reviewRegularisationPATCH(
          req(`/api/attendance/regularisation/${reg.id}`, 'PATCH', { action: 'APPROVE' }),
          { params: Promise.resolve({ id: reg.id }) }
        ),
        payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'PROCESSED' })),
      ])

      // Regularisation must always be rejected with 409 because month is LOCKED or PROCESSED
      expect(regRes.status).toBe(409)
      expect(procRes.status).toBe(200)

      const attAfter = await db.attendance.findUniqueOrThrow({
        where: { employeeId_companyId_date: { employeeId: emp1Id, companyId: compId, date: targetDate } },
      })
      expect(attAfter.status).toBe('ABSENT')
      expect(attAfter.isLop).toBe(true)

      const runAfter = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
      expect(runAfter.status).toBe('PROCESSED')
      await assertTotalsMatchSqlSum(runId)

      await cleanupPeriod(runId, 2026, month)
    }
  })

  it('4. Concurrent PAID transition and exception resolution, plus stale status call to recalculateDraftEmployeeLine', async () => {
    await seedMonthAttendance(emp1Id, compId, 2026, 7)
    await seedMonthAttendance(emp2Id, compId, 2026, 7)

    const createRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compId, month: 7, year: 2026 }))
    expect(createRes.status).toBe(200)
    const runId = (await createRes.json()).data.id as string
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'PROCESSED' }))).status).toBe(200)

    const lineBefore = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp1Id } } })

    // Use a second Super Admin to satisfy separation of duties for PAID finalization
    currentAuthUser = { id: sa2UserId, role: 'SUPER_ADMIN', employeeId: null }
    const [paidRes, exRes] = await Promise.all([
      payrollPATCH(
        req(`/api/payroll?runId=${runId}`, 'PATCH', {
          status: 'PAID',
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-CONC-001',
          email: sa2Email,
          password: sa2Password,
        })
      ),
      resolveExceptionPOST(
        req(`/api/payroll/${runId}/exceptions`, 'POST', {
          employeeId: emp1Id,
          date: '2026-07-10',
          action: 'MARK_LOP',
          reason: 'Should fail on PROCESSED/PAID',
        }),
        { params: Promise.resolve({ id: runId }) }
      ),
    ])
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }

    expect(paidRes.status).toBe(200)
    expect([400, 409]).toContain(exRes.status)

    const lineAfter = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp1Id } } })
    expect(lineAfter.gross.toFixed(2)).toBe(lineBefore.gross.toFixed(2))
    expect(lineAfter.net.toFixed(2)).toBe(lineBefore.net.toFixed(2))
    expect(lineAfter.lopDays.toFixed(2)).toBe(lineBefore.lopDays.toFixed(2))
    await assertTotalsMatchSqlSum(runId)

    // Direct defense-in-depth check: passing a stale { status: 'DRAFT' } object to recalculateDraftEmployeeLine
    // against a PAID run MUST re-read the FOR UPDATE row and refuse recalculation!
    const staleResult = await db.$transaction((tx) =>
      recalculateDraftEmployeeLine(tx, {
        run: { id: runId, companyId: compId, month: 7, year: 2026, status: 'DRAFT' },
        employeeId: emp1Id,
        userId: saUserId,
        trigger: 'STALE_CALLER_TEST',
      })
    )
    expect(staleResult).toEqual({ recalculated: false, reason: 'NON_DRAFT_RUN' })

    const lineAfterStale = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp1Id } } })
    expect(lineAfterStale.gross.toFixed(2)).toBe(lineBefore.gross.toFixed(2))
    expect(lineAfterStale.net.toFixed(2)).toBe(lineBefore.net.toFixed(2))

    await cleanupPeriod(runId, 2026, 7)
  })
})
