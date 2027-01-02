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

describe('Batch 3A.3 F1: Payroll Authz & PAID Step-Up Integration Tests (unihr-test-db)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compAId = `f1_comp_a_${suffix}`
  const compBId = `f1_comp_b_${suffix}`

  const saUserId = `f1_sa_${suffix}`
  const saEmail = `f1_sa_${suffix}@unihr.test`
  const saPassword = `SuperPass_${suffix}!9`
  const saBUserId = `f1_sab_${suffix}`
  const saBEmail = `f1_sab_${suffix}@unihr.test`
  const saBPassword = `SuperPassB_${suffix}!9`

  const adminAUserId = `f1_adma_${suffix}`
  const adminAPassword = `AdminPass_${suffix}!9`
  const adminBUserId = `f1_admb_${suffix}`
  const hrAUserId = `f1_hra_${suffix}`
  const empAUserId = `f1_empa_${suffix}`
  const empBUserId = `f1_empb_${suffix}`
  const empAId = `f1_e_a_${suffix}`
  const empBId = `f1_e_b_${suffix}`

  let runAId = ''
  let runBId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `F1 Co A ${suffix}`, code: `F1A_${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, name: `F1 Co B ${suffix}`, code: `F1B_${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })

    await db.companyPayRule.createMany({
      data: [
        { companyId: compAId, workingDaysBasis: 'CALENDAR', lopDeductionMode: 'GROSS', timezone: 'Asia/Kolkata' },
        { companyId: compBId, workingDaysBasis: 'CALENDAR', lopDeductionMode: 'GROSS', timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: saEmail, name: 'F1 Super Admin', role: 'SUPER_ADMIN', passwordHash: hashPassword(saPassword), isActive: true },
        { id: saBUserId, email: saBEmail, name: 'F1 Super Admin B', role: 'SUPER_ADMIN', passwordHash: hashPassword(saBPassword), isActive: true },
        { id: adminAUserId, email: `f1_adma_${suffix}@unihr.test`, name: 'F1 Admin A', role: 'COMPANY_ADMIN', passwordHash: hashPassword(adminAPassword), isActive: true },
        { id: adminBUserId, email: `f1_admb_${suffix}@unihr.test`, name: 'F1 Admin B', role: 'COMPANY_ADMIN', passwordHash: hashPassword(adminAPassword), isActive: true },
        { id: hrAUserId, email: `f1_hra_${suffix}@unihr.test`, name: 'F1 HR A', role: 'HR', passwordHash: 'x', isActive: true },
        { id: empAUserId, email: `f1_empa_${suffix}@unihr.test`, name: 'F1 Emp A', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empBUserId, email: `f1_empb_${suffix}@unihr.test`, name: 'F1 Emp B', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: adminAUserId, companyId: compAId },
        { userId: adminBUserId, companyId: compBId },
        { userId: hrAUserId, companyId: compAId },
      ],
    })

    await db.employee.create({
      data: {
        id: empAId,
        userId: empAUserId,
        employeeCode: `F1EA_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: { create: { companyId: compAId, isPrimary: true } },
        statutoryProfile: { create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false } },
        salaryStructures: {
          create: {
            effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
            components: {
              create: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('30000.00'), isTaxable: true, isStatutory: true }],
            },
          },
        },
      },
    })

    await db.employee.create({
      data: {
        id: empBId,
        userId: empBUserId,
        employeeCode: `F1EB_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('35000.00'),
        assignments: { create: { companyId: compBId, isPrimary: true } },
        statutoryProfile: { create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false } },
        salaryStructures: {
          create: {
            effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
            components: {
              create: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('35000.00'), isTaxable: true, isStatutory: true }],
            },
          },
        },
      },
    })

    // Seed full September 2026 attendance so no missing-day exceptions block PROCESSED
    const attRows: Prisma.AttendanceCreateManyInput[] = []
    for (let d = 1; d <= 30; d++) {
      const dt = new Date(Date.UTC(2026, 8, d, 0, 0, 0, 0))
      const status = dt.getUTCDay() === 0 ? 'WEEKOFF' : 'PRESENT'
      attRows.push({ employeeId: empAId, companyId: compAId, date: dt, status, isLop: false, source: 'MANUAL' })
      attRows.push({ employeeId: empBId, companyId: compBId, date: dt, status, isLop: false, source: 'MANUAL' })
    }
    await db.attendance.createMany({ data: attRows })

    // Create DRAFT run A (by COMPANY_ADMIN A) and DRAFT run B (by COMPANY_ADMIN B so SA can mark PAID)
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const resA = await payrollPOST(
      new Request('http://localhost:3001/api/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: compAId, month: 9, year: 2026 }),
      })
    )
    expect(resA.status).toBe(200)
    runAId = (await resA.json()).data.id

    currentAuthUser = { id: adminBUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const resB = await payrollPOST(
      new Request('http://localhost:3001/api/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: compBId, month: 9, year: 2026 }),
      })
    )
    expect(resB.status).toBe(200)
    runBId = (await resB.json()).data.id
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, saBUserId, adminAUserId, adminBUserId, hrAUserId] } } })
    await db.notification.deleteMany({ where: { userId: { in: [empAUserId, empBUserId] } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payrollLine.deleteMany({ where: { employeeId: { in: [empAId, empBId] } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [empAId, empBId] } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: [empAId, empBId] } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: [empAId, empBId] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [empAId, empBId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [empAId, empBId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, saBUserId, adminAUserId, adminBUserId, hrAUserId, empAUserId, empBUserId] } } })
    await db.$disconnect()
  })

  it('1. Rejects HR attempting to process payroll run with 403', async () => {
    currentAuthUser = { id: hrAUserId, role: 'HR', employeeId: null }
    const res = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'LOCKED' }),
      })
    )
    expect(res.status).toBe(403)
  })

  it('2. Rejects cross-company COMPANY_ADMIN B attempting to process Company A run with 403', async () => {
    currentAuthUser = { id: adminBUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const res = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'LOCKED' }),
      })
    )
    expect(res.status).toBe(403)
  })

  it('3. Allows in-scope COMPANY_ADMIN A to advance DRAFT -> LOCKED -> PROCESSED (200) without step-up password', async () => {
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const lockRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'LOCKED' }),
      })
    )
    expect(lockRes.status).toBe(200)

    const procRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PROCESSED' }),
      })
    )
    expect(procRes.status).toBe(200)
    const procJson = await procRes.json()
    expect(procJson.data.status).toBe('PROCESSED')
  })

  it('4. Allows SUPER_ADMIN to advance DRAFT -> LOCKED -> PROCESSED (200) without step-up password', async () => {
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const lockRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runBId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'LOCKED' }),
      })
    )
    expect(lockRes.status).toBe(200)

    const procRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runBId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PROCESSED' }),
      })
    )
    expect(procRes.status).toBe(200)
    const procJson = await procRes.json()
    expect(procJson.data.status).toBe('PROCESSED')
  })

  it('5. Rejects COMPANY_ADMIN A attempting to mark PROCESSED run as PAID with 403', async () => {
    currentAuthUser = { id: adminAUserId, role: 'COMPANY_ADMIN', employeeId: null }
    const res = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F1-001', email: `f1_adma_${suffix}@unihr.test`, password: adminAPassword }),
      })
    )
    expect(res.status).toBe(403)
  })

  it('6. Rejects SUPER_ADMIN marking PROCESSED -> PAID without step-up password in body (403), including header-only creds', async () => {
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const noCredsRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F1-002' }),
      })
    )
    expect(noCredsRes.status).toBe(403)

    const headerOnlyRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-step-up-email': saEmail,
          'x-step-up-password': saPassword,
        },
        body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F1-002' }),
      })
    )
    expect(headerOnlyRes.status).toBe(403)
    const failures = await db.auditLog.findMany({
      where: { action: 'STEP_UP_FAILURE', entityId: runAId },
    })
    expect(failures.filter(r => r.userId === saUserId)).toHaveLength(2)
    for (const entry of failures) {
      expect(entry.companyId).toBe(compAId)
      expect(entry.meta).not.toContain(saPassword)
      expect(entry.meta).not.toContain('UTR-F1')
    }
  })

  it('7. Rejects SUPER_ADMIN marking PROCESSED -> PAID with wrong password (403) and logs STEP_UP_FAILURE', async () => {
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const res = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.1' },
        body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F1-003', email: saEmail, password: 'WrongPassword!123' }),
      })
    )
    expect(res.status).toBe(403)

    const failLog = await db.auditLog.findFirst({
      where: { userId: saUserId, action: 'STEP_UP_FAILURE' },
      orderBy: { createdAt: 'desc' },
    })
    expect(failLog).toMatchObject({ companyId: compAId, entity: 'Security' })
    expect(failLog?.meta).not.toContain('WrongPassword!123')
  })

  it('8. Allows SUPER_ADMIN marking PROCESSED -> PAID with right step-up password (200)', async () => {
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const res = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.1' },
        body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F1-004', email: saEmail, password: saPassword }),
      })
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.status).toBe('PAID')

    const runInDb = await db.payrollRun.findUnique({ where: { id: runAId } })
    expect(runInDb?.status).toBe('PAID')
  })

  it('9. Rejects SA-A attempting PAID with SA-B valid credentials in body (403) and accepts case-insensitive own email (200)', async () => {
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
    const mismatchRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runBId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.1' },
        body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F1-005', email: saBEmail, password: saBPassword }),
      })
    )
    expect(mismatchRes.status).toBe(403)

    const stillProcessed = await db.payrollRun.findUnique({ where: { id: runBId } })
    expect(stillProcessed?.status).toBe('PROCESSED')

    const caseRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${runBId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.1' },
        body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F1-006', email: saEmail.toUpperCase(), password: saPassword }),
      })
    )
    expect(caseRes.status).toBe(200)
    const runBInDb = await db.payrollRun.findUnique({ where: { id: runBId } })
    expect(runBInDb?.status).toBe('PAID')
  })
})
