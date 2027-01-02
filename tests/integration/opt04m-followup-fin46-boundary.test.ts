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
import { PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { loadAttendanceSummary, loadBatchAttendanceInputs, summarizeAttendance } from '@/lib/payroll/inputs'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { generatePayrollRun, recalculateDraftPayrollRun } from '@/lib/payroll/run-service'
import { computeFinalPeriodSalary } from '@/lib/settlement/final-salary'
import { GET as lateMarksGET } from '@/app/api/attendance/late-marks/route'

const BASE = 'http://localhost:3001'

describe('OPT-04M Follow-Up (FIN-46): Payroll Attendance Month-Boundary Real-DB Reproduction & Parity', () => {
  const tag = `f46_${Date.now().toString(36)}`
  let superAdminUserId = ''
  let compIstId = ''
  let compNyId = ''
  let deptIstId = ''
  let deptNyId = ''
  let empIstId = ''
  let empNyId = ''
  let empSharedId = ''
  let empDstId = ''
  const createdRunIds: string[] = []

  beforeAll(async () => {
    const sa = await db.user.create({
      data: {
        email: `${tag}_sa@example.test`,
        name: `${tag} SA`,
        passwordHash: 'not_used',
        role: ROLES.SUPER_ADMIN,
        isActive: true,
      },
    })
    superAdminUserId = sa.id
    currentAuthUser = { id: superAdminUserId, role: ROLES.SUPER_ADMIN, employeeId: null }

    const compIst = await db.company.create({
      data: {
        name: `${tag} IST Co`,
        code: `${tag}_I`,
        timezone: 'Asia/Kolkata',
        isActive: true,
      },
    })
    compIstId = compIst.id

    const compNy = await db.company.create({
      data: {
        name: `${tag} NY Co`,
        code: `${tag}_N`,
        timezone: 'America/New_York',
        isActive: true,
      },
    })
    compNyId = compNy.id

    await db.companyPayRule.createMany({
      data: [
        {
          companyId: compIstId,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          otMultiplier: new Prisma.Decimal('0.00'),
          timezone: 'Asia/Kolkata',
        },
        {
          companyId: compNyId,
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'BASIC',
          otMultiplier: new Prisma.Decimal('0.00'),
          timezone: 'America/New_York',
        },
      ],
    })

    const deptIst = await db.department.create({
      data: { name: `${tag} Dept IST`, companyId: compIstId },
    })
    deptIstId = deptIst.id
    const deptNy = await db.department.create({
      data: { name: `${tag} Dept NY`, companyId: compNyId },
    })
    deptNyId = deptNy.id

    const makeEmp = async (
      suffix: string,
      companyId: string,
      departmentId: string,
      joinedAt: Date,
      baseSalary = '30000.00'
    ) => {
      const user = await db.user.create({
        data: {
          email: `${tag}_${suffix}@example.test`,
          name: `${tag} ${suffix}`,
          passwordHash: 'not_used',
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
      })
      const emp = await db.employee.create({
        data: {
          userId: user.id,
          employeeCode: `${tag}_${suffix}`.slice(0, 24),
          designation: 'Tester',
          joinedAt,
          status: 'ACTIVE',
          baseSalary: new Prisma.Decimal(baseSalary),
          assignments: {
            create: {
              companyId,
              departmentId,
              isPrimary: true,
              isActive: true,
              joinedAt,
            },
          },
          salaryStructures: {
            create: {
              company: { connect: { id: companyId } },
              effectiveFrom: new Date(Date.UTC(2025, 0, 1)),
              components: {
                create: [
                  {
                    name: 'Basic',
                    type: 'EARNING',
                    amount: new Prisma.Decimal(baseSalary),
                    isTaxable: true,
                  },
                ],
              },
            },
          },
          statutoryProfile: {
            create: {
              tdsRegime: 'NEW',
              pfApplicable: false,
              esiApplicable: false,
              ptState: 'MH',
            },
          },
        },
      })
      return emp.id
    }

    empIstId = await makeEmp('ist', compIstId, deptIstId, new Date('2025-01-01T00:00:00.000Z'))
    empNyId = await makeEmp('ny', compNyId, deptNyId, new Date('2025-01-01T00:00:00.000Z'))
    empSharedId = await makeEmp('shared', compIstId, deptIstId, new Date('2025-01-01T00:00:00.000Z'))
    await db.employeeCompanyAssignment.create({
      data: {
        employeeId: empSharedId,
        companyId: compNyId,
        isPrimary: false,
        isActive: true,
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      },
    })
    await db.salaryStructure.create({
      data: {
        employeeId: empSharedId,
        companyId: compNyId,
        effectiveFrom: new Date(Date.UTC(2025, 0, 1)),
        components: {
          create: [
            { name: 'Basic', type: 'EARNING', amount: new Prisma.Decimal('45000.00'), isTaxable: true },
          ],
        },
      },
    })
    empDstId = await makeEmp('dst', compNyId, deptNyId, new Date('2025-01-01T00:00:00.000Z'))
  })

  afterAll(async () => {
    const empIds = [empIstId, empNyId, empSharedId, empDstId].filter(Boolean)
    const compIds = [compIstId, compNyId].filter(Boolean)
    if (createdRunIds.length > 0) {
      await db.payrollLine.deleteMany({ where: { runId: { in: createdRunIds } } }).catch(() => {})
      await db.payrollRun.deleteMany({ where: { id: { in: createdRunIds } } }).catch(() => {})
    }
    if (compIds.length > 0) {
      await db.payrollLine.deleteMany({ where: { run: { companyId: { in: compIds } } } }).catch(() => {})
      await db.payrollRun.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
      await db.attendanceSummary.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
      await db.auditLog.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
      await db.holiday.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
    }
    if (empIds.length > 0) {
      await db.payroll.deleteMany({ where: { employeeId: { in: empIds } } }).catch(() => {})
      await db.attendance.deleteMany({ where: { employeeId: { in: empIds } } }).catch(() => {})
      await db.salaryStructure.deleteMany({ where: { employeeId: { in: empIds } } }).catch(() => {})
      await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: empIds } } }).catch(() => {})
      const emps = await db.employee.findMany({ where: { id: { in: empIds } }, select: { userId: true } })
      await db.employee.deleteMany({ where: { id: { in: empIds } } }).catch(() => {})
      await db.user.deleteMany({ where: { id: { in: emps.map((e) => e.userId) } } }).catch(() => {})
    }
    if (compIds.length > 0) {
      await db.department.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
      await db.companyPayRule.deleteMany({ where: { companyId: { in: compIds } } }).catch(() => {})
      await db.company.deleteMany({ where: { id: { in: compIds } } }).catch(() => {})
    }
    if (superAdminUserId) {
      await db.user.delete({ where: { id: superAdminUserId } }).catch(() => {})
    }
  })

  it('Case A (Asia/Kolkata, Apr 2026): 2026-03-31T20:00:00.000Z (Apr 1 01:30 IST) is included in Apr 2026 and excluded from Mar 2026 across loaders, late-marks, exceptions, payroll, recalc, and F&F', async () => {
    const boundaryApr1Ist = new Date('2026-03-31T20:00:00.000Z') // 2026-04-01 01:30 IST
    const genuineMar31Ist = new Date('2026-03-31T12:00:00.000Z') // 2026-03-31 17:30 IST
    const genuineMay1Ist = new Date('2026-05-01T12:00:00.000Z')  // 2026-05-01 17:30 IST

    await db.attendance.createMany({
      data: [
        {
          employeeId: empIstId,
          companyId: compIstId,
          date: genuineMar31Ist,
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
        {
          employeeId: empIstId,
          companyId: compIstId,
          date: boundaryApr1Ist,
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
        {
          employeeId: empIstId,
          companyId: compIstId,
          date: genuineMay1Ist,
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
      ],
    })

    const aprStart = new Date(Date.UTC(2026, 3, 1, 0, 0, 0, 0))
    const aprEnd = new Date(Date.UTC(2026, 3, 30, 23, 59, 59, 999))
    const marStart = new Date(Date.UTC(2026, 2, 1, 0, 0, 0, 0))
    const marEnd = new Date(Date.UTC(2026, 2, 31, 23, 59, 59, 999))

    const [singleApr, batchApr, singleMar, batchMar] = await db.$transaction(async (tx) => {
      return Promise.all([
        loadAttendanceSummary(tx, {
          employeeId: empIstId,
          companyId: compIstId,
          monthStart: aprStart,
          monthEnd: aprEnd,
          timeZone: 'Asia/Kolkata',
        }),
        loadBatchAttendanceInputs(tx, {
          companyId: compIstId,
          employeeIds: [empIstId],
          monthStart: aprStart,
          monthEnd: aprEnd,
          timeZone: 'Asia/Kolkata',
        }),
        loadAttendanceSummary(tx, {
          employeeId: empIstId,
          companyId: compIstId,
          monthStart: marStart,
          monthEnd: marEnd,
          timeZone: 'Asia/Kolkata',
        }),
        loadBatchAttendanceInputs(tx, {
          companyId: compIstId,
          employeeIds: [empIstId],
          monthStart: marStart,
          monthEnd: marEnd,
          timeZone: 'Asia/Kolkata',
        }),
      ])
    })

    // April MUST see only the 1 boundary ABSENT (Apr 1 IST), NOT Mar 31 or May 1
    expect(singleApr.lopDays.toString()).toBe('1')
    const batchAprSummary = summarizeAttendance(
      batchApr.attendancesByEmployee.get(empIstId) ?? [],
      batchApr.leavesByEmployee.get(empIstId) ?? [],
      { periodStart: aprStart, periodEnd: aprEnd, companyId: compIstId, timeZone: 'Asia/Kolkata', applyLateMarkDeduction: true }
    )
    expect(batchAprSummary.lopDays.toString()).toBe('1')
    expect((batchApr.attendancesByEmployee.get(empIstId) ?? []).length).toBe(1)

    // March MUST see only genuineMar31Ist (1 LOP), NOT boundaryApr1Ist
    expect(singleMar.lopDays.toString()).toBe('1')
    const batchMarSummary = summarizeAttendance(
      batchMar.attendancesByEmployee.get(empIstId) ?? [],
      batchMar.leavesByEmployee.get(empIstId) ?? [],
      { periodStart: marStart, periodEnd: marEnd, companyId: compIstId, timeZone: 'Asia/Kolkata', applyLateMarkDeduction: true }
    )
    expect(batchMarSummary.lopDays.toString()).toBe('1')

    // Exceptions for Apr 1 (holiday on Apr 2..30 so only Apr 1 is working day, or check Apr 1 not in exceptions)
    const excs = await getUnresolvedAttendanceExceptions(compIstId, 4, 2026, db)
    expect(excs.some((e) => e.employeeId === empIstId && e.date === '2026-04-01')).toBe(false)

    // Payroll generate + recalculate + F&F parity (all must reflect 1 LOP day -> 29 paid days -> 29000.00 net)
    const gen = await generatePayrollRun({
      auth: { userId: superAdminUserId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA' },
      scopedIds: null,
      companyId: compIstId,
      month: 4,
      year: 2026,
    })
    createdRunIds.push(gen.run.id)
    const genLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: gen.run.id, employeeId: empIstId } },
    })
    expect(genLine?.lopDays.toString()).toBe('1')
    expect(genLine?.gross.toFixed(2)).toBe('29000.00')
    expect(genLine?.net.toFixed(2)).toBe('28800.00')

    const recalc = await recalculateDraftPayrollRun({
      auth: { userId: superAdminUserId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA' },
      scopedIds: null,
      runId: gen.run.id,
    })
    expect(recalc.run.totalNet.toFixed(2)).toBe(gen.run.totalNet.toFixed(2))
    const recalcLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: gen.run.id, employeeId: empIstId } },
    })
    expect(recalcLine?.lopDays.toString()).toBe('1')
    expect(recalcLine?.gross.toFixed(2)).toBe('29000.00')
    expect(recalcLine?.net.toFixed(2)).toBe('28800.00')

    // F&F final salary for exitDate 2026-04-30
    const empForFnf = await db.employee.findUniqueOrThrow({
      where: { id: empIstId },
      include: {
        assignments: { select: { companyId: true, isActive: true, joinedAt: true, endedAt: true } },
        salaryStructures: { include: { components: true } },
        salaryRevisions: true,
        statutoryProfile: true,
      },
    })
    const fnf = await db.$transaction((tx) =>
      computeFinalPeriodSalary(tx, {
        caseId: 'fnf_ist_apr',
        company: { id: compIstId, timezone: 'Asia/Kolkata' },
        employee: empForFnf,
        exitDate: new Date('2026-04-30T00:00:00.000Z'),
      })
    )
    expect(fnf.draft.lopDays.toString()).toBe('1')
    expect(fnf.draft.gross.toFixed(2)).toBe('29000.00')
    expect(fnf.draft.net.toFixed(2)).toBe('28800.00')
  })

  it('Case B & C (America/New_York, Oct 2026): 2026-11-01T02:00:00.000Z (Oct 31 22:00 EDT) and canonical 2026-10-01T00:00:00.000Z are both in Oct 2026, while 2026-11-01T12:00:00.000Z is in Nov 2026', async () => {
    const canonicalOct1 = new Date('2026-10-01T00:00:00.000Z')  // Canonical Oct 1 -> MUST stay Oct 1 in NY!
    const boundaryOct31Ny = new Date('2026-11-01T02:00:00.000Z') // 2026-10-31 22:00 EDT -> Oct 31 in NY!
    const genuineNov1Ny = new Date('2026-11-01T12:00:00.000Z')   // 2026-11-01 07:00 EST -> Nov 1 in NY!

    await db.attendance.createMany({
      data: [
        {
          employeeId: empNyId,
          companyId: compNyId,
          date: canonicalOct1,
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
        {
          employeeId: empNyId,
          companyId: compNyId,
          date: boundaryOct31Ny,
          status: 'HALF_DAY',
          isLop: true,
          source: 'MANUAL',
        },
        {
          employeeId: empNyId,
          companyId: compNyId,
          date: genuineNov1Ny,
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
      ],
    })

    const octStart = new Date(Date.UTC(2026, 9, 1, 0, 0, 0, 0))
    const octEnd = new Date(Date.UTC(2026, 9, 31, 23, 59, 59, 999))
    const novStart = new Date(Date.UTC(2026, 10, 1, 0, 0, 0, 0))
    const novEnd = new Date(Date.UTC(2026, 10, 30, 23, 59, 59, 999))

    const [singleOct, batchOct, singleNov, batchNov] = await db.$transaction(async (tx) =>
      Promise.all([
        loadAttendanceSummary(tx, {
          employeeId: empNyId,
          companyId: compNyId,
          monthStart: octStart,
          monthEnd: octEnd,
          timeZone: 'America/New_York',
        }),
        loadBatchAttendanceInputs(tx, {
          companyId: compNyId,
          employeeIds: [empNyId],
          monthStart: octStart,
          monthEnd: octEnd,
          timeZone: 'America/New_York',
        }),
        loadAttendanceSummary(tx, {
          employeeId: empNyId,
          companyId: compNyId,
          monthStart: novStart,
          monthEnd: novEnd,
          timeZone: 'America/New_York',
        }),
        loadBatchAttendanceInputs(tx, {
          companyId: compNyId,
          employeeIds: [empNyId],
          monthStart: novStart,
          monthEnd: novEnd,
          timeZone: 'America/New_York',
        }),
      ])
    )

    // October MUST see canonicalOct1 (1.00 LOP) + boundaryOct31Ny (0.50 LOP) = 1.50 LOP
    expect(singleOct.lopDays.toString()).toBe('1.5')
    expect(singleOct.presentDays.toString()).toBe('0.5')
    expect((batchOct.attendancesByEmployee.get(empNyId) ?? []).length).toBe(2)

    // November MUST see only genuineNov1Ny (1.00 LOP)
    expect(singleNov.lopDays.toString()).toBe('1')
    expect((batchNov.attendancesByEmployee.get(empNyId) ?? []).length).toBe(1)

    const genOct = await generatePayrollRun({
      auth: { userId: superAdminUserId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA' },
      scopedIds: null,
      companyId: compNyId,
      month: 10,
      year: 2026,
    })
    createdRunIds.push(genOct.run.id)
    const octLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: genOct.run.id, employeeId: empNyId } },
    })
    expect(octLine?.lopDays.toString()).toBe('1.5')
    expect(octLine?.gross.toFixed(2)).toBe('28500.00')
    expect(octLine?.net.toFixed(2)).toBe('28300.00')
  })

  it('Case E: Late-mark 3-mark 0.50 LOP parity across GET /api/attendance/late-marks, generatePayrollRun, and recalculateDraftPayrollRun on boundary record', async () => {
    // Remove Case A's genuine May 1 ABSENT row so Case E isolates the 3 late marks in May 2026
    await db.attendance.deleteMany({
      where: {
        employeeId: empIstId,
        companyId: compIstId,
        date: new Date('2026-05-01T12:00:00.000Z'),
      },
    })
    // Seed 3 LATE marks in May 2026 for empIstId: May 2, May 3, and boundary Apr 30 20:00 UTC (May 1 01:30 IST)
    const boundaryMay1Ist = new Date('2026-04-30T20:00:00.000Z')
    const lmMay1 = await db.attendance.create({
      data: {
        employeeId: empIstId,
        companyId: compIstId,
        date: boundaryMay1Ist,
        status: 'LATE',
        lateMinutes: 25,
        isLop: false,
        source: 'MANUAL',
      },
    })
    await db.attendance.createMany({
      data: [
        {
          employeeId: empIstId,
          companyId: compIstId,
          date: new Date('2026-05-02T00:00:00.000Z'),
          status: 'LATE',
          lateMinutes: 20,
          isLop: false,
          source: 'MANUAL',
        },
        {
          employeeId: empIstId,
          companyId: compIstId,
          date: new Date('2026-05-03T00:00:00.000Z'),
          status: 'LATE',
          lateMinutes: 20,
          isLop: false,
          source: 'MANUAL',
        },
      ],
    })

    const lmRes = await lateMarksGET(
      new Request(`${BASE}/api/attendance/late-marks?companyId=${compIstId}&year=2026&month=5&employeeId=${empIstId}`)
    )
    expect(lmRes.status).toBe(200)
    const lmJson = await lmRes.json()
    expect(lmJson.data.eligibleLateCount).toBe(3)
    expect(lmJson.data.lateMarkLopDays).toBe('0.50')
    expect(lmJson.data.eligibleDates).toContain('2026-05-01')

    const genMay = await generatePayrollRun({
      auth: { userId: superAdminUserId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA' },
      scopedIds: null,
      companyId: compIstId,
      month: 5,
      year: 2026,
    })
    createdRunIds.push(genMay.run.id)
    const mayLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: genMay.run.id, employeeId: empIstId } },
    })
    expect(mayLine?.lopDays.toString()).toBe('0.5')
    expect(mayLine?.gross.toFixed(2)).toBe('29500.00')
    expect(mayLine?.net.toFixed(2)).toBe('29300.00')

    // Correct boundary LATE -> PRESENT -> recalculateDraftPayrollRun reconciles to 0.00 LOP
    await db.attendance.update({
      where: { id: lmMay1.id },
      data: { status: 'PRESENT', lateMinutes: 0, isLop: false },
    })
    await recalculateDraftPayrollRun({
      auth: { userId: superAdminUserId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'SA' },
      scopedIds: null,
      runId: genMay.run.id,
    })
    const recalcLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: genMay.run.id, employeeId: empIstId } },
    })
    expect(recalcLine?.lopDays.toString()).toBe('0')
    expect(recalcLine?.gross.toFixed(2)).toBe('30000.00')
    expect(recalcLine?.net.toFixed(2)).toBe('29800.00')
  })

  it('Case F & G: Shared employee company isolation + year boundary, leap day, and DST', async () => {
    // Shared employee: IST company has boundary Dec 31 20:00 UTC (= Jan 1 01:30 IST 2027),
    // NY company has boundary Jan 1 02:00 UTC (= Dec 31 21:00 EST 2026).
    await db.attendance.createMany({
      data: [
        {
          employeeId: empSharedId,
          companyId: compIstId,
          date: new Date('2026-12-31T20:00:00.000Z'), // Jan 1 2027 IST
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
        {
          employeeId: empSharedId,
          companyId: compNyId,
          date: new Date('2027-01-01T02:00:00.000Z'), // Dec 31 2026 EST
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
        // Leap day 2028-02-29 in IST: 2028-02-28T20:00:00.000Z
        {
          employeeId: empIstId,
          companyId: compIstId,
          date: new Date('2028-02-28T20:00:00.000Z'),
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
        // DST spring-forward in NY: 2026-03-08 02:00 -> 03:00 EDT; 2026-04-01T03:30:00.000Z is Mar 31 23:30 EDT
        {
          employeeId: empDstId,
          companyId: compNyId,
          date: new Date('2026-04-01T03:30:00.000Z'),
          status: 'ABSENT',
          isLop: true,
          source: 'MANUAL',
        },
      ],
    })

    const decStart = new Date(Date.UTC(2026, 11, 1, 0, 0, 0, 0))
    const decEnd = new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999))
    const janStart = new Date(Date.UTC(2027, 0, 1, 0, 0, 0, 0))
    const janEnd = new Date(Date.UTC(2027, 0, 31, 23, 59, 59, 999))
    const feb28Start = new Date(Date.UTC(2028, 1, 1, 0, 0, 0, 0))
    const feb28End = new Date(Date.UTC(2028, 1, 29, 23, 59, 59, 999))
    const mar26Start = new Date(Date.UTC(2026, 2, 1, 0, 0, 0, 0))
    const mar26End = new Date(Date.UTC(2026, 2, 31, 23, 59, 59, 999))

    const [istDec, istJan, nyDec, nyJan, istFeb28, nyMar26] = await db.$transaction(async (tx) =>
      Promise.all([
        loadAttendanceSummary(tx, {
          employeeId: empSharedId,
          companyId: compIstId,
          monthStart: decStart,
          monthEnd: decEnd,
          timeZone: 'Asia/Kolkata',
        }),
        loadAttendanceSummary(tx, {
          employeeId: empSharedId,
          companyId: compIstId,
          monthStart: janStart,
          monthEnd: janEnd,
          timeZone: 'Asia/Kolkata',
        }),
        loadAttendanceSummary(tx, {
          employeeId: empSharedId,
          companyId: compNyId,
          monthStart: decStart,
          monthEnd: decEnd,
          timeZone: 'America/New_York',
        }),
        loadAttendanceSummary(tx, {
          employeeId: empSharedId,
          companyId: compNyId,
          monthStart: janStart,
          monthEnd: janEnd,
          timeZone: 'America/New_York',
        }),
        loadAttendanceSummary(tx, {
          employeeId: empIstId,
          companyId: compIstId,
          monthStart: feb28Start,
          monthEnd: feb28End,
          timeZone: 'Asia/Kolkata',
        }),
        loadAttendanceSummary(tx, {
          employeeId: empDstId,
          companyId: compNyId,
          monthStart: mar26Start,
          monthEnd: mar26End,
          timeZone: 'America/New_York',
        }),
      ])
    )

    expect(istDec.lopDays.toString()).toBe('0')
    expect(istJan.lopDays.toString()).toBe('1')
    expect(nyDec.lopDays.toString()).toBe('1')
    expect(nyJan.lopDays.toString()).toBe('0')
    expect(istFeb28.lopDays.toString()).toBe('1')
    expect(nyMar26.lopDays.toString()).toBe('1')
  })
})
