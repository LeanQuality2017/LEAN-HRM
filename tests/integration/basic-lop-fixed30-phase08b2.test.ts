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
import { GET as payrollGET, POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as settlementCreatePOST } from '@/app/api/payroll/settlement/route'
import { POST as settlementComputePOST } from '@/app/api/payroll/settlement/[id]/compute-salary/route'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function fillAttendance(employeeId: string, companyId: string, year: number, month: number, overrides: Record<string, { status: string; isLop: boolean }> = {}) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    if (dt.getUTCDay() === 0) continue
    const key = dt.toISOString().slice(0, 10)
    const ov = overrides[key]
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: ov ? ov.status : 'PRESENT',
      isLop: ov ? ov.isLop : false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('Phase 08B.2 — BASIC LOP + FIXED_30 Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compLqs = `b2_lqs_${suffix}`
  const compLke = `b2_lke_${suffix}`
  const saUser = `b2_sa_${suffix}`
  const saApproverUser = `b2_sa2_${suffix}`
  const saPwd = 'ChemAdmin@2026'

  // Chemical-element synthetic employees
  const uHydrogen = `b2_u_h_${suffix}`
  const uHelium = `b2_u_he_${suffix}`
  const uLithium = `b2_u_li_${suffix}`
  const uCarbon = `b2_u_c_${suffix}`
  const uBoron = `b2_u_b_${suffix}`

  const eHydrogen = `b2_e_h_${suffix}` // BASIC + FIXED_30 full month, 2 LOP (1 overlapped with unpaid leave)
  const eHelium = `b2_e_he_${suffix}` // BASIC + FIXED_30 missing BASIC component -> skipped with reason
  const eLithium = `b2_e_li_${suffix}` // Shared LQS (BASIC+FIXED_30) & LKE (GROSS+CALENDAR)
  const eCarbon = `b2_e_c_${suffix}` // Exit mid-month F&F with additional LOP
  const eBoron = `b2_e_b_${suffix}` // LKE-only (GROSS+CALENDAR) with 1 ABSENT day in Feb 2026

  const ltLqsUnpaid = `b2_lt_lqs_${suffix}`
  let lqsFebRunId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe('SELECT current_database() AS db')) as Array<{ db: string }>
    if (rows[0]?.db !== 'unihr_test') {
      throw new Error(`Refusing integration test against non-test DB: ${rows[0]?.db}`)
    }
    const pwdHash = hashPassword(saPwd)
    await db.company.createMany({
      data: [
        { id: compLqs, name: `B2 LQS ${suffix}`, code: `B2Q${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compLke, name: `B2 LKE ${suffix}`, code: `B2K${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })
    await db.companyPayRule.createMany({
      data: [
        { companyId: compLqs, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', payrollCutoffDay: 25, timezone: 'Asia/Kolkata' },
        { companyId: compLke, workingDaysBasis: 'CALENDAR', lopDeductionMode: 'GROSS', payrollCutoffDay: 25, timezone: 'Asia/Kolkata' },
      ],
    })
    await db.user.createMany({
      data: [
        { id: saUser, email: `b2_sa_${suffix}@unihr.test`, name: 'Element SA', passwordHash: pwdHash, role: 'SUPER_ADMIN', isActive: true },
        { id: saApproverUser, email: `b2_sa2_${suffix}@unihr.test`, name: 'Element SA Approver', passwordHash: pwdHash, role: 'SUPER_ADMIN', isActive: true },
        { id: uHydrogen, email: `b2_h_${suffix}@unihr.test`, name: 'Hydrogen', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
        { id: uHelium, email: `b2_he_${suffix}@unihr.test`, name: 'Helium', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
        { id: uLithium, email: `b2_li_${suffix}@unihr.test`, name: 'Lithium', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
        { id: uCarbon, email: `b2_c_${suffix}@unihr.test`, name: 'Carbon', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
        { id: uBoron, email: `b2_b_${suffix}@unihr.test`, name: 'Boron', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
      ],
    })
    await db.employee.createMany({
      data: [
        { id: eHydrogen, userId: uHydrogen, employeeCode: `EL-H-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: eHelium, userId: uHelium, employeeCode: `EL-HE-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: eLithium, userId: uLithium, employeeCode: `EL-LI-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: eCarbon, userId: uCarbon, employeeCode: `EL-C-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), exitDate: new Date('2026-04-15T00:00:00.000Z'), status: 'ACTIVE' },
        { id: eBoron, userId: uBoron, employeeCode: `EL-B-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
      ],
    })
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: eHydrogen, companyId: compLqs, isPrimary: true },
        { employeeId: eHelium, companyId: compLqs, isPrimary: true },
        { employeeId: eLithium, companyId: compLqs, isPrimary: true },
        { employeeId: eLithium, companyId: compLke, isPrimary: false },
        { employeeId: eCarbon, companyId: compLqs, isPrimary: true },
        { employeeId: eBoron, companyId: compLke, isPrimary: true },
      ],
    })
    await db.statutoryProfile.createMany({
      data: [eHydrogen, eHelium, eLithium, eCarbon, eBoron].map((employeeId) => ({
        employeeId,
        pfApplicable: false,
        pfCeiling: false,
        esiApplicable: false,
        ptState: 'TN',
        tdsRegime: 'NEW',
      })),
    })

    // Authoritative salary structures (explicit companyId per assigned company for shared Lithium)
    const structureTargets: Array<{ empId: string; companyId: string }> = [
      { empId: eHydrogen, companyId: compLqs },
      { empId: eLithium, companyId: compLqs },
      { empId: eLithium, companyId: compLke },
      { empId: eCarbon, companyId: compLqs },
      { empId: eBoron, companyId: compLke },
    ]
    for (const target of structureTargets) {
      const struct = await db.salaryStructure.create({
        data: {
          companyId: target.companyId,
          employeeId: target.empId,
          effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
        },
      })
      await db.salaryComponent.createMany({
        data: [
          { structureId: struct.id, name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('15000.00') },
          { structureId: struct.id, name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('6000.00') },
          { structureId: struct.id, name: 'OTHER_ALLOWANCE', type: 'EARNING', amount: new Prisma.Decimal('9000.00') },
        ],
      })
    }
    // Helium has NO BASIC component
    const heliumStruct = await db.salaryStructure.create({
      data: { employeeId: eHelium, effectiveFrom: new Date('2025-01-01T00:00:00.000Z') },
    })
    await db.salaryComponent.create({
      data: { structureId: heliumStruct.id, name: 'STIPEND', type: 'EARNING', amount: new Prisma.Decimal('30000.00') },
    })

    await db.leaveType.create({
      data: { id: ltLqsUnpaid, companyId: compLqs, name: 'LQS LOP', daysPerYear: 0, isUnpaid: true },
    })

    // Feb 2026 (28 days): Hydrogen has 2 LOP days (Feb 10 ABSENT + overlapping LQS unpaid leave Feb 10-11)
    await fillAttendance(eHydrogen, compLqs, 2026, 2, {
      '2026-02-10': { status: 'ABSENT', isLop: true },
    })
    await fillAttendance(eHelium, compLqs, 2026, 2)
    await fillAttendance(eLithium, compLqs, 2026, 2)
    await fillAttendance(eCarbon, compLqs, 2026, 2)
    await fillAttendance(eBoron, compLke, 2026, 2, {
      '2026-02-05': { status: 'ABSENT', isLop: true },
    })

    // April 2026 (30 days): Carbon exits April 15 (0.50 factor) with 1 LOP day (April 10)
    await fillAttendance(eCarbon, compLqs, 2026, 4, {
      '2026-04-10': { status: 'ABSENT', isLop: true },
    })

    await db.leaveRequest.create({
      data: {
        employeeId: eHydrogen,
        leaveTypeId: ltLqsUnpaid,
        startDate: new Date('2026-02-10T00:00:00.000Z'),
        endDate: new Date('2026-02-11T00:00:00.000Z'),
        deductibleDays: 2,
        reason: 'Synthetic LOP',
        status: 'APPROVED',
      },
    })

    currentAuthUser = { id: saUser, role: 'SUPER_ADMIN', employeeId: null }
  })

  afterAll(async () => {
    const compIds = [compLqs, compLke]
    const empIds = [eHydrogen, eHelium, eLithium, eCarbon, eBoron]
    const userIds = [saUser, saApproverUser, uHydrogen, uHelium, uLithium, uCarbon, uBoron]
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: compIds } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: compIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: compIds } } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: compIds } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: compIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: compIds } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.leaveType.deleteMany({ where: { companyId: { in: compIds } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: empIds } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: compIds } } })
    await db.notification.deleteMany({ where: { userId: { in: userIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await db.employee.deleteMany({ where: { id: { in: empIds } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: compIds } } })
    await db.company.deleteMany({ where: { id: { in: compIds } } })
  })

  it('persists BASIC+FIXED_30 in LQS, GROSS+CALENDAR in LKE, skips missing BASIC, and matches DRAFT == PROCESSED', async () => {
    const lqsRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compLqs, month: 2, year: 2026 }))
    const lqsJson = (await lqsRes.json()) as {
      ok: boolean
      data: { id: string; skipped: Array<{ employeeId: string; reason: string }> }
    }
    expect(lqsRes.status).toBe(200)
    lqsFebRunId = lqsJson.data.id

    // Helium skipped due to missing BASIC component (no silent GROSS fallback)
    const heliumSkip = lqsJson.data.skipped.find((s) => s.employeeId === eHelium)
    expect(heliumSkip).toBeDefined()
    expect(heliumSkip?.reason).toContain('BASIC salary component')

    const hDraft = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lqsFebRunId, employeeId: eHydrogen } } })
    const liLqsDraft = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lqsFebRunId, employeeId: eLithium } } })
    // Hydrogen: Feb 2026 (28d) under FIXED_30+BASIC, 2 deduplicated LOP -> 30000 - 1000 = 29000.00
    expect(hDraft?.gross.toFixed(2)).toBe('29000.00')
    expect(hDraft?.lopDays.toFixed(2)).toBe('2.00')
    expect(hDraft?.daysPaid.toFixed(2)).toBe('28.00')
    // Lithium in LQS (28-day Feb under FIXED_30, 0 LOP) -> full 30000.00
    expect(liLqsDraft?.gross.toFixed(2)).toBe('30000.00')
    expect(liLqsDraft?.daysPaid.toFixed(2)).toBe('30.00')

    // LKE (GROSS+CALENDAR): Boron has 1 ABSENT on Feb 5 (27/28 of each component); Lithium has 0 LOP in LKE
    const lkeRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compLke, month: 2, year: 2026 }))
    const lkeJson = (await lkeRes.json()) as { ok: boolean; data: { id: string } }
    expect(lkeRes.status).toBe(200)
    const boronLke = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lkeJson.data.id, employeeId: eBoron } } })
    expect(boronLke?.lopDays.toFixed(2)).toBe('1.00')
    expect(boronLke?.daysPaid.toFixed(2)).toBe('27.00')
    expect(boronLke?.gross.lessThan(new Prisma.Decimal('30000.00'))).toBe(true)
    const liLke = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lkeJson.data.id, employeeId: eLithium } } })
    expect(liLke?.lopDays.toFixed(2)).toBe('0.00')
    expect(liLke?.daysPaid.toFixed(2)).toBe('28.00')
    expect(liLke?.gross.toFixed(2)).toBe('30000.00')

    // LOCKED -> PROCESSED equality check
    expect((await payrollPATCH(req(`/api/payroll?runId=${lqsFebRunId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)
    expect((await payrollPATCH(req(`/api/payroll?runId=${lqsFebRunId}`, 'PATCH', { status: 'PROCESSED' }))).status).toBe(200)

    const hProc = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lqsFebRunId, employeeId: eHydrogen } } })
    expect(hProc?.gross.toFixed(2)).toBe(hDraft?.gross.toFixed(2))
    expect(hProc?.deductions.toFixed(2)).toBe(hDraft?.deductions.toFixed(2))
    expect(hProc?.statutory.toFixed(2)).toBe(hDraft?.statutory.toFixed(2))
    expect(hProc?.tds?.toFixed(2)).toBe(hDraft?.tds?.toFixed(2))
    expect(hProc?.net.toFixed(2)).toBe(hDraft?.net.toFixed(2))
    expect(hProc?.lopDays.toFixed(2)).toBe(hDraft?.lopDays.toFixed(2))
    expect(hProc?.daysPaid.toFixed(2)).toBe(hDraft?.daysPaid.toFixed(2))

    // Mark PAID with separate SUPER_ADMIN approver + step-up auth, verify immutability, and verify employee visibility
    currentAuthUser = { id: saApproverUser, role: 'SUPER_ADMIN', employeeId: null }
    const paidRes = await payrollPATCH(
      req(`/api/payroll?runId=${lqsFebRunId}`, 'PATCH', {
        status: 'PAID',
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'REF-08B2',
        email: `b2_sa2_${suffix}@unihr.test`,
        password: saPwd,
      })
    )
    expect(paidRes.status).toBe(200)

    const mutatePaid = await payrollPATCH(req(`/api/payroll?runId=${lqsFebRunId}`, 'PATCH', { status: 'DRAFT' }))
    expect(mutatePaid.status).toBe(400)

    // Employee Hydrogen can see only own PAID payslip (cannot see Lithium's)
    currentAuthUser = { id: uHydrogen, role: 'EMPLOYEE', employeeId: eHydrogen }
    const ownList = (await (await payrollGET(req(`/api/payroll?runId=${lqsFebRunId}`, 'GET'))).json()) as {
      ok: boolean
      data: Array<{ employeeId: string }>
    }
    expect(ownList.ok).toBe(true)
    expect(ownList.data).toHaveLength(1)
    expect(ownList.data[0].employeeId).toBe(eHydrogen)
    currentAuthUser = { id: saUser, role: 'SUPER_ADMIN', employeeId: null }
  })

  it('computes Full & Final settlement with BASIC+FIXED_30 exit proration + attendance LOP', async () => {
    const createRes = await settlementCreatePOST(
      req('/api/payroll/settlement', 'POST', { companyId: compLqs, employeeId: eCarbon, exitDate: '2026-04-15' })
    )
    const createJson = (await createRes.json()) as { ok: boolean; data: { id: string } }
    expect(createRes.status).toBe(201)

    const compRes = await settlementComputePOST(
      req(`/api/payroll/settlement/${createJson.data.id}/compute-salary`, 'POST', {}),
      { params: Promise.resolve({ id: createJson.data.id }) }
    )
    const compJson = (await compRes.json()) as { ok: boolean; data: { finalGross: string; lopDays: string; daysPaid: string } }
    expect(compRes.status).toBe(200)
    // April 15 exit (0.50 employment factor -> Basic 7500, HRA 3000, Other 4500 = 15000) - 1 LOP day (500 from Basic) = 14500.00
    expect(compJson.data.finalGross).toBe('14500.00')
    expect(compJson.data.lopDays).toBe('16')
    expect(compJson.data.daysPaid).toBe('14')
  })
})
