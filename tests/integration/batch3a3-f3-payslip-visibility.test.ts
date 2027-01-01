import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
const originalEnvSnapshot = {
  DATABASE_URL: process.env.DATABASE_URL,
  ENABLE_DEMO_MODULES: process.env.ENABLE_DEMO_MODULES,
  EMAIL_ENABLED: process.env.EMAIL_ENABLED,
  ENABLE_COMPANY_MAIL: process.env.ENABLE_COMPANY_MAIL,
  COMPANY_MAIL_BACKGROUND_SYNC: process.env.COMPANY_MAIL_BACKGROUND_SYNC,
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'
process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'false'

let currentAuthUser = {
  id: '',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
  name: 'Test User',
}
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { POST as payrollPOST, PATCH as payrollPATCH, GET as payrollGET } from '@/app/api/payroll/route'
import { GET as payslipPdfGET } from '@/app/api/payroll/[id]/pdf/route'
import PayrollPage from '@/app/(app)/payroll/page'
import PayslipPage from '@/app/(app)/payroll/[id]/slip/page'
import DashboardPage from '@/app/(app)/dashboard/page'

describe('Batch 3A.3 F3: Employee PAID-Only Payslip Visibility & Notifications (unihr-test-db)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compId = `f3_comp_${suffix}`

  const saUserId = `f3_sa_${suffix}`
  const saEmail = `f3_sa_${suffix}@unihr.test`
  const saPassword = `F3Super_${suffix}!9`

  const caUserId = `f3_ca_${suffix}`
  const hrUserId = `f3_hr_${suffix}`
  const mgrUserId = `f3_mgr_${suffix}`
  const emp1UserId = `f3_emp1_${suffix}`
  const emp2UserId = `f3_emp2_${suffix}`

  const hrEmpId = `f3_e_hr_${suffix}`
  const mgrEmpId = `f3_e_mgr_${suffix}`
  const emp1Id = `f3_e_1_${suffix}`
  const emp2Id = `f3_e_2_${suffix}`

  let septRunId = ''
  let emp1SeptLineId = ''
  let hrSeptLineId = ''
  let mgrSeptLineId = ''
  let augV2OnlyRunId = ''
  let emp1AugV2OnlyLineId = ''

  beforeAll(async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        throw new Error(`Unexpected outbound fetch in batch3a3-f3-payslip-visibility.test.ts: ${String(input)}`)
      })
    )
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.create({
      data: {
        id: compId,
        name: `F3 Co ${suffix}`,
        code: `F3_${suffix}`,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })

    await db.companyPayRule.create({
      data: {
        companyId: compId,
        workingDaysBasis: 'CALENDAR',
        lopDeductionMode: 'GROSS',
        timezone: 'Asia/Kolkata',
      },
    })

    await db.shift.create({
      data: {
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
        { id: saUserId, email: saEmail, name: 'F3 SA', role: 'SUPER_ADMIN', passwordHash: hashPassword(saPassword), isActive: true },
        { id: caUserId, email: `f3_ca_${suffix}@unihr.test`, name: 'F3 CA', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: hrUserId, email: `f3_hr_${suffix}@unihr.test`, name: 'F3 HR', role: 'HR', passwordHash: 'x', isActive: true },
        { id: mgrUserId, email: `f3_mgr_${suffix}@unihr.test`, name: 'F3 Mgr', role: 'MANAGER', passwordHash: 'x', isActive: true },
        { id: emp1UserId, email: `f3_emp1_${suffix}@unihr.test`, name: 'F3 Emp1', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: emp2UserId, email: `f3_emp2_${suffix}@unihr.test`, name: 'F3 Emp2', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caUserId, companyId: compId },
        { userId: hrUserId, companyId: compId },
      ],
    })

    const staff = [
      { id: hrEmpId, userId: hrUserId, code: `F3HR_${suffix}`, net: '42111.00' },
      { id: mgrEmpId, userId: mgrUserId, code: `F3MG_${suffix}`, net: '51222.00' },
      { id: emp1Id, userId: emp1UserId, code: `F3E1_${suffix}`, net: '36333.00' },
      { id: emp2Id, userId: emp2UserId, code: `F3E2_${suffix}`, net: '39444.00' },
    ]
    for (const s of staff) {
      await db.employee.create({
        data: {
          id: s.id,
          userId: s.userId,
          employeeCode: s.code,
          status: 'ACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          baseSalary: new Prisma.Decimal(s.net),
          assignments: { create: { companyId: compId, isPrimary: true } },
          statutoryProfile: { create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false } },
          salaryStructures: {
            create: {
              effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
              components: {
                create: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal(s.net), isTaxable: true, isStatutory: true }],
              },
            },
          },
        },
      })
    }

    // Seed full September 2026 attendance
    const attRows: Prisma.AttendanceCreateManyInput[] = []
    for (let d = 1; d <= 30; d++) {
      const dt = new Date(Date.UTC(2026, 8, d, 0, 0, 0, 0))
      const status = dt.getUTCDay() === 0 ? 'WEEKOFF' : 'PRESENT'
      for (const s of staff) {
        attRows.push({ employeeId: s.id, companyId: compId, date: dt, status, isLop: false, source: 'MANUAL' })
      }
    }
    await db.attendance.createMany({ data: attRows })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, caUserId] } } })
    await db.emailLog.deleteMany({
      where: {
        to: {
          in: [
            `f3_hr_${suffix}@unihr.test`,
            `f3_mgr_${suffix}@unihr.test`,
            `f3_emp1_${suffix}@unihr.test`,
            `f3_emp2_${suffix}@unihr.test`,
          ],
        },
      },
    })
    await db.notification.deleteMany({ where: { userId: { in: [emp1UserId, emp2UserId, hrUserId, mgrUserId] } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compId } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
    await db.payrollLine.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id, hrEmpId, mgrEmpId] } } })
    await db.payrollRun.deleteMany({ where: { companyId: compId } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id, hrEmpId, mgrEmpId] } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: [emp1Id, emp2Id, hrEmpId, mgrEmpId] } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id, hrEmpId, mgrEmpId] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id, hrEmpId, mgrEmpId] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.userCompanyScope.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: { in: [emp1Id, emp2Id, hrEmpId, mgrEmpId] } } })
    await db.shift.deleteMany({ where: { companyId: compId } })
    await db.companyPayRule.deleteMany({ where: { companyId: compId } })
    await db.company.deleteMany({ where: { id: compId } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, caUserId, hrUserId, mgrUserId, emp1UserId, emp2UserId] } } })
    await db.$disconnect()
    vi.unstubAllGlobals()
    for (const [key, val] of Object.entries(originalEnvSnapshot)) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
  })

  function safeStringify(val: unknown): string {
    const seen = new WeakSet()
    return JSON.stringify(val, (_k, v) => {
      if (typeof v === 'object' && v !== null) {
        if (seen.has(v)) return '[Circular]'
        seen.add(v)
      }
      return v
    })
  }

  async function expectNotFound(promise: Promise<unknown>) {
    try {
      await promise
      expect.unreachable('Expected Next.js notFound() to throw')
    } catch (err: unknown) {
      const digest = (err as { digest?: string; message?: string })?.digest || (err as Error)?.message || ''
      expect(digest).toContain('404')
    }
  }

  it('1. DRAFT run creates NO notification and hides payslips from API, /payroll, /dashboard, /slip, and PDF for EMPLOYEE', async () => {
    currentAuthUser = { id: caUserId, role: 'COMPANY_ADMIN', employeeId: null, name: 'F3 CA' }
    const postRes = await payrollPOST(
      new Request('http://localhost:3001/api/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: compId, month: 9, year: 2026 }),
      })
    )
    expect(postRes.status).toBe(200)
    septRunId = (await postRes.json()).data.id

    const lines = await db.payrollLine.findMany({ where: { runId: septRunId } })
    emp1SeptLineId = lines.find((l) => l.employeeId === emp1Id)!.id
    hrSeptLineId = lines.find((l) => l.employeeId === hrEmpId)!.id
    mgrSeptLineId = lines.find((l) => l.employeeId === mgrEmpId)!.id

    // Notification must NOT exist on DRAFT
    const notifCountDraft = await db.notification.count({ where: { userId: emp1UserId } })
    expect(notifCountDraft).toBe(0)

    currentAuthUser = { id: emp1UserId, role: 'EMPLOYEE', employeeId: emp1Id, name: 'F3 Emp1' }
    const apiRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
    expect((await apiRes.json()).data).toEqual([])

    const pdfRes = await payslipPdfGET(
      new Request(`http://localhost:3001/api/payroll/${emp1SeptLineId}/pdf`),
      { params: Promise.resolve({ id: emp1SeptLineId }) }
    )
    expect(pdfRes.status).toBe(404)

    const payrollTree = await PayrollPage({ searchParams: Promise.resolve({}) })
    expect(JSON.stringify(payrollTree)).toContain('No payslips yet.')
    expect(JSON.stringify(payrollTree)).not.toContain('36,333')

    const dashTree = await DashboardPage()
    expect(JSON.stringify(dashTree)).not.toContain('36,333')
    expect(JSON.stringify(dashTree)).not.toContain('DRAFT')

    await expectNotFound(PayslipPage({ params: Promise.resolve({ id: emp1SeptLineId }) }))
  })

  it('2. PROCESSED run creates NO notification and hides payslips from API, /payroll, /dashboard, /slip, and PDF for approved non-admins (EMPLOYEE, HR) and retired MANAGER', async () => {
    currentAuthUser = { id: caUserId, role: 'COMPANY_ADMIN', employeeId: null, name: 'F3 CA' }
    const lockRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${septRunId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'LOCKED' }),
      })
    )
    expect(lockRes.status).toBe(200)

    const procRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${septRunId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PROCESSED' }),
      })
    )
    expect(procRes.status).toBe(200)

    const notifCountProc = await db.notification.count({ where: { userId: emp1UserId } })
    expect(notifCountProc).toBe(0)

    const nonAdmins = [
      { id: emp1UserId, role: 'EMPLOYEE', employeeId: emp1Id, name: 'F3 Emp1', slipId: emp1SeptLineId, netText: '36,333' },
      { id: hrUserId, role: 'HR', employeeId: hrEmpId, name: 'F3 HR', slipId: hrSeptLineId, netText: '42,111' },
    ]
    for (const actor of nonAdmins) {
      currentAuthUser = { id: actor.id, role: actor.role, employeeId: actor.employeeId, name: actor.name }

      const apiRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
      expect((await apiRes.json()).data).toEqual([])

      const pdfRes = await payslipPdfGET(
        new Request(`http://localhost:3001/api/payroll/${actor.slipId}/pdf`),
        { params: Promise.resolve({ id: actor.slipId }) }
      )
      expect(pdfRes.status).toBe(404)

      const payrollTree = await PayrollPage({ searchParams: Promise.resolve({}) })
      expect(JSON.stringify(payrollTree)).toContain('No payslips yet.')
      expect(JSON.stringify(payrollTree)).not.toContain(actor.netText)

      await expectNotFound(PayslipPage({ params: Promise.resolve({ id: actor.slipId }) }))
    }

    // Retired MANAGER role: never sees PROCESSED slips on API/PDF and is redirected away from payroll pages
    currentAuthUser = { id: mgrUserId, role: 'MANAGER', employeeId: mgrEmpId, name: 'F3 Mgr' }
    const mgrApiRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
    expect((await mgrApiRes.json()).data).toEqual([])
    const mgrPdfRes = await payslipPdfGET(
      new Request(`http://localhost:3001/api/payroll/${mgrSeptLineId}/pdf`),
      { params: Promise.resolve({ id: mgrSeptLineId }) }
    )
    expect(mgrPdfRes.status).toBe(404)
    await expect(PayrollPage({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining('/dashboard'),
    })
    await expect(PayslipPage({ params: Promise.resolve({ id: mgrSeptLineId }) })).rejects.toMatchObject({
      digest: expect.stringContaining('/dashboard'),
    })

    currentAuthUser = { id: emp1UserId, role: 'EMPLOYEE', employeeId: emp1Id, name: 'F3 Emp1' }
    const dashTree = await DashboardPage()
    expect(JSON.stringify(dashTree)).not.toContain('36,333')
    expect(JSON.stringify(dashTree)).not.toContain('PROCESSED')
  })

  it('3. Transition to PAID creates notification inside tx and makes payslips visible across API, /payroll (PayrollLine without legacy rows too), /dashboard, /slip, and PDF for owner only', async () => {
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null, name: 'F3 SA' }
    const paidRes = await payrollPATCH(
      new Request(`http://localhost:3001/api/payroll?runId=${septRunId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F3-001', email: saEmail, password: saPassword }),
      })
    )
    expect(paidRes.status).toBe(200)

    // Notification MUST now exist (created in ->PAID transaction)
    const notifs = await db.notification.findMany({ where: { userId: emp1UserId } })
    expect(notifs.length).toBe(1)

    // Delete legacy Payroll rows for Sept 2026 to prove PayrollPage + DashboardPage work directly from PayrollLine/PayrollRun v2
    await db.payroll.deleteMany({ where: { employeeId: emp1Id } })

    // Also add an older PAID August 2026 PayrollLine-only run so both Paid runs render
    const augRun = await db.payrollRun.create({
      data: {
        companyId: compId,
        month: 8,
        year: 2026,
        status: 'PAID',
        totalGross: new Prisma.Decimal('36333.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('36333.00'),
        paidAt: new Date('2026-09-01T10:00:00.000Z'),
      },
    })
    augV2OnlyRunId = augRun.id
    const augLine = await db.payrollLine.create({
      data: {
        runId: augV2OnlyRunId,
        employeeId: emp1Id,
        gross: new Prisma.Decimal('36333.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        tds: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('36333.00'),
        daysPaid: new Prisma.Decimal('31.00'),
        lopDays: new Prisma.Decimal('0.00'),
        componentBreakdown: JSON.stringify({
          earnings: [{ name: 'BASIC', amount: '36333.00' }],
          deductions: [],
        }),
      },
    })
    emp1AugV2OnlyLineId = augLine.id

    // Owner (EMPLOYEE) sees PAID lines on GET /api/payroll, PDF, /payroll, /dashboard, /slip
    currentAuthUser = { id: emp1UserId, role: 'EMPLOYEE', employeeId: emp1Id, name: 'F3 Emp1' }
    const apiJson = await (await payrollGET(new Request('http://localhost:3001/api/payroll'))).json()
    expect(apiJson.data.length).toBe(2)
    expect(apiJson.data.every((r: { status: string }) => r.status === 'PAID')).toBe(true)

    const pdfRes = await payslipPdfGET(
      new Request(`http://localhost:3001/api/payroll/${emp1AugV2OnlyLineId}/pdf`),
      { params: Promise.resolve({ id: emp1AugV2OnlyLineId }) }
    )
    expect(pdfRes.status).toBe(200)
    expect(pdfRes.headers.get('Content-Type')).toBe('application/pdf')

    const payrollTree = await PayrollPage({ searchParams: Promise.resolve({}) })
    const payrollStr = safeStringify(payrollTree)
    expect(payrollStr).toContain('36,333')
    expect(payrollStr).toContain(`/payroll/${emp1AugV2OnlyLineId}/slip`)

    const septLine = await db.payrollLine.findUnique({ where: { id: emp1SeptLineId } })
    const dashTree = await DashboardPage()
    const dashStr = safeStringify(dashTree)
    expect(dashStr).toContain(septLine!.net.toNumber().toLocaleString('en-IN', { minimumFractionDigits: 2 }))
    expect(dashStr).toContain('9/2026 · PAID')

    const slipTree = await PayslipPage({ params: Promise.resolve({ id: emp1AugV2OnlyLineId }) })
    expect(safeStringify(slipTree)).toContain('36,333')

    // HR & MANAGER own PAID payslips are visible when PAID
    currentAuthUser = { id: hrUserId, role: 'HR', employeeId: hrEmpId, name: 'F3 HR' }
    const hrPdf = await payslipPdfGET(
      new Request(`http://localhost:3001/api/payroll/${hrSeptLineId}/pdf`),
      { params: Promise.resolve({ id: hrSeptLineId }) }
    )
    expect(hrPdf.status).toBe(200)
  })

  it('4. HR and EMPLOYEE see ONLY their own PAID payslips; retired MANAGER is redirected on payroll pages and cannot view foreign slips', async () => {
    const emp2Line = await db.payrollLine.findFirstOrThrow({
      where: { runId: septRunId, employeeId: emp2Id },
    })

    const actors = [
      { id: hrUserId, role: 'HR', employeeId: hrEmpId, name: 'F3 HR', ownLineId: hrSeptLineId, foreignLineId: emp1SeptLineId },
      { id: emp2UserId, role: 'EMPLOYEE', employeeId: emp2Id, name: 'F3 Emp2', ownLineId: emp2Line.id, foreignLineId: emp1SeptLineId },
    ]

    for (const actor of actors) {
      currentAuthUser = { id: actor.id, role: actor.role, employeeId: actor.employeeId, name: actor.name }

      // Own PAID slip PDF -> 200
      const ownPdf = await payslipPdfGET(
        new Request(`http://localhost:3001/api/payroll/${actor.ownLineId}/pdf`),
        { params: Promise.resolve({ id: actor.ownLineId }) }
      )
      expect(ownPdf.status).toBe(200)

      // GET /api/payroll lists ONLY their own PAID slips (foreign slip absent)
      const listRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
      expect(listRes.status).toBe(200)
      const listJson = await listRes.json()
      const returnedIds = (listJson.data as Array<{ id: string }>).map((row) => row.id)
      expect(returnedIds).toContain(actor.ownLineId)
      expect(returnedIds).not.toContain(actor.foreignLineId)
      expect((listJson.data as Array<{ employeeId: string }>).every((row) => row.employeeId === actor.employeeId)).toBe(true)

      // Another employee's PAID slip PDF -> 404
      const foreignPdf = await payslipPdfGET(
        new Request(`http://localhost:3001/api/payroll/${actor.foreignLineId}/pdf`),
        { params: Promise.resolve({ id: actor.foreignLineId }) }
      )
      expect(foreignPdf.status).toBe(404)

      // Another employee's PAID slip page -> 404 (notFound)
      await expectNotFound(PayslipPage({ params: Promise.resolve({ id: actor.foreignLineId }) }))
    }

    // Retired MANAGER role: foreign slip PDF -> 404, foreign slip absent from list, payroll pages redirect to /dashboard
    currentAuthUser = { id: mgrUserId, role: 'MANAGER', employeeId: mgrEmpId, name: 'F3 Mgr' }
    const mgrListRes = await payrollGET(new Request('http://localhost:3001/api/payroll'))
    expect(mgrListRes.status).toBe(200)
    const mgrListIds = ((await mgrListRes.json()).data as Array<{ id: string }>).map((row) => row.id)
    expect(mgrListIds).not.toContain(emp1SeptLineId)
    const mgrForeignPdf = await payslipPdfGET(
      new Request(`http://localhost:3001/api/payroll/${emp1SeptLineId}/pdf`),
      { params: Promise.resolve({ id: emp1SeptLineId }) }
    )
    expect(mgrForeignPdf.status).toBe(404)
    await expect(PayslipPage({ params: Promise.resolve({ id: emp1SeptLineId }) })).rejects.toMatchObject({
      digest: expect.stringContaining('/dashboard'),
    })
  })

  it('5. ->PAID email dispatch runs outside DB transaction and send failure logs FAILED to EmailLog without failing payroll PAID transition', async () => {
    const julyRun = await db.payrollRun.create({
      data: {
        companyId: compId,
        month: 7,
        year: 2026,
        status: 'PROCESSED',
        totalGross: new Prisma.Decimal('36333.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('36333.00'),
        lines: {
          create: {
            employeeId: emp1Id,
            gross: new Prisma.Decimal('36333.00'),
            deductions: new Prisma.Decimal('0.00'),
            statutory: new Prisma.Decimal('0.00'),
            tds: new Prisma.Decimal('0.00'),
            net: new Prisma.Decimal('36333.00'),
            daysPaid: new Prisma.Decimal('31.00'),
            lopDays: new Prisma.Decimal('0.00'),
            componentBreakdown: JSON.stringify({
              earnings: [{ name: 'BASIC', amount: '36333.00' }],
              deductions: [],
            }),
          },
        },
      },
    })

    const prevEmailEnabled = process.env.EMAIL_ENABLED
    const prevResendKey = process.env.RESEND_API_KEY
    const origFetch = globalThis.fetch

    try {
      process.env.EMAIL_ENABLED = 'true'
      process.env.RESEND_API_KEY = 'test-invalid-resend-key'
      globalThis.fetch = vi.fn(async () => {
        throw new Error('Simulated Resend network failure')
      }) as typeof fetch

      currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null, name: 'F3 SA' }
      const res = await payrollPATCH(
        new Request(`http://localhost:3001/api/payroll?runId=${julyRun.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.0.1' },
          body: JSON.stringify({ status: 'PAID', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR-F3-001', email: saEmail, password: saPassword }),
        })
      )
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.data.status).toBe('PAID')

      const runInDb = await db.payrollRun.findUnique({ where: { id: julyRun.id } })
      expect(runInDb?.status).toBe('PAID')

      const failedLogs = await db.emailLog.findMany({
        where: {
          to: `f3_emp1_${suffix}@unihr.test`,
          subject: 'Payslip Available for 7/2026',
          status: 'FAILED',
        },
      })
      expect(failedLogs.length).toBeGreaterThanOrEqual(1)
      expect(failedLogs[0].error).toContain('Simulated Resend network failure')
    } finally {
      globalThis.fetch = origFetch
      if (prevEmailEnabled === undefined) delete process.env.EMAIL_ENABLED
      else process.env.EMAIL_ENABLED = prevEmailEnabled
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY
      else process.env.RESEND_API_KEY = prevResendKey
    }
  })
})
