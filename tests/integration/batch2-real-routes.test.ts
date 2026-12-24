import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.BIOMETRIC_API_KEY = 'integration_sync_secret'
process.env.ENABLE_DEMO_MODULES = 'true'

// Mock ONLY NextAuth getServerSession so requireAuth resolves our real test SUPER_ADMIN user from Postgres
let activeTestUserId = ''
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({
    user: { id: activeTestUserId, role: 'SUPER_ADMIN', employeeId: null },
  })),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { POST as syncPOST } from '@/app/api/attendance/sync/route'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as resolveExceptionPOST } from '@/app/api/payroll/[id]/exceptions/route'
import { POST as resolveLatePunchPOST } from '@/app/api/attendance/late-punches/[id]/resolve/route'
import { getWorkingDaysInRange } from '@/lib/calendar'

describe('Batch 2.3b Real-Route Integration Tests (unihr-test-db)', () => {
  const suffix = Date.now().toString()
  const adminUserId = `usr_adm_${suffix}`
  const empUserId = `usr_emp_${suffix}`
  const empId = `emp_rt_${suffix}`
  const empCode = `RT_${suffix.slice(-6)}`
  const companyId = `comp_rt_${suffix}`
  const shiftId = `shf_rt_${suffix}`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    activeTestUserId = adminUserId

    await db.user.create({
      data: {
        id: adminUserId,
        email: `adm_${suffix}@unihr.test`,
        passwordHash: hashPassword('TestPass123!'),
        name: 'Integration Admin',
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    })

    await db.company.create({
      data: {
        id: companyId,
        name: 'Real Route Integration Corp',
        code: `RR_${suffix.slice(-7)}`,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0], // Sunday only
      },
    })

    await db.companyPayRule.create({
      data: {
        companyId,
        workingDaysBasis: 'CALENDAR',
        lopDeductionMode: 'GROSS',
        timezone: 'Asia/Kolkata',
      },
    })

    await db.shift.create({
      data: {
        id: shiftId,
        companyId,
        name: 'General Shift',
        startTime: '09:00',
        endTime: '18:00',
        graceMinutes: 15,
        isDefault: true,
      },
    })

    await db.user.create({
      data: {
        id: empUserId,
        email: `emp_${suffix}@unihr.test`,
        passwordHash: 'dummy',
        name: 'Integration Emp',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })

    await db.employee.create({
      data: {
        id: empId,
        userId: empUserId,
        employeeCode: empCode,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: { companyId, isPrimary: true },
        },
        statutoryProfile: {
          create: {
            tdsRegime: 'NEW',
            pfApplicable: false,
            esiApplicable: false,
          },
        },
        salaryStructures: {
          create: {
            effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
            components: {
              create: [
                { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('20000.00'), isTaxable: true, isStatutory: true },
                { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('10000.00'), isTaxable: true, isStatutory: false },
              ],
            },
          },
        },
      },
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: adminUserId } })
    await db.payrollAdjustment.deleteMany({ where: { companyId } })
    await db.latePunchQueue.deleteMany({ where: { companyId } })
    await db.attendance.deleteMany({ where: { companyId } })
    await db.payrollLine.deleteMany({ where: { employeeId: empId } })
    await db.payrollRun.deleteMany({ where: { companyId } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: empId } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: empId } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: empId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId } })
    await db.employee.deleteMany({ where: { id: empId } })
    await db.shift.deleteMany({ where: { companyId } })
    await db.companyPayRule.deleteMany({ where: { companyId } })
    await db.company.deleteMany({ where: { id: companyId } })
    await db.user.deleteMany({ where: { id: { in: [adminUserId, empUserId] } } })
    await db.$disconnect()
  })

  it('R4: getWorkingDaysInRange for March 2026 excludes 2026-04-01', async () => {
    const monthStart = new Date(Date.UTC(2026, 2, 1, 0, 0, 0, 0))
    const monthEndDay = new Date(Date.UTC(2026, 2, 31, 0, 0, 0, 0))
    const res = await getWorkingDaysInRange(companyId, monthStart, monthEndDay, db)
    expect(res.days.length).toBe(31)
    expect(res.workingDates.some((d) => d.startsWith('2026-04'))).toBe(false)
  })

  it('I2b: two concurrent sync calls, same employee, same IST day, different timestamps, locked month -> both 200, 0 errors, 1 LatePunchQueue row', async () => {
    const lockedRun = await db.payrollRun.create({
      data: {
        companyId,
        month: 4,
        year: 2026,
        status: 'PROCESSED',
        totalGross: new Prisma.Decimal('0.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('0.00'),
      },
    })

    const req1 = new Request('http://localhost:3001/api/attendance/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'integration_sync_secret',
      },
      body: JSON.stringify({
        deviceId: 'DEV-1',
        punches: [
          {
            employeeCode: empCode,
            date: '2026-04-10',
            checkIn: '2026-04-10T03:35:00.000Z', // 09:05 IST
            companyId,
          },
        ],
      }),
    })

    const req2 = new Request('http://localhost:3001/api/attendance/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'integration_sync_secret',
      },
      body: JSON.stringify({
        deviceId: 'DEV-2',
        punches: [
          {
            employeeCode: empCode,
            date: '2026-04-10',
            checkOut: '2026-04-10T12:45:00.000Z', // 18:15 IST
            companyId,
          },
        ],
      }),
    })

    const [res1, res2] = await Promise.all([syncPOST(req1), syncPOST(req2)])
    expect(res1.status).toBe(200)
    expect(res2.status).toBe(200)

    const j1 = await res1.json()
    const j2 = await res2.json()
    expect(j1.errors).toEqual([])
    expect(j2.errors).toEqual([])

    const rows = await db.latePunchQueue.findMany({
      where: {
        employeeId: empId,
        punchDate: new Date('2026-04-10T00:00:00.000Z'),
      },
    })
    expect(rows.length).toBe(1)

    await db.latePunchQueue.deleteMany({ where: { id: rows[0].id } })
    await db.payrollRun.delete({ where: { id: lockedRun.id } })
  })

  it('I11: IST 2026-03-01 00:30 (= 2026-02-28T19:00Z) punch maps to Mar 1 in Attendance & LatePunchQueue, inside Mar window, absent from Feb', async () => {
    const punchIso = '2026-02-28T19:00:00.000Z' // 2026-03-01 00:30 IST

    // 1. Unlocked March: Attendance row lands on 2026-03-01
    const reqUnlocked = new Request('http://localhost:3001/api/attendance/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'integration_sync_secret',
      },
      body: JSON.stringify({
        punches: [{ employeeCode: empCode, date: '2026-03-01', checkIn: punchIso, companyId }],
      }),
    })
    const resUnlocked = await syncPOST(reqUnlocked)
    expect(resUnlocked.status).toBe(200)

    const febStart = new Date('2026-02-01T00:00:00.000Z')
    const febEnd = new Date('2026-02-28T23:59:59.999Z')
    const marStart = new Date('2026-03-01T00:00:00.000Z')
    const marEnd = new Date('2026-03-31T23:59:59.999Z')

    const febAtt = await db.attendance.findMany({
      where: { employeeId: empId, companyId, date: { gte: febStart, lte: febEnd } },
    })
    const marAtt = await db.attendance.findMany({
      where: { employeeId: empId, companyId, date: { gte: marStart, lte: marEnd } },
    })
    expect(febAtt.length).toBe(0)
    expect(marAtt.length).toBe(1)
    expect(marAtt[0].date.toISOString()).toBe('2026-03-01T00:00:00.000Z')

    // 2. Locked March: LatePunchQueue.punchDate lands on 2026-03-01
    const marRun = await db.payrollRun.create({
      data: {
        companyId,
        month: 3,
        year: 2026,
        status: 'PROCESSED',
        totalGross: new Prisma.Decimal('0.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('0.00'),
      },
    })

    const reqLocked = new Request('http://localhost:3001/api/attendance/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'integration_sync_secret',
      },
      body: JSON.stringify({
        punches: [{ employeeCode: empCode, date: '2026-03-01', checkIn: punchIso, companyId }],
      }),
    })
    const resLocked = await syncPOST(reqLocked)
    expect(resLocked.status).toBe(200)

    const febLp = await db.latePunchQueue.findMany({
      where: { employeeId: empId, punchDate: { gte: febStart, lte: febEnd } },
    })
    const marLp = await db.latePunchQueue.findMany({
      where: { employeeId: empId, punchDate: { gte: marStart, lte: marEnd } },
    })
    expect(febLp.length).toBe(0)
    expect(marLp.length).toBe(1)
    expect(marLp[0].punchDate.toISOString()).toBe('2026-03-01T00:00:00.000Z')

    await db.latePunchQueue.deleteMany({ where: { id: marLp[0].id } })
    await db.attendance.deleteMany({ where: { id: marAtt[0].id } })
    await db.payrollRun.delete({ where: { id: marRun.id } })
  })

  it('I8b: rate round-trip via real handlers for CALENDAR/GROSS, FIXED_30/BASIC, FIXED_26/GROSS', async () => {
    // Helper to seed full month attendance for employee (except 1 LOP day)
    async function seedMonthExceptOneDay(month: number, year: number, lopDay: number) {
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
      const records: Prisma.AttendanceCreateManyInput[] = []
      for (let d = 1; d <= daysInMonth; d++) {
        if (d === lopDay) continue
        const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
        const isSun = dt.getUTCDay() === 0
        records.push({
          employeeId: empId,
          companyId,
          date: dt,
          status: isSun ? 'WEEKOFF' : 'PRESENT',
          isLop: false,
          source: 'MANUAL',
        })
      }
      await db.attendance.createMany({ data: records, skipDuplicates: true })
    }

    const scenarios = [
      { month: 5, year: 2026, lopDay: 12, basis: 'CALENDAR', lopMode: 'GROSS', expectedPerDay: '967.74', expectedHalf: '483.87' }, // 30000 / 31 = 967.74
      { month: 6, year: 2026, lopDay: 12, basis: 'FIXED_30', lopMode: 'BASIC', expectedPerDay: '666.67', expectedHalf: '333.34' }, // 20000 / 30 = 666.67
      { month: 7, year: 2026, lopDay: 14, basis: 'FIXED_26', lopMode: 'GROSS', expectedPerDay: '1153.85', expectedHalf: '576.93' }, // 30000 / 26 = 1153.85
    ]

    for (const sc of scenarios) {
      await db.companyPayRule.update({
        where: { companyId },
        data: { workingDaysBasis: sc.basis, lopDeductionMode: sc.lopMode },
      })

      await seedMonthExceptOneDay(sc.month, sc.year, sc.lopDay)

      // 1. Create DRAFT payroll run via POST /api/payroll
      const createRes = await payrollPOST(
        new Request('http://localhost:3001/api/payroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyId, month: sc.month, year: sc.year }),
        })
      )
      expect(createRes.status).toBe(200)
      const createJson = await createRes.json()
      const runId = createJson.data.id

      // Baseline gross is 30000; now mark 1 day LOP via real exceptions handler
      const lopDateStr = `${sc.year}-${String(sc.month).padStart(2, '0')}-${String(sc.lopDay).padStart(2, '0')}`
      const exRes = await resolveExceptionPOST(
        new Request(`http://localhost:3001/api/payroll/${runId}/exceptions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employeeId: empId,
            date: lopDateStr,
            action: 'MARK_LOP',
            reason: 'I8b LOP test',
          }),
        }),
        { params: Promise.resolve({ id: runId }) }
      )
      expect(exRes.status).toBe(200)

      // Advance DRAFT -> LOCKED -> PROCESSED
      const lockRes = await payrollPATCH(
        new Request(`http://localhost:3001/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: 'LOCKED',
            email: `adm_${suffix}@unihr.test`,
            password: 'TestPass123!',
          }),
        })
      )
      expect(lockRes.status).toBe(200)

      const procRes = await payrollPATCH(
        new Request(`http://localhost:3001/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: 'PROCESSED',
            email: `adm_${suffix}@unihr.test`,
            password: 'TestPass123!',
          }),
        })
      )
      if (procRes.status !== 200) {
      console.error('I12 procRes 400:', await procRes.clone().json())
    }
    expect(procRes.status).toBe(200)

      const lineAfterLop = await db.payrollLine.findUnique({
        where: { runId_employeeId: { runId, employeeId: empId } },
      })
      expect(lineAfterLop?.lopDays.toString()).toBe('1')
      // Gross deduction due to 1 LOP day (when lopMode=GROSS) or verify credit calculation
      const deductedAmount = new Prisma.Decimal('30000.00').sub(lineAfterLop!.gross)

      // Now create LatePunchQueue for that LOP day and resolve with creditDays = 1
      const lpFull = await db.latePunchQueue.create({
        data: {
          companyId,
          employeeId: empId,
          punchDate: new Date(`${lopDateStr}T00:00:00.000Z`),
          punchTime: new Date(`${lopDateStr}T04:00:00.000Z`),
          status: 'PENDING',
          targetMonth: sc.month,
          targetYear: sc.year,
        },
      })

      const resolveFullRes = await resolveLatePunchPOST(
        new Request(`http://localhost:3001/api/attendance/late-punches/${lpFull.id}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'APPROVE',
            creditDays: 1,
            targetMonth: sc.month + 1,
            targetYear: sc.year,
          }),
        }),
        { params: Promise.resolve({ id: lpFull.id }) }
      )
      expect(resolveFullRes.status).toBe(200)
      const adjFull = await db.payrollAdjustment.findUnique({ where: { sourceLatePunchId: lpFull.id } })
      expect(adjFull?.amount.toFixed(2)).toBe(sc.expectedPerDay)

      // When lopDeductionMode === 'GROSS', credited amount == deducted amount from run
      if (sc.lopMode === 'GROSS') {
        expect(adjFull?.amount.toFixed(2)).toBe(deductedAmount.toFixed(2))
      }

      // Now test creditDays = 0.5 on a separate LOP date
      const halfDateStr = `${sc.year}-${String(sc.month).padStart(2, '0')}-${String(sc.lopDay + 1).padStart(2, '0')}`
      await db.attendance.updateMany({
        where: { employeeId: empId, companyId, date: new Date(`${halfDateStr}T00:00:00.000Z`) },
        data: { status: 'ABSENT', isLop: true },
      })
      const lpHalf = await db.latePunchQueue.create({
        data: {
          companyId,
          employeeId: empId,
          punchDate: new Date(`${halfDateStr}T00:00:00.000Z`),
          punchTime: new Date(`${halfDateStr}T04:00:00.000Z`),
          status: 'PENDING',
          targetMonth: sc.month,
          targetYear: sc.year,
        },
      })

      const resolveHalfRes = await resolveLatePunchPOST(
        new Request(`http://localhost:3001/api/attendance/late-punches/${lpHalf.id}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'APPROVE',
            creditDays: 0.5,
            targetMonth: sc.month + 1,
            targetYear: sc.year,
          }),
        }),
        { params: Promise.resolve({ id: lpHalf.id }) }
      )
      expect(resolveHalfRes.status).toBe(200)
      const adjHalf = await db.payrollAdjustment.findUnique({ where: { sourceLatePunchId: lpHalf.id } })
      expect(adjHalf?.amount.toFixed(2)).toBe(sc.expectedHalf)

      // Cleanup for scenario
      await db.payrollAdjustment.deleteMany({ where: { companyId } })
      await db.latePunchQueue.deleteMany({ where: { companyId } })
      await db.payrollLine.deleteMany({ where: { runId } })
      await db.payrollRun.delete({ where: { id: runId } })
      await db.attendance.deleteMany({ where: { companyId } })
    }
  })

  it('I12: PayrollRun totals == raw SQL SUM(PayrollLine) including a manual line', async () => {
    // Seed August 2026 attendance so unresolved exceptions don't block PROCESSED
    const augRecords: Prisma.AttendanceCreateManyInput[] = []
    for (let d = 1; d <= 31; d++) {
      const dt = new Date(Date.UTC(2026, 7, d, 0, 0, 0, 0))
      augRecords.push({
        employeeId: empId,
        companyId,
        date: dt,
        status: dt.getUTCDay() === 0 ? 'WEEKOFF' : 'PRESENT',
        isLop: false,
        source: 'MANUAL',
      })
    }
    await db.attendance.createMany({ data: augRecords, skipDuplicates: true })

    const run = await db.payrollRun.create({
      data: {
        companyId,
        month: 8,
        year: 2026,
        status: 'LOCKED',
        totalGross: new Prisma.Decimal('0.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('0.00'),
      },
    })

    // Create manual line
    await db.payrollLine.create({
      data: {
        runId: run.id,
        employeeId: empId,
        gross: new Prisma.Decimal('42500.50'),
        deductions: new Prisma.Decimal('1500.25'),
        statutory: new Prisma.Decimal('2000.00'),
        net: new Prisma.Decimal('39000.25'),
        daysPaid: new Prisma.Decimal(31),
        lopDays: new Prisma.Decimal(0),
        isManual: true,
        componentBreakdown: JSON.stringify({ isManual: true }),
      },
    })

    const procRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${run.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'PROCESSED',
          email: `adm_${suffix}@unihr.test`,
          password: 'TestPass123!',
        }),
      })
    )
    expect(procRes.status).toBe(200)

    const updatedRun = await db.payrollRun.findUnique({ where: { id: run.id } })

    // Separate raw SQL SUM query (NOT prisma.payrollLine.aggregate)
    const sumRows = (await db.$queryRawUnsafe(
      `SELECT COALESCE(SUM(gross), 0) AS g, COALESCE(SUM(deductions), 0) AS d, COALESCE(SUM(statutory), 0) AS s, COALESCE(SUM(net), 0) AS n FROM "PayrollLine" WHERE "runId" = $1`,
      run.id
    )) as Array<{ g: Prisma.Decimal; d: Prisma.Decimal; s: Prisma.Decimal; n: Prisma.Decimal }>

    expect(updatedRun?.totalGross.toFixed(2)).toBe(new Prisma.Decimal(sumRows[0].g.toString()).toFixed(2))
    expect(updatedRun?.totalDeductions.toFixed(2)).toBe(new Prisma.Decimal(sumRows[0].d.toString()).toFixed(2))
    expect(updatedRun?.totalStatutory.toFixed(2)).toBe(new Prisma.Decimal(sumRows[0].s.toString()).toFixed(2))
    expect(updatedRun?.totalNet.toFixed(2)).toBe(new Prisma.Decimal(sumRows[0].n.toString()).toFixed(2))
    expect(updatedRun?.totalNet.toFixed(2)).toBe('39000.25')

    await db.payrollLine.deleteMany({ where: { runId: run.id } })
    await db.payrollRun.delete({ where: { id: run.id } })
    await db.attendance.deleteMany({ where: { companyId } })
  })

  it('AUDIT-RACE: POST /api/attendance/sync survives concurrent deletion of the selected SUPER_ADMIN user', async () => {
    const ephemeralSaId = `usr_eph_sa_${suffix}`
    await db.user.create({
      data: {
        id: ephemeralSaId,
        email: `eph_sa_${suffix}@unihr.test`,
        passwordHash: 'dummy',
        name: 'Ephemeral Sync SA',
        role: 'SUPER_ADMIN',
        isActive: true,
        // Earliest createdAt so ORDER BY "isActive" DESC, "createdAt" ASC, id ASC picks it first
        createdAt: new Date('1970-01-01T00:00:00.000Z'),
      },
    })

    const beforeTest = new Date()
    let releaseDelete!: () => void
    const deleteGate = new Promise<void>((resolve) => {
      releaseDelete = resolve
    })
    let markDeleteStarted!: () => void
    const deleteStarted = new Promise<void>((resolve) => {
      markDeleteStarted = resolve
    })

    // Hold an uncommitted DELETE on the ephemeral SUPER_ADMIN while syncPOST tries to lock it FOR KEY SHARE.
    const deletePromise = db.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM "User" WHERE id = ${ephemeralSaId}`
      markDeleteStarted()
      await deleteGate
    })

    try {
      await deleteStarted

      const syncPromise = syncPOST(
        new Request('http://localhost:3001/api/attendance/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': 'integration_sync_secret',
          },
          body: JSON.stringify({
            deviceId: 'DEV-RACE',
            punches: [
              {
                employeeCode: `MISSING_${suffix.slice(-6)}`,
                date: '2026-08-15',
                checkIn: '2026-08-15T03:35:00.000Z',
                companyId,
              },
            ],
          }),
        })
      )

      // Wait deterministically until syncPOST's SELECT ... FOR KEY SHARE blocks on the open DELETE lock.
      let blocked = false
      for (let i = 0; i < 100; i++) {
        const waiters = (await db.$queryRaw`
          SELECT pid
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND wait_event_type = 'Lock'
            AND query LIKE '%FOR KEY SHARE%'
        `) as Array<{ pid: number }>
        if (waiters.length > 0) {
          blocked = true
          break
        }
        await new Promise((r) => setTimeout(r, 10))
      }
      expect(blocked).toBe(true)

      // Commit the DELETE while syncPOST is waiting on FOR KEY SHARE.
      releaseDelete()
      await deletePromise

      const res = await syncPromise
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.skipped).toBe(1)

      const remaining = await db.user.findUnique({ where: { id: ephemeralSaId } })
      expect(remaining).toBeNull()

      const auditRows = await db.auditLog.findMany({
        where: {
          action: 'ATTENDANCE_SYNC',
          createdAt: { gte: beforeTest },
        },
        orderBy: { createdAt: 'desc' },
      })
      expect(auditRows.length).toBeGreaterThanOrEqual(1)
      const audit = auditRows[0]
      expect(audit.userId).toBeTruthy()
      expect(audit.userId).not.toBe(ephemeralSaId)
      const meta = JSON.parse(audit.meta ?? '{}') as { total?: number; skipped?: number; actorId?: string }
      expect(meta.total).toBe(1)
      expect(meta.skipped).toBe(1)
      expect(meta.actorId).toBe(audit.userId)

      await db.auditLog.deleteMany({ where: { id: audit.id } })
    } finally {
      releaseDelete()
      await deletePromise.catch(() => undefined)
      await db.user.deleteMany({ where: { id: ephemeralSaId } })
    }
  })
})
