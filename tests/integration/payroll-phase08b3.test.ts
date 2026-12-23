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
import { POST as revertPOST } from '@/app/api/payroll/[id]/revert/route'
import { GET as exportGET } from '@/app/api/export/[type]/route'
import { PATCH as leavePATCH } from '@/app/api/leaves/[id]/route'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function fillAttendance(
  employeeId: string,
  companyId: string,
  year: number,
  month: number,
  overrides: Record<string, { status: string; isLop: boolean; checkIn?: Date; checkOut?: Date }> = {}
) {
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
      checkIn: ov?.checkIn ?? null,
      checkOut: ov?.checkOut ?? null,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('Phase 08B.3 + Policies — Legacy persistence, revert safety, locked drift, export, OT disabled, leave approval (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compLqs = `b3_lqs_${suffix}`
  const compLke = `b3_lke_${suffix}`

  const saUser = `b3_sa_${suffix}`
  const sa2User = `b3_sa2_${suffix}`
  const caLqsUser = `b3_caq_${suffix}`
  const caLkeUser = `b3_cak_${suffix}`
  const hrLqsUser = `b3_hrq_${suffix}`
  const empNitrogenUser = `b3_u_n_${suffix}`
  const empOxygenUser = `b3_u_o_${suffix}`

  const eHrLqs = `b3_e_hrq_${suffix}`
  const eCaLqs = `b3_e_caq_${suffix}`
  const eNitrogen = `b3_e_n_${suffix}` // LQS-only, custom 60/40 Basic=18000 / Allowances=12000, leading-zero code, 12h shift (no OT)
  const eOxygen = `b3_e_o_${suffix}` // Shared across LQS & LKE

  const ltLqsPaid = `b3_ltq_${suffix}`
  const ltLkePaid = `b3_ltk_${suffix}`

  const pwd = 'ChemPhase08B3@2026'
  let lqsMarRunId = ''
  let lkeMarRunId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe('SELECT current_database() AS db')) as Array<{ db: string }>
    if (rows[0]?.db !== 'unihr_test') {
      throw new Error(`Refusing integration test against non-test DB: ${rows[0]?.db}`)
    }
    const pwdHash = hashPassword(pwd)
    await db.company.createMany({
      data: [
        { id: compLqs, name: `B3 LQS ${suffix}`, code: `B3Q${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compLke, name: `B3 LKE ${suffix}`, code: `B3K${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })
    // OT disabled explicitly (otMultiplier: 0.00)
    await db.companyPayRule.createMany({
      data: [
        { companyId: compLqs, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), payrollCutoffDay: 25, timezone: 'Asia/Kolkata' },
        { companyId: compLke, workingDaysBasis: 'CALENDAR', lopDeductionMode: 'GROSS', otMultiplier: new Prisma.Decimal('0.00'), payrollCutoffDay: 25, timezone: 'Asia/Kolkata' },
      ],
    })
    await db.user.createMany({
      data: [
        { id: saUser, email: `b3_sa_${suffix}@unihr.test`, name: 'Argon SA', passwordHash: pwdHash, role: 'SUPER_ADMIN', isActive: true },
        { id: sa2User, email: `b3_sa2_${suffix}@unihr.test`, name: 'Krypton SA', passwordHash: pwdHash, role: 'SUPER_ADMIN', isActive: true },
        { id: caLqsUser, email: `b3_caq_${suffix}@unihr.test`, name: 'Neon Admin', passwordHash: pwdHash, role: 'COMPANY_ADMIN', isActive: true },
        { id: caLkeUser, email: `b3_cak_${suffix}@unihr.test`, name: 'Xenon Admin', passwordHash: pwdHash, role: 'COMPANY_ADMIN', isActive: true },
        { id: hrLqsUser, email: `b3_hrq_${suffix}@unihr.test`, name: 'Radon HR', passwordHash: pwdHash, role: 'HR', isActive: true },
        { id: empNitrogenUser, email: `b3_n_${suffix}@unihr.test`, name: 'Nitrogen', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
        { id: empOxygenUser, email: `b3_o_${suffix}@unihr.test`, name: 'Oxygen', passwordHash: pwdHash, role: 'EMPLOYEE', isActive: true },
      ],
    })
    await db.userCompanyScope.createMany({
      data: [
        { userId: caLqsUser, companyId: compLqs },
        { userId: caLkeUser, companyId: compLke },
        { userId: hrLqsUser, companyId: compLqs },
      ],
    })
    await db.employee.createMany({
      data: [
        { id: eHrLqs, userId: hrLqsUser, employeeCode: `00HR${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: eCaLqs, userId: caLqsUser, employeeCode: `00CA${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: eNitrogen, userId: empNitrogenUser, employeeCode: `0042${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: eOxygen, userId: empOxygenUser, employeeCode: `0043${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2024-01-01T00:00:00.000Z'), status: 'ACTIVE' },
      ],
    })
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: eHrLqs, companyId: compLqs, isPrimary: true },
        { employeeId: eCaLqs, companyId: compLqs, isPrimary: true },
        { employeeId: eNitrogen, companyId: compLqs, isPrimary: true },
        { employeeId: eOxygen, companyId: compLqs, isPrimary: true },
        { employeeId: eOxygen, companyId: compLke, isPrimary: false },
      ],
    })
    await db.statutoryProfile.createMany({
      data: [eHrLqs, eCaLqs, eNitrogen, eOxygen].map((employeeId) => ({
        employeeId,
        pfApplicable: false,
        pfCeiling: false,
        esiApplicable: false,
        ptState: 'TN',
        tdsRegime: 'NEW',
      })),
    })

    // Custom 60/40 structure (NOT 50/50!) for all LQS employees (explicit companyId per assigned company for shared Oxygen)
    const structureTargets: Array<{ empId: string; companyId: string }> = [
      { empId: eHrLqs, companyId: compLqs },
      { empId: eCaLqs, companyId: compLqs },
      { empId: eNitrogen, companyId: compLqs },
      { empId: eOxygen, companyId: compLqs },
      { empId: eOxygen, companyId: compLke },
    ]
    for (const target of structureTargets) {
      const struct = await db.salaryStructure.create({
        data: {
          companyId: target.companyId,
          employeeId: target.empId,
          effectiveFrom: new Date('2024-01-01T00:00:00.000Z'),
        },
      })
      await db.salaryComponent.createMany({
        data: [
          { structureId: struct.id, name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00') },
          { structureId: struct.id, name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('7200.00') },
          { structureId: struct.id, name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: new Prisma.Decimal('4800.00') },
        ],
      })
    }

    await db.leaveType.createMany({
      data: [
        { id: ltLqsPaid, companyId: compLqs, name: 'LQS Paid', daysPerYear: 12, isUnpaid: false },
        { id: ltLkePaid, companyId: compLke, name: 'LKE Paid', daysPerYear: 12, isUnpaid: false },
      ],
    })

    // March 2026 attendance: Nitrogen has 12h shift (3h beyond 9h -> must earn 0 OT!) and 1 ABSENT day
    await fillAttendance(eNitrogen, compLqs, 2026, 3, {
      '2026-03-04': {
        status: 'PRESENT',
        isLop: false,
        checkIn: new Date('2026-03-04T03:30:00.000Z'),
        checkOut: new Date('2026-03-04T15:30:00.000Z'),
      },
      '2026-03-10': { status: 'ABSENT', isLop: true },
    })
    await fillAttendance(eHrLqs, compLqs, 2026, 3)
    await fillAttendance(eCaLqs, compLqs, 2026, 3)
    await fillAttendance(eOxygen, compLqs, 2026, 3)

    // Historical legacy-only record for Nitrogen in Jan 2025 (no V2 PayrollRun/PayrollLine)
    await db.payroll.create({
      data: {
        employeeId: eNitrogen,
        month: 1,
        year: 2025,
        basic: new Prisma.Decimal('17000.00'),
        allowances: new Prisma.Decimal('11000.00'),
        deductions: new Prisma.Decimal('200.00'),
        netPay: new Prisma.Decimal('27800.00'),
        status: 'PAID',
      },
    })

    currentAuthUser = { id: saUser, role: 'SUPER_ADMIN', employeeId: null }
  })

  afterAll(async () => {
    const compIds = [compLqs, compLke]
    const empIds = [eHrLqs, eCaLqs, eNitrogen, eOxygen]
    const userIds = [saUser, sa2User, caLqsUser, caLkeUser, hrLqsUser, empNitrogenUser, empOxygenUser]
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: compIds } } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: compIds } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: compIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: compIds } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.leaveBalance.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.leaveType.deleteMany({ where: { companyId: { in: compIds } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: empIds } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: compIds } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: userIds } } })
    await db.notification.deleteMany({ where: { userId: { in: userIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await db.employee.deleteMany({ where: { id: { in: empIds } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: compIds } } })
    await db.company.deleteMany({ where: { id: { in: compIds } } })
  })

  it('persists authoritative 60/40 Basic to legacy Payroll (no 50% fabrication) and disables automatic OT earnings', async () => {
    const res = await payrollPOST(req('/api/payroll', 'POST', { companyId: compLqs, month: 3, year: 2026 }))
    const json = (await res.json()) as { ok: boolean; data: { id: string } }
    expect(res.status).toBe(200)
    lqsMarRunId = json.data.id

    // Verify 12h shift recorded timestamps AND otHours, yet OT earnings === 0.00!
    const attRow = await db.attendance.findUnique({
      where: { employeeId_companyId_date: { employeeId: eNitrogen, companyId: compLqs, date: new Date('2026-03-04T00:00:00.000Z') } },
    })
    expect(attRow?.checkIn).not.toBeNull()
    expect(attRow?.checkOut).not.toBeNull()

    const summary = await db.attendanceSummary.findUnique({
      where: { employeeId_companyId_month_year: { employeeId: eNitrogen, companyId: compLqs, month: 3, year: 2026 } },
    })
    expect(summary?.otHours.toFixed(2)).toBe('3.00')

    // Nitrogen: Basic=18000, Allowances=12000, 1 LOP day under FIXED_30+BASIC -> Basic ded = 600 -> Adjusted Basic = 17400, Gross = 29400
    const line = await db.payrollLine.findUnique({ where: { runId_employeeId: { runId: lqsMarRunId, employeeId: eNitrogen } } })
    expect(line?.gross.toFixed(2)).toBe('29400.00')
    const cb = JSON.parse(line?.componentBreakdown ?? '{}') as { earnings: Array<{ name: string }>; attendance: { otAmount: string } }
    expect(cb.earnings.some((e) => e.name === 'OVERTIME')).toBe(false)
    expect(new Prisma.Decimal(cb.attendance.otAmount).toFixed(2)).toBe('0.00')

    // Legacy Payroll MUST match authoritative adjusted Basic 17400.00 / Allowances 12000.00 (NOT 14700 / 14700!)
    const legacy = await db.payroll.findUnique({ where: { employeeId_month_year: { employeeId: eNitrogen, month: 3, year: 2026 } } })
    expect(legacy?.basic.toFixed(2)).toBe('17400.00')
    expect(legacy?.allowances.toFixed(2)).toBe('12000.00')
    expect(legacy?.netPay.toFixed(2)).toBe(line?.net.toFixed(2))
  })

  it('blocks LOCKED -> PROCESSED when payRule changes after locking (409 drift protection)', async () => {
    expect((await payrollPATCH(req(`/api/payroll?runId=${lqsMarRunId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)

    // Mutate CompanyPayRule from BASIC -> GROSS while payroll is LOCKED
    await db.companyPayRule.update({
      where: { companyId: compLqs },
      data: { lopDeductionMode: 'GROSS' },
    })

    const procAttempt = await payrollPATCH(req(`/api/payroll?runId=${lqsMarRunId}`, 'PATCH', { status: 'PROCESSED' }))
    expect(procAttempt.status).toBe(409)
    const errJson = (await procAttempt.json()) as { error: string }
    expect(errJson.error).toMatch(/Locked payroll inputs changed after locking/i)

    // Restore original payRule -> processing succeeds cleanly
    await db.companyPayRule.update({
      where: { companyId: compLqs },
      data: { lopDeductionMode: 'BASIC' },
    })
    expect((await payrollPATCH(req(`/api/payroll?runId=${lqsMarRunId}`, 'PATCH', { status: 'PROCESSED' }))).status).toBe(200)
  })

  it('protects shared-employee legacy Payroll rows on cross-company revert and rejects unauthorized/PAID revert', async () => {
    // Create LKE March 2026 run (includes shared Oxygen)
    const lkeRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compLke, month: 3, year: 2026 }))
    const lkeJson = (await lkeRes.json()) as { ok: boolean; data: { id: string } }
    expect(lkeRes.status).toBe(200)
    lkeMarRunId = lkeJson.data.id

    // Lock LKE run and mark Oxygen's legacy row as PAID manually to simulate already-paid cross-company state
    await db.payroll.update({
      where: { employeeId_month_year: { employeeId: eOxygen, month: 3, year: 2026 } },
      data: { status: 'PAID' },
    })

    // HR and out-of-scope COMPANY_ADMIN rejected (403)
    currentAuthUser = { id: hrLqsUser, role: 'HR', employeeId: eHrLqs }
    expect(
      (await revertPOST(req(`/api/payroll/${lqsMarRunId}/revert`, 'POST', { reason: 'HR attempt should fail' }), { params: Promise.resolve({ id: lqsMarRunId }) })).status
    ).toBe(403)

    currentAuthUser = { id: caLkeUser, role: 'COMPANY_ADMIN', employeeId: null }
    expect(
      (await revertPOST(req(`/api/payroll/${lqsMarRunId}/revert`, 'POST', { reason: 'Cross-company admin attempt' }), { params: Promise.resolve({ id: lqsMarRunId }) })).status
    ).toBe(403)

    // SA reverts LQS run -> Oxygen's PAID legacy row MUST remain PAID (untouched!), Nitrogen's legacy row reverts to DRAFT
    currentAuthUser = { id: saUser, role: 'SUPER_ADMIN', employeeId: null }
    expect(
      (await revertPOST(req(`/api/payroll/${lqsMarRunId}/revert`, 'POST', { reason: 'Authorized revert test' }), { params: Promise.resolve({ id: lqsMarRunId }) })).status
    ).toBe(200)

    const oxygenLegacy = await db.payroll.findUnique({ where: { employeeId_month_year: { employeeId: eOxygen, month: 3, year: 2026 } } })
    expect(oxygenLegacy?.status).toBe('PAID')
    const nitrogenLegacy = await db.payroll.findUnique({ where: { employeeId_month_year: { employeeId: eNitrogen, month: 3, year: 2026 } } })
    expect(nitrogenLegacy?.status).toBe('DRAFT')
    expect(lkeMarRunId).toBeTruthy()
  })

  it('exports authoritative V2 PayrollLine rows without duplicates, includes legacy-only history, and enforces auth', async () => {
    // HR and EMPLOYEE get 403
    currentAuthUser = { id: hrLqsUser, role: 'HR', employeeId: eHrLqs }
    expect((await exportGET(req('/api/export/payroll', 'GET'), { params: Promise.resolve({ type: 'payroll' }) })).status).toBe(403)
    currentAuthUser = { id: empNitrogenUser, role: 'EMPLOYEE', employeeId: eNitrogen }
    expect((await exportGET(req('/api/export/payroll', 'GET'), { params: Promise.resolve({ type: 'payroll' }) })).status).toBe(403)

    // LQS COMPANY_ADMIN exports only LQS + legacy-only Jan 2025, no duplicate Mar 2026 Nitrogen rows!
    currentAuthUser = { id: caLqsUser, role: 'COMPANY_ADMIN', employeeId: eCaLqs }
    const expRes = await exportGET(
      req(`/api/export/payroll?companyId=${compLqs}`, 'GET'),
      { params: Promise.resolve({ type: 'payroll' }) }
    )
    expect(expRes.status).toBe(200)
    const csv = await expRes.text()
    const lines = csv.replace(/^\ufeff/, '').trim().split('\r\n')
    const header = lines[0]
    expect(header).toContain('runId')
    expect(header).toContain('lopDeduction')
    expect(header).toContain('statutory')
    expect(header).toContain('source')

    const marNitrogenRows = lines.filter((l) => l.includes(`0042${suffix}`) && l.includes(',3,2026,'))
    expect(marNitrogenRows).toHaveLength(1)
    expect(marNitrogenRows[0]).toContain(',V2,')
    expect(marNitrogenRows[0]).toContain(',17400.00,12000.00,29400.00,')

    const jan25LegacyRows = lines.filter((l) => l.includes(`0042${suffix}`) && l.includes(',1,2025,'))
    expect(jan25LegacyRows).toHaveLength(1)
    expect(jan25LegacyRows[0]).toContain(',LEGACY,')
  })

  it('enforces owner-confirmed leave approval policy (COMPANY_ADMIN & SUPER_ADMIN only; HR blocked)', async () => {
    await db.leaveBalance.createMany({
      data: [
        { employeeId: eNitrogen, leaveTypeId: ltLqsPaid, year: 2026, credited: new Prisma.Decimal('10.00'), used: new Prisma.Decimal('0.00') },
        { employeeId: eHrLqs, leaveTypeId: ltLqsPaid, year: 2026, credited: new Prisma.Decimal('10.00'), used: new Prisma.Decimal('0.00') },
        { employeeId: eCaLqs, leaveTypeId: ltLqsPaid, year: 2026, credited: new Prisma.Decimal('10.00'), used: new Prisma.Decimal('0.00') },
      ],
    })
    const lrEmp = await db.leaveRequest.create({
      data: { employeeId: eNitrogen, leaveTypeId: ltLqsPaid, startDate: new Date('2026-06-10T00:00:00.000Z'), endDate: new Date('2026-06-10T00:00:00.000Z'), deductibleDays: 1, reason: 'Emp test', status: 'PENDING' },
    })
    const lrHr = await db.leaveRequest.create({
      data: { employeeId: eHrLqs, leaveTypeId: ltLqsPaid, startDate: new Date('2026-06-12T00:00:00.000Z'), endDate: new Date('2026-06-12T00:00:00.000Z'), deductibleDays: 1, reason: 'HR test', status: 'PENDING' },
    })
    const lrCa = await db.leaveRequest.create({
      data: { employeeId: eCaLqs, leaveTypeId: ltLqsPaid, startDate: new Date('2026-06-15T00:00:00.000Z'), endDate: new Date('2026-06-15T00:00:00.000Z'), deductibleDays: 1, reason: 'CA test', status: 'PENDING' },
    })

    // HR CANNOT approve or reject EMPLOYEE leave (403)
    currentAuthUser = { id: hrLqsUser, role: 'HR', employeeId: eHrLqs }
    expect((await leavePATCH(req(`/api/leaves/${lrEmp.id}`, 'PATCH', { status: 'APPROVED' }), { params: Promise.resolve({ id: lrEmp.id }) })).status).toBe(403)
    expect((await leavePATCH(req(`/api/leaves/${lrEmp.id}`, 'PATCH', { status: 'REJECTED' }), { params: Promise.resolve({ id: lrEmp.id }) })).status).toBe(403)

    // EMPLOYEE CANNOT approve leave (403)
    currentAuthUser = { id: empNitrogenUser, role: 'EMPLOYEE', employeeId: eNitrogen }
    expect((await leavePATCH(req(`/api/leaves/${lrEmp.id}`, 'PATCH', { status: 'APPROVED' }), { params: Promise.resolve({ id: lrEmp.id }) })).status).toBe(403)

    // Cross-company COMPANY_ADMIN CANNOT approve LQS employee leave (403)
    currentAuthUser = { id: caLkeUser, role: 'COMPANY_ADMIN', employeeId: null }
    expect((await leavePATCH(req(`/api/leaves/${lrEmp.id}`, 'PATCH', { status: 'APPROVED' }), { params: Promise.resolve({ id: lrEmp.id }) })).status).toBe(403)

    // LQS COMPANY_ADMIN CANNOT self-approve own leave (403)
    currentAuthUser = { id: caLqsUser, role: 'COMPANY_ADMIN', employeeId: eCaLqs }
    expect((await leavePATCH(req(`/api/leaves/${lrCa.id}`, 'PATCH', { status: 'APPROVED' }), { params: Promise.resolve({ id: lrCa.id }) })).status).toBe(403)

    // LQS COMPANY_ADMIN CAN approve company EMPLOYEE and HR leave (200)
    expect((await leavePATCH(req(`/api/leaves/${lrEmp.id}`, 'PATCH', { status: 'APPROVED' }), { params: Promise.resolve({ id: lrEmp.id }) })).status).toBe(200)
    expect((await leavePATCH(req(`/api/leaves/${lrHr.id}`, 'PATCH', { status: 'APPROVED' }), { params: Promise.resolve({ id: lrHr.id }) })).status).toBe(200)

    // SUPER_ADMIN CAN approve COMPANY_ADMIN leave (200)
    currentAuthUser = { id: saUser, role: 'SUPER_ADMIN', employeeId: null }
    expect((await leavePATCH(req(`/api/leaves/${lrCa.id}`, 'PATCH', { status: 'APPROVED' }), { params: Promise.resolve({ id: lrCa.id }) })).status).toBe(200)
  })
})
