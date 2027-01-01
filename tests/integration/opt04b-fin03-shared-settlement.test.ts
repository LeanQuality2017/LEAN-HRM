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
import { AUDIT_ACTIONS, EXIT_STATUS, EXIT_TYPE, ROLES } from '@/lib/constants'
import { POST as settlementPOST } from '@/app/api/payroll/settlement/route'
import { POST as payrollPOST } from '@/app/api/payroll/route'
import { PATCH as actExitPATCH } from '@/app/api/employees/[id]/lifecycle/exits/[exitId]/route'
import { POST as rejoinPOST } from '@/app/api/employees/[id]/lifecycle/rejoin/route'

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
  fromDay = 1
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = fromDay; d <= daysInMonth; d++) {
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

describe('OPT-04B FIN-03: Shared-employee F&F exitDate isolation (unihr_test)', () => {
  const suffix = `o4b3_${Date.now().toString().slice(-6)}`
  const lqsId = `${suffix}_lqs`
  const lkeId = `${suffix}_lke`
  const ybwId = `${suffix}_ybw`

  const saUserId = `${suffix}_sa_u`
  const hrLqsUserId = `${suffix}_hrq_u`
  const hrLkeUserId = `${suffix}_hrk_u`
  const hrYbwUserId = `${suffix}_hry_u`
  const ownerEmpUserId = `${suffix}_own_u`
  const sharedUserId = `${suffix}_sh_u`
  const concSharedUserId = `${suffix}_csh_u`
  const singleUserId = `${suffix}_sng_u`
  const rehirePrevUserId = `${suffix}_rhp_u`
  const peerLqsUserId = `${suffix}_pq_u`
  const peerLkeUserId = `${suffix}_pk_u`
  const peerYbwUserId = `${suffix}_py_u`

  const ownerEmpId = `${suffix}_own_e`
  const sharedEmpId = `${suffix}_sh_e`
  const concSharedEmpId = `${suffix}_csh_e`
  const singleEmpId = `${suffix}_sng_e`
  const rehirePrevEmpId = `${suffix}_rhp_e`
  const peerLqsEmpId = `${suffix}_pq_e`
  const peerLkeEmpId = `${suffix}_pk_e`
  const peerYbwEmpId = `${suffix}_py_e`

  const createdRejoinUserIds: string[] = []
  const createdRejoinEmpIds: string[] = []

  const allCompanyIds = [lqsId, lkeId, ybwId]
  const allUserIds = [
    saUserId,
    hrLqsUserId,
    hrLkeUserId,
    hrYbwUserId,
    ownerEmpUserId,
    sharedUserId,
    concSharedUserId,
    singleUserId,
    rehirePrevUserId,
    peerLqsUserId,
    peerLkeUserId,
    peerYbwUserId,
  ]
  const allEmployeeIds = [
    ownerEmpId,
    sharedEmpId,
    concSharedEmpId,
    singleEmpId,
    rehirePrevEmpId,
    peerLqsEmpId,
    peerLkeEmpId,
    peerYbwEmpId,
  ]

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const pwd = hashPassword('Opt04b3Test!1')

    await db.company.createMany({
      data: [
        { id: lqsId, name: `OPT04B3 LQS ${suffix}`, code: `Q3B${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: lkeId, name: `OPT04B3 LKE ${suffix}`, code: `K3B${suffix.slice(-5)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: ybwId, name: `OPT04B3 YBW ${suffix}`, code: `Y3B${suffix.slice(-5)}`, type: 'INSTITUTE', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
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
        { id: saUserId, email: `sa_${suffix}@o4b3.test`, name: 'OPT04B3 SA', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
        { id: hrLqsUserId, email: `hrq_${suffix}@o4b3.test`, name: 'HR LQS', role: ROLES.HR, passwordHash: pwd, isActive: true },
        { id: hrLkeUserId, email: `hrk_${suffix}@o4b3.test`, name: 'HR LKE', role: ROLES.HR, passwordHash: pwd, isActive: true },
        { id: hrYbwUserId, email: `hry_${suffix}@o4b3.test`, name: 'HR YBW', role: ROLES.HR, passwordHash: pwd, isActive: true },
        { id: ownerEmpUserId, email: `own_${suffix}@o4b3.test`, name: 'Owner Emp', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
        { id: sharedUserId, email: `sh_${suffix}@o4b3.test`, name: 'Shared 3-Co', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: concSharedUserId, email: `csh_${suffix}@o4b3.test`, name: 'Shared Conc', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: singleUserId, email: `sng_${suffix}@o4b3.test`, name: 'Single Co', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: rehirePrevUserId, email: `rhp_${suffix}@o4b3.test`, name: 'Rehire Prev', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: peerLqsUserId, email: `pq_${suffix}@o4b3.test`, name: 'Peer LQS', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: peerLkeUserId, email: `pk_${suffix}@o4b3.test`, name: 'Peer LKE', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
        { id: peerYbwUserId, email: `py_${suffix}@o4b3.test`, name: 'Peer YBW', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: hrLqsUserId, companyId: lqsId },
        { userId: hrLkeUserId, companyId: lkeId },
        { userId: hrYbwUserId, companyId: ybwId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: ownerEmpId, userId: ownerEmpUserId, employeeCode: `O3O${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('80000.00') },
        { id: sharedEmpId, userId: sharedUserId, employeeCode: `O3S${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('50000.00') },
        { id: concSharedEmpId, userId: concSharedUserId, employeeCode: `O3C${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        { id: singleEmpId, userId: singleUserId, employeeCode: `O3G${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('30000.00') },
        { id: rehirePrevEmpId, userId: rehirePrevUserId, employeeCode: `O3R${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('35000.00') },
        { id: peerLqsEmpId, userId: peerLqsUserId, employeeCode: `O3Q${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('30000.00') },
        { id: peerLkeEmpId, userId: peerLkeUserId, employeeCode: `O3K${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('35000.00') },
        { id: peerYbwEmpId, userId: peerYbwUserId, employeeCode: `O3Y${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('25000.00') },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: ownerEmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        // Shared across all 3 companies; YBW joined later to test per-company joinedAt validation
        { employeeId: sharedEmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: sharedEmpId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: sharedEmpId, companyId: ybwId, isPrimary: false, isActive: true, joinedAt: new Date('2026-09-16T00:00:00.000Z') },
        // Shared across 2 companies for concurrent F&F creation
        { employeeId: concSharedEmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: concSharedEmpId, companyId: lkeId, isPrimary: false, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        // Single-company employee
        { employeeId: singleEmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        // Rehire previous employee (single-company LQS)
        { employeeId: rehirePrevEmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        // Peers
        { employeeId: peerLqsEmpId, companyId: lqsId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: peerLkeEmpId, companyId: lkeId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
        { employeeId: peerYbwEmpId, companyId: ybwId, isPrimary: true, isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z') },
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

    for (const [employeeId, companyId, amount] of [
      [sharedEmpId, lqsId, '50000.00'],
      [sharedEmpId, lkeId, '60000.00'],
      [sharedEmpId, ybwId, '40000.00'],
      [concSharedEmpId, lqsId, '40000.00'],
      [concSharedEmpId, lkeId, '45000.00'],
      [singleEmpId, lqsId, '30000.00'],
      [rehirePrevEmpId, lqsId, '35000.00'],
      [peerLqsEmpId, lqsId, '30000.00'],
      [peerLkeEmpId, lkeId, '35000.00'],
      [peerYbwEmpId, ybwId, '25000.00'],
    ] as const) {
      await db.salaryStructure.create({
        data: {
          employeeId,
          companyId,
          effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
          components: {
            create: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal(amount), isTaxable: true, isStatutory: true }],
          },
        },
      })
    }

    for (const m of [9, 10, 11]) {
      await seedAttendance(sharedEmpId, lqsId, 2026, m)
      await seedAttendance(sharedEmpId, lkeId, 2026, m)
      await seedAttendance(sharedEmpId, ybwId, 2026, m, m === 9 ? 16 : 1)
      await seedAttendance(peerLqsEmpId, lqsId, 2026, m)
      await seedAttendance(peerLkeEmpId, lkeId, 2026, m)
      await seedAttendance(peerYbwEmpId, ybwId, 2026, m)
    }
  })

  afterAll(async () => {
    const uIds = [...allUserIds, ...createdRejoinUserIds]
    const eIds = [...allEmployeeIds, ...createdRejoinEmpIds]
    await db.auditLog.deleteMany({ where: { userId: { in: uIds } } })
    await db.notification.deleteMany({ where: { userId: { in: uIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: allCompanyIds } } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: eIds } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employeeExitRecord.deleteMany({ where: { employeeId: { in: eIds } } })
    await db.salaryComponent.deleteMany({ where: { structure: { companyId: { in: allCompanyIds } } } })
    await db.salaryStructure.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: eIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employee.deleteMany({ where: { id: { in: [...createdRejoinEmpIds, ...allEmployeeIds] } } })
    await db.user.deleteMany({ where: { id: { in: uIds } } })
    await db.company.deleteMany({ where: { id: { in: allCompanyIds } } })
    await db.$disconnect()
  })

  it('1. keeps global Employee.exitDate null on shared-employee F&F, isolates Company B/C payroll, and allows independent F&F dates', async () => {
    // Step A: LQS HR creates F&F for shared employee exiting LQS on 2026-09-15
    currentSession = { user: { id: hrLqsUserId } }
    const lqsFfRes = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: lqsId,
        employeeId: sharedEmpId,
        exitDate: '2026-09-15',
      })
    )
    expect(lqsFfRes.status).toBe(201)

    const afterLqs = await db.employee.findUniqueOrThrow({
      where: { id: sharedEmpId },
      include: { assignments: true, user: { select: { isActive: true } } },
    })
    expect(afterLqs.exitDate).toBeNull()
    expect(afterLqs.status).toBe('ACTIVE')
    expect(afterLqs.user.isActive).toBe(true)
    const lqsAsgn = afterLqs.assignments.find((a) => a.companyId === lqsId)!
    expect(lqsAsgn.endedAt?.toISOString().slice(0, 10)).toBe('2026-09-15')
    expect(lqsAsgn.isActive).toBe(true)
    expect(lqsAsgn.isPrimary).toBe(true)
    expect(afterLqs.assignments.find((a) => a.companyId === lkeId)?.endedAt).toBeNull()
    expect(afterLqs.assignments.find((a) => a.companyId === ybwId)?.endedAt).toBeNull()

    const lqsExitAudit = await db.auditLog.findFirst({
      where: {
        action: AUDIT_ACTIONS.FULL_AND_FINAL_EXIT_DATE_RECORDED,
        entityId: sharedEmpId,
        userId: hrLqsUserId,
      },
      orderBy: { createdAt: 'desc' },
    })
    expect(JSON.parse(lqsExitAudit?.meta ?? '{}')).toMatchObject({
      companyId: lqsId,
      exitDate: '2026-09-15',
      scope: 'COMPANY_ASSIGNMENT',
    })

    // Step B: Payroll runs — LQS Sep prorated, LQS Oct excluded; LKE & YBW remain uninterrupted
    currentSession = { user: { id: saUserId } }
    const lqsSepRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lqsId, month: 9, year: 2026 }))
    expect(lqsSepRes.status).toBe(200)
    const lqsSepId = ((await lqsSepRes.json()) as { data: { id: string } }).data.id
    const lqsSepSh = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lqsSepId, employeeId: sharedEmpId } } })
    expect(lqsSepSh?.daysPaid.toFixed(2)).toBe('15.00')
    expect(lqsSepSh?.gross.toFixed(2)).toBe('25000.00')

    const lqsOctRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lqsId, month: 10, year: 2026 }))
    expect(lqsOctRes.status).toBe(200)
    const lqsOctId = ((await lqsOctRes.json()) as { data: { id: string } }).data.id
    expect(await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lqsOctId, employeeId: sharedEmpId } } })).toBeNull()

    const lkeSepRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lkeId, month: 9, year: 2026 }))
    expect(lkeSepRes.status).toBe(200)
    const lkeSepId = ((await lkeSepRes.json()) as { data: { id: string } }).data.id
    expect((await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lkeSepId, employeeId: sharedEmpId } } }))?.gross.toFixed(2)).toBe('60000.00')

    const lkeOctRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: lkeId, month: 10, year: 2026 }))
    expect(lkeOctRes.status).toBe(200)
    const lkeOctId = ((await lkeOctRes.json()) as { data: { id: string } }).data.id
    expect((await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lkeOctId, employeeId: sharedEmpId } } }))?.gross.toFixed(2)).toBe('60000.00')

    // Step C: Independent LKE F&F on a DIFFERENT date succeeds while YBW stays active
    currentSession = { user: { id: hrLkeUserId } }
    const lkeFfRes = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: lkeId,
        employeeId: sharedEmpId,
        exitDate: '2026-10-20',
      })
    )
    expect(lkeFfRes.status).toBe(201)
    const afterLke = await db.employee.findUniqueOrThrow({ where: { id: sharedEmpId } })
    expect(afterLke.exitDate).toBeNull()

    // Duplicate & conflicting date rejected for LQS
    currentSession = { user: { id: hrLqsUserId } }
    expect(
      (await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: sharedEmpId, exitDate: '2026-09-15' }))).status
    ).toBe(409)
    expect(
      (await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: sharedEmpId, exitDate: '2026-09-20' }))).status
    ).toBe(409)

    // Per-company joinedAt validation for YBW (joined 2026-09-16)
    currentSession = { user: { id: hrYbwUserId } }
    expect(
      (await settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: ybwId, employeeId: sharedEmpId, exitDate: '2026-09-10' }))).status
    ).toBe(400)

    // Last active un-ended assignment (YBW) writes global Employee.exitDate (leaves status/login untouched)
    const ybwFfRes = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: ybwId,
        employeeId: sharedEmpId,
        exitDate: '2026-11-10',
      })
    )
    expect(ybwFfRes.status).toBe(201)
    const afterAll3 = await db.employee.findUniqueOrThrow({
      where: { id: sharedEmpId },
      include: { user: { select: { isActive: true } } },
    })
    expect(afterAll3.exitDate?.toISOString().slice(0, 10)).toBe('2026-11-10')
    expect(afterAll3.status).toBe('ACTIVE')
    expect(afterAll3.user.isActive).toBe(true)

    const ybwExitAudit = await db.auditLog.findFirst({
      where: {
        action: AUDIT_ACTIONS.FULL_AND_FINAL_EXIT_DATE_RECORDED,
        entityId: sharedEmpId,
        userId: hrYbwUserId,
      },
      orderBy: { createdAt: 'desc' },
    })
    expect(JSON.parse(ybwExitAudit?.meta ?? '{}')).toMatchObject({
      companyId: ybwId,
      exitDate: '2026-11-10',
      scope: 'EMPLOYEE_AND_ASSIGNMENT',
    })

    const cases = await db.fullAndFinalCase.findMany({
      where: { employeeId: sharedEmpId },
      orderBy: { exitDate: 'asc' },
    })
    expect(cases.map((c) => [c.companyId, c.exitDate.toISOString().slice(0, 10)])).toEqual([
      [lqsId, '2026-09-15'],
      [lkeId, '2026-10-20'],
      [ybwId, '2026-11-10'],
    ])
  })

  it('2. serializes concurrent duplicate and cross-company F&F creates cleanly', async () => {
    currentSession = { user: { id: saUserId } }
    // Concurrent independent F&F creates on 2-company shared employee (different exit dates)
    const [rLqs, rLke] = await Promise.all([
      settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: concSharedEmpId, exitDate: '2026-09-15' })),
      settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lkeId, employeeId: concSharedEmpId, exitDate: '2026-10-25' })),
    ])
    expect([rLqs.status, rLke.status]).toEqual([201, 201])

    const concEmp = await db.employee.findUniqueOrThrow({
      where: { id: concSharedEmpId },
      include: { assignments: true },
    })
    expect(concEmp.assignments.find((a) => a.companyId === lqsId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-09-15')
    expect(concEmp.assignments.find((a) => a.companyId === lkeId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-10-25')
    expect(concEmp.assignments.find((a) => a.companyId === lqsId)?.isActive).toBe(true)
    expect(concEmp.assignments.find((a) => a.companyId === lqsId)?.isPrimary).toBe(true)
    // Regardless of advisory lock execution order, global exitDate is the latest company exitDate
    expect(concEmp.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-25')

    // Concurrent duplicate F&F creates for the exact same (emp, company, exitDate)
    const [dup1, dup2] = await Promise.all([
      settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: singleEmpId, exitDate: '2026-10-05' })),
      settlementPOST(jsonReq('/api/payroll/settlement', 'POST', { companyId: lqsId, employeeId: singleEmpId, exitDate: '2026-10-05' })),
    ])
    expect([dup1.status, dup2.status].sort()).toEqual([201, 409])
    const singleEmp = await db.employee.findUniqueOrThrow({
      where: { id: singleEmpId },
      include: { assignments: true, user: { select: { isActive: true } } },
    })
    expect(singleEmp.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-05')
    expect(singleEmp.assignments[0].endedAt?.toISOString().slice(0, 10)).toBe('2026-10-05')
    expect(singleEmp.user.isActive).toBe(true)
  })

  it('3. denies unauthorized company F&F and Owner accounts with zero mutations, and preserves full-exit + rehire flow', async () => {
    currentSession = { user: { id: hrLkeUserId } }
    const unauthRes = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: lqsId,
        employeeId: peerLqsEmpId,
        exitDate: '2026-10-15',
      })
    )
    expect(unauthRes.status).toBe(403)
    expect(await db.fullAndFinalCase.count({ where: { employeeId: peerLqsEmpId } })).toBe(0)
    expect((await db.employee.findUniqueOrThrow({ where: { id: peerLqsEmpId } })).exitDate).toBeNull()

    currentSession = { user: { id: saUserId } }
    const ownerRes = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: lqsId,
        employeeId: ownerEmpId,
        exitDate: '2026-10-15',
      })
    )
    expect(ownerRes.status).toBe(403)
    expect(await db.fullAndFinalCase.count({ where: { employeeId: ownerEmpId } })).toBe(0)
    expect((await db.employee.findUniqueOrThrow({ where: { id: ownerEmpId } })).exitDate).toBeNull()

    // Full-exit + F&F + rehire regression
    const ffRehireRes = await settlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: lqsId,
        employeeId: rehirePrevEmpId,
        exitDate: '2026-09-30',
      })
    )
    expect(ffRehireRes.status).toBe(201)

    const exitRec = await db.employeeExitRecord.create({
      data: {
        employeeId: rehirePrevEmpId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.IN_CLEARANCE,
        companyIds: [lqsId],
        effectiveDate: new Date('2026-09-30T00:00:00.000Z'),
        createdById: saUserId,
        reason: 'Synthetic FIN-03 rehire regression',
      },
    })
    const completeRes = await actExitPATCH(
      jsonReq(`/api/employees/${rehirePrevEmpId}/lifecycle/exits/${exitRec.id}`, 'PATCH', {
        action: 'COMPLETE_EXIT',
        actualLastWorkingDate: '2026-09-30',
      }),
      { params: Promise.resolve({ id: rehirePrevEmpId, exitId: exitRec.id }) }
    )
    expect(completeRes.status).toBe(200)

    const rejoinRes = await rejoinPOST(
      jsonReq(`/api/employees/${rehirePrevEmpId}/lifecycle/rejoin`, 'POST', {
        newEmployeeCode: `O3RH${suffix.slice(-4)}`,
        companyId: lqsId,
        designation: 'Rehired Associate',
        joinedAt: '2026-10-15',
        name: 'Rehire Next',
        email: `rehire_${suffix}@o4b3.test`,
        reason: 'Synthetic FIN-03 rehire regression test',
      }),
      { params: Promise.resolve({ id: rehirePrevEmpId }) }
    )
    expect(rejoinRes.status).toBe(201)
    const rejoined = (await rejoinRes.json()) as { data: { id: string; userId: string } }
    createdRejoinEmpIds.push(rejoined.data.id)
    createdRejoinUserIds.push(rejoined.data.userId)
  })
})
