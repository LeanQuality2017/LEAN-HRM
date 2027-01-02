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

import * as auditModule from '@/lib/audit'
import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { EXIT_STATUS, EXIT_TYPE, ROLES } from '@/lib/constants'
import { POST as settlementPOST } from '@/app/api/payroll/settlement/route'
import { POST as payrollPOST } from '@/app/api/payroll/route'
import { PATCH as actExitPATCH } from '@/app/api/employees/[id]/lifecycle/exits/[exitId]/route'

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
  month: number
) {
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

describe('OPT-04B.1: Deterministic exit-date integrity & historical settlement after full exit (unihr_test)', () => {
  const suffix = `o4b1_${Date.now().toString().slice(-6)}`
  const lqsId = `${suffix}_lqs`
  const lkeId = `${suffix}_lke`
  const ybwId = `${suffix}_ybw`

  const saUserId = `${suffix}_sa_u`
  const hrLqsUserId = `${suffix}_hrq_u`
  const empOrdABUserId = `${suffix}_ab_u` // Oct then Sep (F&F)
  const empOrdBAUserId = `${suffix}_ba_u` // Sep then Oct (F&F)
  const empLcOrdUserId = `${suffix}_lc_u` // Oct then Sep (Lifecycle COMPLETE_EXIT)
  const empConcUserId = `${suffix}_cc_u` // Concurrent Oct + Sep (F&F)
  const empHistUserId = `${suffix}_hs_u` // Full Lifecycle exit, then historical F&F
  const emp3CoUserId = `${suffix}_3c_u` // 3-company partial & complete exit
  const empRbUserId = `${suffix}_rb_u` // Rollback & single-co conflict

  const empOrdABId = `${suffix}_ab_e`
  const empOrdBAId = `${suffix}_ba_e`
  const empLcOrdId = `${suffix}_lc_e`
  const empConcId = `${suffix}_cc_e`
  const empHistId = `${suffix}_hs_e`
  const emp3CoId = `${suffix}_3c_e`
  const empRbId = `${suffix}_rb_e`

  const allCompanyIds = [lqsId, lkeId, ybwId]
  const allUserIds = [
    saUserId,
    hrLqsUserId,
    empOrdABUserId,
    empOrdBAUserId,
    empLcOrdUserId,
    empConcUserId,
    empHistUserId,
    emp3CoUserId,
    empRbUserId,
  ]
  const allEmployeeIds = [
    empOrdABId,
    empOrdBAId,
    empLcOrdId,
    empConcId,
    empHistId,
    emp3CoId,
    empRbId,
  ]

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const pwd = hashPassword('Opt04b1Test!1')

    await db.company.createMany({
      data: [
        { id: lqsId, name: `OPT04B1 LQS ${suffix}`, code: `Q1B${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: lkeId, name: `OPT04B1 LKE ${suffix}`, code: `K1B${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: ybwId, name: `OPT04B1 YBW ${suffix}`, code: `Y1B${suffix.slice(-5)}`, type: 'INSTITUTE', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
      ],
    })

    await db.companyPayRule.createMany({
      data: [
        { companyId: lqsId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: lkeId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: ybwId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@o4b1.test`, name: 'OPT04B1 SA', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
        { id: hrLqsUserId, email: `hrq_${suffix}@o4b1.test`, name: 'OPT04B1 HR LQS', role: ROLES.HR, passwordHash: pwd, isActive: true },
        { id: empOrdABUserId, email: `ab_${suffix}@o4b1.test`, name: 'Emp Ord AB', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: empOrdBAUserId, email: `ba_${suffix}@o4b1.test`, name: 'Emp Ord BA', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: empLcOrdUserId, email: `lc_${suffix}@o4b1.test`, name: 'Emp LC Ord', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: empConcUserId, email: `cc_${suffix}@o4b1.test`, name: 'Emp Conc', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: empHistUserId, email: `hs_${suffix}@o4b1.test`, name: 'Emp Hist', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: emp3CoUserId, email: `3c_${suffix}@o4b1.test`, name: 'Emp 3Co', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: empRbUserId, email: `rb_${suffix}@o4b1.test`, name: 'Emp RB', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [{ userId: hrLqsUserId, companyId: lqsId }],
    })

    await db.employee.createMany({
      data: [
        { id: empOrdABId, userId: empOrdABUserId, employeeCode: `O1A${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        { id: empOrdBAId, userId: empOrdBAUserId, employeeCode: `O1B${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        { id: empLcOrdId, userId: empLcOrdUserId, employeeCode: `O1L${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        { id: empConcId, userId: empConcUserId, employeeCode: `O1C${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        { id: empHistId, userId: empHistUserId, employeeCode: `O1H${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('50000.00') },
        { id: emp3CoId, userId: emp3CoUserId, employeeCode: `O1T${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('45000.00') },
        { id: empRbId, userId: empRbUserId, employeeCode: `O1R${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('30000.00') },
      ],
    })

    const join = new Date('2025-01-01T00:00:00.000Z')
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empOrdABId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: join },
        { employeeId: empOrdABId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: join },
        { employeeId: empOrdBAId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: join },
        { employeeId: empOrdBAId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: join },
        { employeeId: empLcOrdId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: join },
        { employeeId: empLcOrdId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: join },
        { employeeId: empConcId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: join },
        { employeeId: empConcId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: join },
        { employeeId: empHistId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: join },
        { employeeId: empHistId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: join },
        { employeeId: emp3CoId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: join },
        { employeeId: emp3CoId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: join },
        { employeeId: emp3CoId, companyId: ybwId, isPrimary: false, isActive: true, joinedAt: join },
        { employeeId: empRbId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: join },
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

    // Salary structure for payroll eligibility verification on empHistId
    for (const [companyId, amount] of [
      [lqsId, '45000.00'],
      [lkeId, '60000.00'],
    ] as const) {
      await db.salaryStructure.create({
        data: {
          employeeId: empHistId,
          companyId,
          effectiveFrom: join,
          components: {
            create: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal(amount), isTaxable: true, isStatutory: true }],
          },
        },
      })
    }
    for (const m of [9, 10, 11]) {
      await seedAttendance(empHistId, lqsId, 2026, m)
      await seedAttendance(empHistId, lkeId, 2026, m)
    }
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: allUserIds } } })
    await db.notification.deleteMany({ where: { userId: { in: allUserIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: allCompanyIds } } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: allCompanyIds } } })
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

  it('1. September exit processed after October exit sets global exitDate to October (and reverse order produces identical state)', async () => {
    currentSession = { user: { id: saUserId } }

    // Order A: October (LKE 2026-10-25) FIRST, September (LQS 2026-09-15) SECOND
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lkeId, employeeId: empOrdABId, exitDate: '2026-10-25' }))).status).toBe(201)
    expect((await db.employee.findUniqueOrThrow({ where: { id: empOrdABId } })).exitDate).toBeNull()
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: empOrdABId, exitDate: '2026-09-15' }))).status).toBe(201)

    // Order B (reverse): September (LQS 2026-09-15) FIRST, October (LKE 2026-10-25) SECOND
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: empOrdBAId, exitDate: '2026-09-15' }))).status).toBe(201)
    expect((await db.employee.findUniqueOrThrow({ where: { id: empOrdBAId } })).exitDate).toBeNull()
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lkeId, employeeId: empOrdBAId, exitDate: '2026-10-25' }))).status).toBe(201)

    const [empAB, empBA] = await Promise.all([
      db.employee.findUniqueOrThrow({ where: { id: empOrdABId }, include: { assignments: true, user: { select: { isActive: true } } } }),
      db.employee.findUniqueOrThrow({ where: { id: empOrdBAId }, include: { assignments: true, user: { select: { isActive: true } } } }),
    ])

    const snapshot = (emp: typeof empAB) => ({
      exitDate: emp.exitDate?.toISOString().slice(0, 10) ?? null,
      status: emp.status,
      userIsActive: emp.user.isActive,
      assignments: emp.assignments
        .map((a) => ({
          companyId: a.companyId,
          isActive: a.isActive,
          endedAt: a.endedAt?.toISOString().slice(0, 10) ?? null,
        }))
        .sort((a, b) => a.companyId.localeCompare(b.companyId)),
    })

    expect(snapshot(empAB)).toEqual({
      exitDate: '2026-10-25',
      status: 'ACTIVE',
      userIsActive: true,
      assignments: [
        { companyId: lkeId, isActive: true, endedAt: '2026-10-25' },
        { companyId: lqsId, isActive: true, endedAt: '2026-09-15' },
      ],
    })
    expect(snapshot(empAB)).toEqual(snapshot(empBA))

    // Lifecycle COMPLETE_EXIT order: LKE (2026-10-25) FIRST, then LQS (2026-09-15) SECOND
    const exitLke = await db.employeeExitRecord.create({
      data: {
        employeeId: empLcOrdId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [lkeId],
        effectiveDate: new Date('2026-10-25T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'LKE October exit before LQS September exit',
      },
    })
    const exitLqs = await db.employeeExitRecord.create({
      data: {
        employeeId: empLcOrdId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [lqsId],
        effectiveDate: new Date('2026-09-15T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'LQS September exit completed after October exit',
      },
    })
    expect((await actExitPATCH(jsonReq(`/api/employees/${empLcOrdId}/lifecycle/exits/${exitLke.id}`, 'PATCH', { action: 'COMPLETE_EXIT', actualLastWorkingDate: '2026-10-25' }), { params: Promise.resolve({ id: empLcOrdId, exitId: exitLke.id }) })).status).toBe(200)
    expect((await db.employee.findUniqueOrThrow({ where: { id: empLcOrdId } })).exitDate).toBeNull()
    expect((await actExitPATCH(jsonReq(`/api/employees/${empLcOrdId}/lifecycle/exits/${exitLqs.id}`, 'PATCH', { action: 'COMPLETE_EXIT', actualLastWorkingDate: '2026-09-15' }), { params: Promise.resolve({ id: empLcOrdId, exitId: exitLqs.id }) })).status).toBe(200)

    const lcAfter = await db.employee.findUniqueOrThrow({ where: { id: empLcOrdId }, include: { user: { select: { isActive: true } } } })
    expect(lcAfter.status).toBe('INACTIVE')
    expect(lcAfter.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(lcAfter.user.isActive).toBe(true)
  })

  it('2. concurrent different-company settlements deterministically set global exitDate to latest date', async () => {
    currentSession = { user: { id: saUserId } }

    const [rLke, rLqs] = await Promise.all([
      settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lkeId, employeeId: empConcId, exitDate: '2026-10-25' })),
      settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: empConcId, exitDate: '2026-09-15' })),
    ])
    expect([rLke.status, rLqs.status]).toEqual([201, 201])

    const emp = await db.employee.findUniqueOrThrow({
      where: { id: empConcId },
      include: { assignments: true, user: { select: { isActive: true } } },
    })
    expect(emp.assignments.find((a) => a.companyId === lqsId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-09-15')
    expect(emp.assignments.find((a) => a.companyId === lkeId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(emp.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(emp.user.isActive).toBe(true)
  })

  it('3. allows historical company settlement after full lifecycle exit without overwriting lifecycle state or triggering false 409', async () => {
    currentSession = { user: { id: saUserId } }

    const exitLqs = await db.employeeExitRecord.create({
      data: {
        employeeId: empHistId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [lqsId],
        effectiveDate: new Date('2026-09-15T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'LQS exit first',
      },
    })
    const exitLke = await db.employeeExitRecord.create({
      data: {
        employeeId: empHistId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [lkeId],
        effectiveDate: new Date('2026-10-25T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'LKE exit second completing full exit',
      },
    })

    expect((await actExitPATCH(jsonReq(`/api/employees/${empHistId}/lifecycle/exits/${exitLqs.id}`, 'PATCH', { action: 'COMPLETE_EXIT', actualLastWorkingDate: '2026-09-15' }), { params: Promise.resolve({ id: empHistId, exitId: exitLqs.id }) })).status).toBe(200)
    expect((await actExitPATCH(jsonReq(`/api/employees/${empHistId}/lifecycle/exits/${exitLke.id}`, 'PATCH', { action: 'COMPLETE_EXIT', actualLastWorkingDate: '2026-10-25' }), { params: Promise.resolve({ id: empHistId, exitId: exitLke.id }) })).status).toBe(200)

    const beforeHist = await db.employee.findUniqueOrThrow({ where: { id: empHistId } })
    expect(beforeHist.status).toBe('INACTIVE')
    expect(beforeHist.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-25')

    // Historical LQS settlement (2026-09-15) after full exit (global exitDate 2026-10-25) MUST succeed (201, NOT 409)
    currentSession = { user: { id: hrLqsUserId } }
    const histLqsRes = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: lqsId,
        employeeId: empHistId,
        exitDate: '2026-09-15',
      })
    )
    expect(histLqsRes.status).toBe(201)

    // Wrong date matching global exitDate (2026-10-25) or arbitrary date (2026-09-20) MUST still be 409 for LQS
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: empHistId, exitDate: '2026-10-25' }))).status).toBe(409)
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: empHistId, exitDate: '2026-09-20' }))).status).toBe(409)
    // Duplicate LQS settlement MUST still be 409
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: empHistId, exitDate: '2026-09-15' }))).status).toBe(409)

    // Lifecycle history MUST remain untouched
    const afterHist = await db.employee.findUniqueOrThrow({
      where: { id: empHistId },
      include: { assignments: true, user: { select: { isActive: true } } },
    })
    expect(afterHist.status).toBe('INACTIVE')
    expect(afterHist.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(afterHist.user.isActive).toBe(true)
    expect(afterHist.assignments.find((a) => a.companyId === lqsId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-09-15')
    expect(afterHist.assignments.find((a) => a.companyId === lkeId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-10-25')

    // Payroll eligibility preserved: LQS Sep prorated (15d), LQS Oct excluded; LKE Oct prorated (25d), LKE Nov excluded
    currentSession = { user: { id: saUserId } }
    const lqsSep = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lqsId, month: 9, year: 2026 }))
    expect(lqsSep.status).toBe(200)
    const lqsSepLine = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: ((await lqsSep.json()) as { data: { id: string } }).data.id, employeeId: empHistId } } })
    expect(lqsSepLine?.daysPaid.toFixed(2)).toBe('15.00')
    expect(lqsSepLine?.gross.toFixed(2)).toBe('22500.00')

    const lqsOct = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lqsId, month: 10, year: 2026 }))
    expect(lqsOct.status).toBe(200)
    expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: ((await lqsOct.json()) as { data: { id: string } }).data.id, employeeId: empHistId } } })).toBeNull()

    const lkeOct = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lkeId, month: 10, year: 2026 }))
    expect(lkeOct.status).toBe(200)
    const lkeOctLine = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: ((await lkeOct.json()) as { data: { id: string } }).data.id, employeeId: empHistId } } })
    expect(lkeOctLine?.daysPaid.toFixed(2)).toBe('24.19')
    expect(lkeOctLine?.gross.toFixed(2)).toBe('48380.00')

    const lkeNov = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lkeId, month: 11, year: 2026 }))
    expect(lkeNov.status).toBe(200)
    expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: ((await lkeNov.json()) as { data: { id: string } }).data.id, employeeId: empHistId } } })).toBeNull()
  })

  it('4. three-company partial and complete exit keeps global exitDate null until last company ends, then picks latest date', async () => {
    currentSession = { user: { id: saUserId } }

    // End LKE Oct 25 -> global remains null
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lkeId, employeeId: emp3CoId, exitDate: '2026-10-25' }))).status).toBe(201)
    expect((await db.employee.findUniqueOrThrow({ where: { id: emp3CoId } })).exitDate).toBeNull()

    // End LQS Sep 15 -> YBW still active -> global remains null
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: emp3CoId, exitDate: '2026-09-15' }))).status).toBe(201)
    expect((await db.employee.findUniqueOrThrow({ where: { id: emp3CoId } })).exitDate).toBeNull()

    // End YBW Aug 20 (earliest date, submitted LAST) -> global MUST be 2026-10-25
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: ybwId, employeeId: emp3CoId, exitDate: '2026-08-20' }))).status).toBe(201)
    const after3 = await db.employee.findUniqueOrThrow({
      where: { id: emp3CoId },
      include: { assignments: true, user: { select: { isActive: true } } },
    })
    expect(after3.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(after3.status).toBe('ACTIVE')
    expect(after3.user.isActive).toBe(true)
    expect(after3.assignments.find((a) => a.companyId === lkeId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(after3.assignments.find((a) => a.companyId === lqsId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-09-15')
    expect(after3.assignments.find((a) => a.companyId === ybwId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-08-20')
  })

  it('5. rejects conflicting assignment/legacy dates and rolls back atomically on transaction failure', async () => {
    currentSession = { user: { id: saUserId } }

    // Legacy single-company global exitDate present with assignment.endedAt = null
    await db.employee.update({
      where: { id: empRbId },
      data: { exitDate: new Date('2026-09-10T00:00:00.000Z') },
    })
    expect((await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: empRbId, exitDate: '2026-09-15' }))).status).toBe(409)
    expect(await db.fullAndFinalCase.count({ where: { employeeId: empRbId } })).toBe(0)
    expect((await db.employeeCompanyAssignment.findFirstOrThrow({ where: { employeeId: empRbId, companyId: lqsId } })).endedAt).toBeNull()

    // Reset global exitDate and simulate in-transaction audit write failure -> full rollback
    await db.employee.update({ where: { id: empRbId }, data: { exitDate: null } })
    const spy = vi.spyOn(auditModule, 'logAudit').mockRejectedValueOnce(new Error('Simulated tx audit failure'))
    try {
      const failedRes = await settlementPOST(
        jsonReq('/api/payroll/settlement', 'POST', {
          companyId: lqsId,
          employeeId: empRbId,
          exitDate: '2026-09-15',
        })
      )
      expect(failedRes.status).toBe(500)
    } finally {
      spy.mockRestore()
    }

    expect(await db.fullAndFinalCase.count({ where: { employeeId: empRbId } })).toBe(0)
    expect((await db.employeeCompanyAssignment.findFirstOrThrow({ where: { employeeId: empRbId, companyId: lqsId } })).endedAt).toBeNull()
    expect((await db.employee.findUniqueOrThrow({ where: { id: empRbId } })).exitDate).toBeNull()
  })
})