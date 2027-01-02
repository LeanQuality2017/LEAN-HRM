import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { EXIT_STATUS, EXIT_TYPE, PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { PATCH as actExitPATCH } from '@/app/api/employees/[id]/lifecycle/exits/[exitId]/route'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { recalculateDraftEmployeeLine } from '@/lib/payroll/recalculate-draft'
import { computeFinalPeriodSalary } from '@/lib/settlement/final-salary'
import { generatePayrollRun } from '@/lib/payroll/run-service'

const BASE = 'http://localhost:3001'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function seedAttendance(
  employeeId: string,
  companyId: string,
  year: number,
  month: number,
  fromDay = 1,
  toDay?: number
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastDay = toDay ?? daysInMonth
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = fromDay; d <= lastDay; d++) {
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
  if (rows.length > 0) {
    await db.attendance.createMany({ data: rows, skipDuplicates: true })
  }
}

async function assertRunTotalsMatchLines(runId: string) {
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

describe('OPT-04B FIN-02: Company-specific payroll eligibility & period-accurate assignments (unihr_test)', () => {
  const suffix = `o4b2_${Date.now().toString().slice(-6)}`
  const lqsId = `${suffix}_lqs`
  const lkeId = `${suffix}_lke`
  const ybwId = `${suffix}_ybw`
  const concCompId = `${suffix}_conc`

  const saUserId = `${suffix}_sa_u`
  const lqsAdminUserId = `${suffix}_lqs_ca_u`
  const ownerEmpUserId = `${suffix}_own_u`
  const shared1UserId = `${suffix}_sh1_u`
  const shared2UserId = `${suffix}_sh2_u`
  const peerLqsUserId = `${suffix}_plqs_u`
  const peerLkeUserId = `${suffix}_plke_u`
  const peerYbwUserId = `${suffix}_pybw_u`
  const concActiveUserId = `${suffix}_ca_u`
  const concExitUserId = `${suffix}_ce_u`

  const ownerEmpId = `${suffix}_own_e`
  const shared1EmpId = `${suffix}_sh1_e`
  const shared2EmpId = `${suffix}_sh2_e`
  const peerLqsEmpId = `${suffix}_plqs_e`
  const peerLkeEmpId = `${suffix}_plke_e`
  const peerYbwEmpId = `${suffix}_pybw_e`
  const concActiveEmpId = `${suffix}_ca_e`
  const concExitEmpId = `${suffix}_ce_e`

  const allCompanyIds = [lqsId, lkeId, ybwId, concCompId]
  const allUserIds = [
    saUserId,
    lqsAdminUserId,
    ownerEmpUserId,
    shared1UserId,
    shared2UserId,
    peerLqsUserId,
    peerLkeUserId,
    peerYbwUserId,
    concActiveUserId,
    concExitUserId,
  ]
  const allEmployeeIds = [
    ownerEmpId,
    shared1EmpId,
    shared2EmpId,
    peerLqsEmpId,
    peerLkeEmpId,
    peerYbwEmpId,
    concActiveEmpId,
    concExitEmpId,
  ]

  let lqsShared1ExitRecordId = ''
  let shared2ExitLqsId = ''
  let shared2ExitLkeId = ''
  let shared2ExitYbwId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const pwd = hashPassword('Opt04bTest!1')

    await db.company.createMany({
      data: [
        { id: lqsId, name: `OPT04B LQS ${suffix}`, code: `Q4B${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: lkeId, name: `OPT04B LKE ${suffix}`, code: `K4B${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: ybwId, name: `OPT04B YBW ${suffix}`, code: `Y4B${suffix.slice(-5)}`, type: 'INSTITUTE', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: concCompId, name: `OPT04B CONC ${suffix}`, code: `C4B${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
      ],
    })

    await db.companyPayRule.createMany({
      data: [
        { companyId: lqsId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: lkeId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: ybwId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: concCompId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@o4b.test`, name: 'OPT04B SA', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
        { id: lqsAdminUserId, email: `ca_lqs_${suffix}@o4b.test`, name: 'OPT04B LQS CA', role: ROLES.COMPANY_ADMIN, passwordHash: pwd, isActive: true },
        { id: ownerEmpUserId, email: `own_${suffix}@o4b.test`, name: 'OPT04B Owner Emp', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
        { id: shared1UserId, email: `sh1_${suffix}@o4b.test`, name: 'OPT04B Shared 1', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: shared2UserId, email: `sh2_${suffix}@o4b.test`, name: 'OPT04B Shared 2', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: peerLqsUserId, email: `plqs_${suffix}@o4b.test`, name: 'OPT04B Peer LQS', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: peerLkeUserId, email: `plke_${suffix}@o4b.test`, name: 'OPT04B Peer LKE', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: peerYbwUserId, email: `pybw_${suffix}@o4b.test`, name: 'OPT04B Peer YBW', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: concActiveUserId, email: `ca_${suffix}@o4b.test`, name: 'OPT04B Conc Active', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: concExitUserId, email: `ce_${suffix}@o4b.test`, name: 'OPT04B Conc Exit', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
      ],
    })

    await db.userCompanyScope.create({
      data: { userId: lqsAdminUserId, companyId: lqsId },
    })

    await db.employee.createMany({
      data: [
        { id: ownerEmpId, userId: ownerEmpUserId, employeeCode: `O4BO${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('90000.00') },
        { id: shared1EmpId, userId: shared1UserId, employeeCode: `O4B1${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('50000.00') },
        { id: shared2EmpId, userId: shared2UserId, employeeCode: `O4B2${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('45000.00') },
        { id: peerLqsEmpId, userId: peerLqsUserId, employeeCode: `O4BQ${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('30000.00') },
        { id: peerLkeEmpId, userId: peerLkeUserId, employeeCode: `O4BK${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('35000.00') },
        { id: peerYbwEmpId, userId: peerYbwUserId, employeeCode: `O4BY${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('25000.00') },
        { id: concActiveEmpId, userId: concActiveUserId, employeeCode: `O4BA${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('30000.00') },
        { id: concExitEmpId, userId: concExitUserId, employeeCode: `O4BE${suffix.slice(-4)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: ownerEmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        // Shared 1 across LQS (exits Sep 15), LKE (active), YBW (active, later company joinedAt)
        { employeeId: shared1EmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: shared1EmpId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: shared1EmpId, companyId: ybwId, isPrimary: false, isActive: true, joinedAt: new Date('2026-09-16T00:00:00.000Z') },
        // Shared 2 exits all 3 companies on different dates (LQS Aug 15, LKE Sep 20, YBW Oct 10)
        { employeeId: shared2EmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: shared2EmpId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: shared2EmpId, companyId: ybwId, isPrimary: false, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        // Peers
        { employeeId: peerLqsEmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: peerLkeEmpId, companyId: lkeId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: peerYbwEmpId, companyId: ybwId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        // Concurrency pair
        { employeeId: concActiveEmpId, companyId: concCompId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: concExitEmpId, companyId: concCompId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
      ],
    })

    await db.statutoryProfile.createMany({
      data: allEmployeeIds.map((employeeId) => ({
        employeeId,
        tdsRegime: 'NEW',
        pfApplicable: false,
        esiApplicable: false,
      })),
    })

    const structureSpecs: Array<[string, string, string]> = [
      [ownerEmpId, lqsId, '90000.00'],
      [shared1EmpId, lqsId, '50000.00'],
      [shared1EmpId, lkeId, '60000.00'],
      [shared1EmpId, ybwId, '40000.00'],
      [shared2EmpId, lqsId, '45000.00'],
      [shared2EmpId, lkeId, '60000.00'],
      [shared2EmpId, ybwId, '30000.00'],
      [peerLqsEmpId, lqsId, '30000.00'],
      [peerLkeEmpId, lkeId, '35000.00'],
      [peerYbwEmpId, ybwId, '25000.00'],
      [concActiveEmpId, concCompId, '30000.00'],
      [concExitEmpId, concCompId, '40000.00'],
    ]
    for (const [employeeId, companyId, amount] of structureSpecs) {
      await db.salaryStructure.create({
        data: {
          employeeId,
          companyId,
          effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
          components: {
            create: [
              { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal(amount), isTaxable: true, isStatutory: true },
            ],
          },
        },
      })
    }

    // Seed attendance for Aug, Sep, Oct, Nov 2026
    for (const m of [8, 9, 10, 11]) {
      await seedAttendance(ownerEmpId, lqsId, 2026, m)
      await seedAttendance(shared1EmpId, lqsId, 2026, m)
      await seedAttendance(shared1EmpId, lkeId, 2026, m)
      await seedAttendance(shared1EmpId, ybwId, 2026, m)
      await seedAttendance(shared2EmpId, lqsId, 2026, m)
      await seedAttendance(shared2EmpId, lkeId, 2026, m)
      await seedAttendance(shared2EmpId, ybwId, 2026, m)
      await seedAttendance(peerLqsEmpId, lqsId, 2026, m)
      await seedAttendance(peerLkeEmpId, lkeId, 2026, m)
      await seedAttendance(peerYbwEmpId, ybwId, 2026, m)
      await seedAttendance(concActiveEmpId, concCompId, 2026, m)
      await seedAttendance(concExitEmpId, concCompId, 2026, m)
    }

    const r1 = await db.employeeExitRecord.create({
      data: {
        employeeId: shared1EmpId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [lqsId],
        effectiveDate: new Date('2026-09-15T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'Synthetic OPT-04B shared exit test (LQS)',
      },
    })
    lqsShared1ExitRecordId = r1.id

    const s2lqs = await db.employeeExitRecord.create({
      data: {
        employeeId: shared2EmpId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [lqsId],
        effectiveDate: new Date('2026-08-15T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'Synthetic OPT-04B staggered exit test (LQS)',
      },
    })
    shared2ExitLqsId = s2lqs.id

    const s2lke = await db.employeeExitRecord.create({
      data: {
        employeeId: shared2EmpId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [lkeId],
        effectiveDate: new Date('2026-09-20T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'Synthetic OPT-04B staggered exit test (LKE)',
      },
    })
    shared2ExitLkeId = s2lke.id

    const s2ybw = await db.employeeExitRecord.create({
      data: {
        employeeId: shared2EmpId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [ybwId],
        effectiveDate: new Date('2026-10-10T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'Synthetic OPT-04B staggered exit test (YBW)',
      },
    })
    shared2ExitYbwId = s2ybw.id
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: allUserIds } } })
    await db.notification.deleteMany({ where: { userId: { in: allUserIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: allCompanyIds } } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: allEmployeeIds } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employeeExitRecord.deleteMany({ where: { employeeId: { in: allEmployeeIds } } })
    await db.salaryComponent.deleteMany({ where: { structure: { companyId: { in: allCompanyIds } } } })
    await db.salaryStructure.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: allEmployeeIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employee.deleteMany({ where: { id: { in: allEmployeeIds } } })
    await db.user.deleteMany({ where: { id: { in: allUserIds } } })
    await db.company.deleteMany({ where: { id: { in: allCompanyIds } } })
    await db.$disconnect()
  })

  it('1. single-company exit (LQS) prorates exit month, excludes subsequent month, keeps historical full month, and leaves LKE & YBW uninterrupted', async () => {
    currentSession = { user: { id: saUserId } }

    // Complete shared1 exit from LQS on 2026-09-15
    const exitRes = await actExitPATCH(
      jsonReq(`/api/employees/${shared1EmpId}/lifecycle/exits/${lqsShared1ExitRecordId}`, 'PATCH', {
        action: 'COMPLETE_EXIT',
        actualLastWorkingDate: '2026-09-15',
      }),
      { params: Promise.resolve({ id: shared1EmpId, exitId: lqsShared1ExitRecordId }) }
    )
    expect(exitRes.status).toBe(200)

    const sh1After = await db.employee.findUniqueOrThrow({
      where: { id: shared1EmpId },
      include: { assignments: true },
    })
    expect(sh1After.status).toBe('ACTIVE')
    expect(sh1After.exitDate).toBeNull()
    expect(sh1After.assignments.find((a) => a.companyId === lqsId)?.isActive).toBe(false)
    expect(sh1After.assignments.find((a) => a.companyId === lkeId)?.isActive).toBe(true)
    expect(sh1After.assignments.find((a) => a.companyId === ybwId)?.isActive).toBe(true)

    // Complete shared2 staggered exits across ALL 3 companies on different dates
    for (const [exitId, date] of [
      [shared2ExitLqsId, '2026-08-15'],
      [shared2ExitLkeId, '2026-09-20'],
      [shared2ExitYbwId, '2026-10-10'],
    ] as const) {
      const res = await actExitPATCH(
        jsonReq(`/api/employees/${shared2EmpId}/lifecycle/exits/${exitId}`, 'PATCH', {
          action: 'COMPLETE_EXIT',
          actualLastWorkingDate: date,
        }),
        { params: Promise.resolve({ id: shared2EmpId, exitId }) }
      )
      expect(res.status).toBe(200)
    }

    const sh2After = await db.employee.findUniqueOrThrow({ where: { id: shared2EmpId } })
    expect(sh2After.status).toBe('INACTIVE')
    expect(sh2After.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-10')

    // LQS 2026-08 (pre-exit for shared1, exit-month Aug 15 for shared2 — must NOT leak global Oct 10 exitDate!)
    const lqsAugRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lqsId, month: 8, year: 2026 }))
    expect(lqsAugRes.status).toBe(200)
    const lqsAugJson = (await lqsAugRes.json()) as { data: { id: string } }
    const lqsAugLines = await db.payrollLine.findMany({ where: { runId: lqsAugJson.data.id } })
    expect(lqsAugLines.find((l) => l.employeeId === ownerEmpId)).toBeUndefined()
    expect(lqsAugLines.find((l) => l.employeeId === shared1EmpId)?.gross.toFixed(2)).toBe('50000.00')
    expect(lqsAugLines.find((l) => l.employeeId === peerLqsEmpId)?.gross.toFixed(2)).toBe('30000.00')
    // Aug 2026 has 31 days; exited Aug 15 => unworkedCalendarDays=16, FIXED_30 unworkedBasisDays=round(16*30/31,2)=15.48, paidDays=14.52
    const sh2LqsAug = lqsAugLines.find((l) => l.employeeId === shared2EmpId)
    expect(sh2LqsAug).toBeDefined()
    expect(sh2LqsAug?.daysPaid.toFixed(2)).toBe('14.52')
    expect(sh2LqsAug?.gross.toFixed(2)).toBe('21780.00')
    await assertRunTotalsMatchLines(lqsAugJson.data.id)

    // LQS 2026-09 (exit-month Sep 15 for shared1; subsequent month for shared2 -> MUST exclude shared2!)
    const lqsSepRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lqsId, month: 9, year: 2026 }))
    expect(lqsSepRes.status).toBe(200)
    const lqsSepJson = (await lqsSepRes.json()) as { data: { id: string } }
    const lqsSepLines = await db.payrollLine.findMany({ where: { runId: lqsSepJson.data.id } })
    const sh1LqsSep = lqsSepLines.find((l) => l.employeeId === shared1EmpId)
    expect(sh1LqsSep).toBeDefined()
    expect(sh1LqsSep?.daysPaid.toFixed(2)).toBe('15.00')
    expect(sh1LqsSep?.gross.toFixed(2)).toBe('25000.00')
    expect(lqsSepLines.find((l) => l.employeeId === shared2EmpId)).toBeUndefined()
    expect(lqsSepLines.find((l) => l.employeeId === peerLqsEmpId)?.gross.toFixed(2)).toBe('30000.00')
    await assertRunTotalsMatchLines(lqsSepJson.data.id)

    // Transition LQS 2026-09 DRAFT -> LOCKED -> PROCESSED (revalidation paths must keep exit-month proration!)
    const lockRes = await payrollPATCH(
      jsonReq(`/api/payroll?runId=${lqsSepJson.data.id}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED })
    )
    expect(lockRes.status).toBe(200)
    const procRes = await payrollPATCH(
      jsonReq(`/api/payroll?runId=${lqsSepJson.data.id}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED })
    )
    expect(procRes.status).toBe(200)
    const sh1LqsSepAfterProc = await db.payrollLine.findUniqueOrThrow({
      where: { runId_employeeId: { runId: lqsSepJson.data.id, employeeId: shared1EmpId } },
    })
    expect(sh1LqsSepAfterProc.gross.toFixed(2)).toBe('25000.00')
    expect(sh1LqsSepAfterProc.daysPaid.toFixed(2)).toBe('15.00')
    await assertRunTotalsMatchLines(lqsSepJson.data.id)

    // LQS 2026-10 (subsequent month for both shared1 and shared2 -> MUST exclude both!)
    const lqsOctRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lqsId, month: 10, year: 2026 }))
    expect(lqsOctRes.status).toBe(200)
    const lqsOctJson = (await lqsOctRes.json()) as { data: { id: string } }
    const lqsOctLines = await db.payrollLine.findMany({ where: { runId: lqsOctJson.data.id } })
    expect(lqsOctLines.find((l) => l.employeeId === shared1EmpId)).toBeUndefined()
    expect(lqsOctLines.find((l) => l.employeeId === shared2EmpId)).toBeUndefined()
    expect(lqsOctLines.find((l) => l.employeeId === peerLqsEmpId)?.gross.toFixed(2)).toBe('30000.00')
    await assertRunTotalsMatchLines(lqsOctJson.data.id)

    // LKE 2026-09 (shared1 uninterrupted full ₹60k; shared2 exit-month Sep 20 -> ₹40k)
    const lkeSepRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lkeId, month: 9, year: 2026 }))
    expect(lkeSepRes.status).toBe(200)
    const lkeSepJson = (await lkeSepRes.json()) as { data: { id: string } }
    const lkeSepLines = await db.payrollLine.findMany({ where: { runId: lkeSepJson.data.id } })
    expect(lkeSepLines.find((l) => l.employeeId === shared1EmpId)?.gross.toFixed(2)).toBe('60000.00')
    expect(lkeSepLines.find((l) => l.employeeId === shared2EmpId)?.daysPaid.toFixed(2)).toBe('20.00')
    expect(lkeSepLines.find((l) => l.employeeId === shared2EmpId)?.gross.toFixed(2)).toBe('40000.00')
    expect(lkeSepLines.find((l) => l.employeeId === peerLkeEmpId)?.gross.toFixed(2)).toBe('35000.00')
    await assertRunTotalsMatchLines(lkeSepJson.data.id)

    // LKE 2026-10 (shared1 uninterrupted full ₹60k; shared2 excluded)
    const lkeOctRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lkeId, month: 10, year: 2026 }))
    expect(lkeOctRes.status).toBe(200)
    const lkeOctJson = (await lkeOctRes.json()) as { data: { id: string } }
    const lkeOctLines = await db.payrollLine.findMany({ where: { runId: lkeOctJson.data.id } })
    expect(lkeOctLines.find((l) => l.employeeId === shared1EmpId)?.gross.toFixed(2)).toBe('60000.00')
    expect(lkeOctLines.find((l) => l.employeeId === shared2EmpId)).toBeUndefined()
    await assertRunTotalsMatchLines(lkeOctJson.data.id)

    // YBW 2026-09 (shared1 uses per-company joinedAt 2026-09-16 -> 15 paid days, ₹20,000.00!)
    const ybwSepRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: ybwId, month: 9, year: 2026 }))
    expect(ybwSepRes.status).toBe(200)
    const ybwSepJson = (await ybwSepRes.json()) as { data: { id: string } }
    const ybwSepLines = await db.payrollLine.findMany({ where: { runId: ybwSepJson.data.id } })
    expect(ybwSepLines.find((l) => l.employeeId === shared1EmpId)?.daysPaid.toFixed(2)).toBe('15.00')
    expect(ybwSepLines.find((l) => l.employeeId === shared1EmpId)?.gross.toFixed(2)).toBe('20000.00')
    expect(ybwSepLines.find((l) => l.employeeId === shared2EmpId)?.gross.toFixed(2)).toBe('30000.00')
    await assertRunTotalsMatchLines(ybwSepJson.data.id)

    // YBW 2026-10 (shared1 full ₹40k; shared2 exit-month Oct 10)
    const ybwOctRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: ybwId, month: 10, year: 2026 }))
    expect(ybwOctRes.status).toBe(200)
    const ybwOctJson = (await ybwOctRes.json()) as { data: { id: string } }
    const ybwOctLines = await db.payrollLine.findMany({ where: { runId: ybwOctJson.data.id } })
    expect(ybwOctLines.find((l) => l.employeeId === shared1EmpId)?.gross.toFixed(2)).toBe('40000.00')
    expect(ybwOctLines.find((l) => l.employeeId === shared2EmpId)).toBeDefined()
    expect(ybwOctLines.find((l) => l.employeeId === peerYbwEmpId)?.gross.toFixed(2)).toBe('25000.00')
    await assertRunTotalsMatchLines(ybwOctJson.data.id)

    // YBW 2026-11 (shared1 full ₹40k; shared2 excluded)
    const ybwNovRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: ybwId, month: 11, year: 2026 }))
    expect(ybwNovRes.status).toBe(200)
    const ybwNovJson = (await ybwNovRes.json()) as { data: { id: string } }
    const ybwNovLines = await db.payrollLine.findMany({ where: { runId: ybwNovJson.data.id } })
    expect(ybwNovLines.find((l) => l.employeeId === shared1EmpId)?.gross.toFixed(2)).toBe('40000.00')
    expect(ybwNovLines.find((l) => l.employeeId === shared2EmpId)).toBeUndefined()
    await assertRunTotalsMatchLines(ybwNovJson.data.id)

    // Exceptions for LQS 2026-10 must NOT flag exited shared1 or shared2
    await db.attendance.deleteMany({
      where: { companyId: lqsId, employeeId: { in: [shared1EmpId, shared2EmpId] }, date: { gte: new Date('2026-10-01T00:00:00.000Z') } },
    })
    const lqsOctExceptions = await getUnresolvedAttendanceExceptions(lqsId, 10, 2026)
    expect(lqsOctExceptions.filter((e) => e.employeeId === shared1EmpId || e.employeeId === shared2EmpId)).toEqual([])

    // recalculateDraftEmployeeLine for LQS 2026-10 (DRAFT) returns NOT_EMPLOYED for shared1
    await db.payrollLine.create({
      data: {
        runId: lqsOctJson.data.id,
        employeeId: shared1EmpId,
        gross: new Prisma.Decimal('50000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        tds: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('50000.00'),
        daysPaid: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
      },
    })
    const recalcResult = await db.$transaction((tx) =>
      recalculateDraftEmployeeLine(tx, {
        run: { id: lqsOctJson.data.id, companyId: lqsId, month: 10, year: 2026, status: PAYROLL_STATUS.DRAFT },
        employeeId: shared1EmpId,
        userId: saUserId,
      })
    )
    expect(recalcResult).toEqual({ recalculated: false, reason: 'NOT_EMPLOYED' })
    await db.payrollLine.delete({
      where: { runId_employeeId: { runId: lqsOctJson.data.id, employeeId: shared1EmpId } },
    })

    // computeFinalPeriodSalary uses per-company assignment.joinedAt (YBW joined 2026-09-16)
    const sh1Full = await db.employee.findUniqueOrThrow({
      where: { id: shared1EmpId },
      include: {
        assignments: { select: { companyId: true, isActive: true, joinedAt: true, endedAt: true } },
        salaryStructures: { include: { components: true } },
        salaryRevisions: true,
        statutoryProfile: true,
      },
    })
    const finalSal = await db.$transaction((tx) =>
      computeFinalPeriodSalary(tx, {
        caseId: 'synthetic-ybw-case',
        company: { id: ybwId, timezone: 'Asia/Kolkata' },
        employee: sh1Full,
        exitDate: new Date('2026-09-30T00:00:00.000Z'),
      })
    )
    expect(finalSal.draft.daysPaid.toFixed(2)).toBe('15.00')
    expect(finalSal.draft.gross.toFixed(2)).toBe('20000.00')
  })

  it('2. unauthorized company payroll generation returns 403 and causes zero DB mutations', async () => {
    currentSession = { user: { id: lqsAdminUserId } }
    const beforeCount = await db.payrollRun.count({ where: { companyId: lkeId } })
    const res = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lkeId, month: 11, year: 2026 }))
    expect(res.status).toBe(403)
    const afterCount = await db.payrollRun.count({ where: { companyId: lkeId } })
    expect(afterCount).toBe(beforeCount)
  })

  it('3. serializes concurrent assignment exit against generatePayrollRun via transactional FOR SHARE revalidation', async () => {
    currentSession = { user: { id: saUserId } }

    let releaseExitTx!: () => void
    let exitLockedRow!: () => void
    const exitRowLocked = new Promise<void>((resolve) => {
      exitLockedRow = resolve
    })
    const waitToCommitExit = new Promise<void>((resolve) => {
      releaseExitTx = resolve
    })

    const exitTxPromise = db.$transaction(async (tx) => {
      await tx.employeeCompanyAssignment.update({
        where: { employeeId_companyId: { employeeId: concExitEmpId, companyId: concCompId } },
        data: { isActive: false, isPrimary: false, endedAt: new Date('2026-09-15T00:00:00.000Z') },
      })
      exitLockedRow()
      await waitToCommitExit
    })

    await exitRowLocked

    const genPromise = generatePayrollRun({
      auth: { userId: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null, email: `sa_${suffix}@o4b.test`, name: 'OPT04B SA' },
      scopedIds: null,
      companyId: concCompId,
      month: 10,
      year: 2026,
    })

    // Hold lock briefly so generatePayrollRun hits FOR SHARE wait (if wired), then commit exit
    await new Promise((resolve) => setTimeout(resolve, 150))
    releaseExitTx()

    const [, genResult] = await Promise.all([exitTxPromise, genPromise])
    const lines = await db.payrollLine.findMany({ where: { runId: genResult.run.id } })
    expect(lines.find((l) => l.employeeId === concActiveEmpId)?.gross.toFixed(2)).toBe('30000.00')
    expect(lines.find((l) => l.employeeId === concExitEmpId)).toBeUndefined()
    await assertRunTotalsMatchLines(genResult.run.id)
  })
})
