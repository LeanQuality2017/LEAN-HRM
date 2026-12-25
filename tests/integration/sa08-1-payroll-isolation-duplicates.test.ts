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
import {
  GET as payrollGET,
  POST as payrollPOST,
  PATCH as payrollPATCH,
} from '@/app/api/payroll/route'
import { GET as pdfGET } from '@/app/api/payroll/[id]/pdf/route'
import { GET as exportGET } from '@/app/api/export/[type]/route'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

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

describe('SA-08.1: Payroll Cross-Company Isolation & Duplicate Generation Integrity (unihr_test)', () => {
  const suffix = `sa081_${Date.now().toString().slice(-6)}`
  const compLqs = `${suffix}_lqs`
  const compLke = `${suffix}_lke`

  const saUser = `${suffix}_sa`
  const saEmail = `${suffix}_sa@unihr.test`
  const saPass = `Sa081Pass!${suffix}`

  const multiAdminUser = `${suffix}_multi`
  const lqsAdminUser = `${suffix}_ca_lqs`
  const noScopeAdminUser = `${suffix}_ca_none`
  const empLqsUser = `${suffix}_u_lqs`
  const empLkeUser = `${suffix}_u_lke`
  const empSharedUser = `${suffix}_u_sh`

  const empLqs = `${suffix}_e_lqs`
  const empLke = `${suffix}_e_lke`
  const empShared = `${suffix}_e_sh`

  let lkeRunId = ''
  let lkeLineId = ''
  let lqsDupRunId = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compLqs, name: `SA081 LQS ${suffix}`, code: `Q${suffix.slice(-5)}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compLke, name: `SA081 LKE ${suffix}`, code: `K${suffix.slice(-5)}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })

    await db.companyPayRule.createMany({
      data: [
        { companyId: compLqs, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: compLke, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUser, email: saEmail, name: 'SA081 Owner', role: 'SUPER_ADMIN', passwordHash: hashPassword(saPass), isActive: true },
        { id: multiAdminUser, email: `${suffix}_multi@unihr.test`, name: 'Multi Admin', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: lqsAdminUser, email: `${suffix}_calqs@unihr.test`, name: 'LQS Admin', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: noScopeAdminUser, email: `${suffix}_canone@unihr.test`, name: 'No Scope Admin', role: 'COMPANY_ADMIN', passwordHash: 'x', isActive: true },
        { id: empLqsUser, email: `${suffix}_elqs@unihr.test`, name: 'LQS Staff', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empLkeUser, email: `${suffix}_elke@unihr.test`, name: 'LKE Staff', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
        { id: empSharedUser, email: `${suffix}_esh@unihr.test`, name: 'Shared Staff', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: multiAdminUser, companyId: compLqs },
        { userId: multiAdminUser, companyId: compLke },
        { userId: lqsAdminUser, companyId: compLqs },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: empLqs, userId: empLqsUser, employeeCode: `S8Q${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('30000.00') },
        { id: empLke, userId: empLkeUser, employeeCode: `S8K${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('40000.00') },
        { id: empShared, userId: empSharedUser, employeeCode: `S8S${suffix.slice(-5)}`, status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z'), baseSalary: new Prisma.Decimal('50000.00') },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empLqs, companyId: compLqs, isPrimary: true },
        { employeeId: empLke, companyId: compLke, isPrimary: true },
        { employeeId: empShared, companyId: compLqs, isPrimary: true },
        { employeeId: empShared, companyId: compLke, isPrimary: false },
      ],
    })

    await db.statutoryProfile.createMany({
      data: [empLqs, empLke, empShared].map((employeeId) => ({
        employeeId,
        tdsRegime: 'NEW',
        pfApplicable: false,
        esiApplicable: false,
      })),
    })

    for (const [employeeId, companyId, amount] of [
      [empLqs, compLqs, '30000.00'],
      [empLke, compLke, '40000.00'],
      [empShared, compLqs, '50000.00'],
      [empShared, compLke, '50000.00'],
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

    await seedAttendance(empLqs, compLqs, 2026, 4)
    await seedAttendance(empLke, compLke, 2026, 4)
    await seedAttendance(empShared, compLqs, 2026, 4)
    await seedAttendance(empShared, compLke, 2026, 4)

    // Create LKE April 2026 run as multi-company admin
    currentAuthUser = { id: multiAdminUser, role: 'COMPANY_ADMIN', employeeId: null }
    const lkeRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compLke, month: 4, year: 2026 }))
    expect(lkeRes.status).toBe(200)
    lkeRunId = ((await lkeRes.json()) as { data: { id: string } }).data.id
    const lkeLine = await db.payrollLine.findFirstOrThrow({ where: { runId: lkeRunId, employeeId: empLke } })
    lkeLineId = lkeLine.id
  })

  afterAll(async () => {
    const compIds = [compLqs, compLke]
    const empIds = [empLqs, empLke, empShared]
    const userIds = [saUser, multiAdminUser, lqsAdminUser, noScopeAdminUser, empLqsUser, empLkeUser, empSharedUser]
    await db.notification.deleteMany({ where: { userId: { in: userIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: { in: compIds } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: compIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: compIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: compIds } } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: compIds } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: empIds } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: compIds } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: userIds } } })
    await db.employee.deleteMany({ where: { id: { in: empIds } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: compIds } } })
    await db.company.deleteMany({ where: { id: { in: compIds } } })
    await db.$disconnect()
  })

  it('enforces cross-company isolation for reads, runId filter, generate, export, and PDF while preserving multi-company and Super Admin access', async () => {
    // 1. LQS-only admin denied explicit LKE read, generate, export, and PDF
    currentAuthUser = { id: lqsAdminUser, role: 'COMPANY_ADMIN', employeeId: null }

    const readLke = await payrollGET(req(`/api/payroll?companyId=${compLke}`, 'GET'))
    expect(readLke.status).toBe(403)
    const readLkeJson = (await readLke.json()) as Record<string, unknown>
    expect(readLkeJson).not.toHaveProperty('data')
    expect(readLkeJson).not.toHaveProperty('total')

    const readByLkeRun = await payrollGET(req(`/api/payroll?runId=${lkeRunId}`, 'GET'))
    expect(readByLkeRun.status).toBe(403)
    const readByLkeRunJson = (await readByLkeRun.json()) as Record<string, unknown>
    expect(readByLkeRunJson).not.toHaveProperty('data')
    expect(readByLkeRunJson).not.toHaveProperty('total')

    const genLke = await payrollPOST(req('/api/payroll', 'POST', { companyId: compLke, month: 5, year: 2026 }))
    expect(genLke.status).toBe(403)

    const exportLke = await exportGET(
      req(`/api/export/payroll?companyId=${compLke}`, 'GET'),
      { params: Promise.resolve({ type: 'payroll' }) }
    )
    expect(exportLke.status).toBe(403)

    const pdfLke = await pdfGET(
      req(`/api/payroll/${lkeLineId}/pdf`, 'GET'),
      { params: Promise.resolve({ id: lkeLineId }) }
    )
    expect(pdfLke.status).toBe(404)

    // 2. Zero-scope COMPANY_ADMIN sees empty list and gets 403 on explicit company
    currentAuthUser = { id: noScopeAdminUser, role: 'COMPANY_ADMIN', employeeId: null }
    const noScopeList = await payrollGET(req('/api/payroll', 'GET'))
    expect(noScopeList.status).toBe(200)
    expect(((await noScopeList.json()) as { total: number }).total).toBe(0)
    expect((await payrollGET(req(`/api/payroll?companyId=${compLqs}`, 'GET'))).status).toBe(403)

    // 3. Multi-company admin retains legitimate LKE access
    currentAuthUser = { id: multiAdminUser, role: 'COMPANY_ADMIN', employeeId: null }
    const multiRead = await payrollGET(req(`/api/payroll?companyId=${compLke}`, 'GET'))
    expect(multiRead.status).toBe(200)
    const multiJson = (await multiRead.json()) as { data: Array<{ employeeId: string }> }
    expect(multiJson.data.some((l) => l.employeeId === empLke)).toBe(true)
    expect(multiJson.data.some((l) => l.employeeId === empShared)).toBe(true)

    // 4. Super Admin retains global access
    currentAuthUser = { id: saUser, role: 'SUPER_ADMIN', employeeId: null }
    const saRead = await payrollGET(req(`/api/payroll?companyId=${compLke}`, 'GET'))
    expect(saRead.status).toBe(200)
    expect(((await saRead.json()) as { total: number }).total).toBe(2)
  })

  it('rejects concurrent duplicate POST /api/payroll with exactly one 200 and one 409 and zero duplicate DB records', async () => {
    currentAuthUser = { id: lqsAdminUser, role: 'COMPANY_ADMIN', employeeId: null }

    const [res1, res2] = await Promise.all([
      payrollPOST(req('/api/payroll', 'POST', { companyId: compLqs, month: 4, year: 2026 })),
      payrollPOST(req('/api/payroll', 'POST', { companyId: compLqs, month: 4, year: 2026 })),
    ])

    const statuses = [res1.status, res2.status].sort()
    expect(statuses).toEqual([200, 409])

    const okRes = res1.status === 200 ? res1 : res2
    const okJson = (await okRes.json()) as { data: { id: string; created: number } }
    lqsDupRunId = okJson.data.id
    expect(okJson.data.created).toBe(2)

    const dupRuns = await db.payrollRun.findMany({ where: { companyId: compLqs, month: 4, year: 2026 } })
    expect(dupRuns).toHaveLength(1)

    const dupLines = await db.payrollLine.findMany({ where: { runId: lqsDupRunId } })
    expect(dupLines).toHaveLength(2)

    const generateAudits = await db.auditLog.findMany({
      where: { action: 'PAYROLL_GENERATE', entityId: lqsDupRunId },
    })
    expect(generateAudits).toHaveLength(1)
  })

  it('rejects duplicate POST /api/payroll with 409 across DRAFT, LOCKED, PROCESSED, and PAID without leaking lines or creating duplicates', async () => {
    const assertDuplicateRejected = async (expectedStatus: string) => {
      const beforeRuns = await db.payrollRun.count({ where: { companyId: compLqs, month: 4, year: 2026 } })
      const beforeLines = await db.payrollLine.count({ where: { runId: lqsDupRunId } })
      const beforeNotifs = await db.notification.count({ where: { userId: { in: [empLqsUser, empSharedUser] } } })

      const dup = await payrollPOST(req('/api/payroll', 'POST', { companyId: compLqs, month: 4, year: 2026 }))
      expect(dup.status).toBe(409)
      const json = (await dup.json()) as Record<string, unknown>
      expect(json.code).toBe('PAYROLL_RUN_EXISTS')
      expect(json.status).toBe(expectedStatus)
      expect(json).not.toHaveProperty('data')
      expect(json).not.toHaveProperty('lines')

      expect(await db.payrollRun.count({ where: { companyId: compLqs, month: 4, year: 2026 } })).toBe(beforeRuns)
      expect(await db.payrollLine.count({ where: { runId: lqsDupRunId } })).toBe(beforeLines)
      expect(await db.notification.count({ where: { userId: { in: [empLqsUser, empSharedUser] } } })).toBe(beforeNotifs)
    }

    // DRAFT
    currentAuthUser = { id: lqsAdminUser, role: 'COMPANY_ADMIN', employeeId: null }
    await assertDuplicateRejected('DRAFT')

    // LOCKED
    expect((await payrollPATCH(req(`/api/payroll?runId=${lqsDupRunId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)
    await assertDuplicateRejected('LOCKED')

    // PROCESSED
    expect((await payrollPATCH(req(`/api/payroll?runId=${lqsDupRunId}`, 'PATCH', { status: 'PROCESSED' }))).status).toBe(200)
    await assertDuplicateRejected('PROCESSED')

    // PAID (by SUPER_ADMIN with step-up)
    currentAuthUser = { id: saUser, role: 'SUPER_ADMIN', employeeId: null }
    const paidRes = await payrollPATCH(
      req(`/api/payroll?runId=${lqsDupRunId}`, 'PATCH', {
        status: 'PAID',
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `SA081-${suffix}`,
        email: saEmail,
        password: saPass,
      })
    )
    expect(paidRes.status).toBe(200)
    await assertDuplicateRejected('PAID')

    // PAID run remains immutable on PATCH
    const mutatePaid = await payrollPATCH(
      req(`/api/payroll?runId=${lqsDupRunId}`, 'PATCH', { status: 'DRAFT' })
    )
    expect(mutatePaid.status).toBe(400)
  })
})
