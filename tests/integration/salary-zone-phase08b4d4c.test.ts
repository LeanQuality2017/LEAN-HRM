import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { PrismaClient, Prisma } from '@prisma/client'
import { NextRequest } from 'next/server'

const TEST_DB_URL = process.env.TEST_DATABASE_URL

const mockAuthState = {
  userId: '',
  role: 'EMPLOYEE',
  employeeId: null as string | null,
  administeredCompanyIds: null as string[] | null,
}

vi.mock('@/lib/db', async () => {
  const { PrismaClient: PC } = await import('@prisma/client')
  const client = new PC({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } })
  return { db: client }
})

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: async (allowedRoles?: readonly string[]) => {
      if (allowedRoles && !allowedRoles.includes(mockAuthState.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient role')
      }
      return {
        userId: mockAuthState.userId,
        email: 'synthetic@example.invalid',
        name: 'Synthetic Actor',
        role: mockAuthState.role,
        employeeId: mockAuthState.employeeId,
        companyIds: mockAuthState.administeredCompanyIds,
      }
    },
    getAdministeredCompanyIds: async () => mockAuthState.administeredCompanyIds,
  }
})

import { GET as salaryZoneGet } from '@/app/api/salary-zone/route'
import { GET as salaryZoneHistoryGet } from '@/app/api/salary-zone/history/route'
import { GET as salaryZonePayslipsGet } from '@/app/api/salary-zone/payslips/route'
import { GET as salaryZoneStructurePdfGet } from '@/app/api/salary-zone/structure/pdf/route'
import { GET as salaryZonePayslipPdfGet } from '@/app/api/salary-zone/payslips/[id]/pdf/route'
import { GET as legacySalaryStructuresGet } from '@/app/api/salary-structures/route'
import {
  deliverSalaryRevisions,
  SALARY_EFFECTIVE_NOTIFICATION_MESSAGE,
} from '@/lib/payroll/salary-zone-notifications'

function makeReq(url: string) {
  return new NextRequest(url, { method: 'GET' })
}

describe.skipIf(!TEST_DB_URL)('Phase 08B.4D.4C SalaryZone integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `sz_${Date.now()}`

  let compAId = ''
  let compBId = ''
  let argonUserId = ''
  let argonEmpId = ''
  let neonUserId = ''
  let neonEmpId = ''
  let hrUserId = ''
  let hrEmpId = ''
  let adminNoProfileUserId = ''
  let superAdminUserId = ''
  let paidLineIdA = ''
  let paidLinePrevFyIdA = ''
  let processedLineIdA = ''
  let draftLineIdA = ''
  let paidLineIdB = ''
  let otherPaidLineId = ''
  let effectiveRevId = ''
  let futureRevId = ''

  beforeAll(async () => {
    const [cA, cB] = await Promise.all([
      prisma.company.create({
        data: { code: `SZA_${suffix}`.slice(0, 20), name: 'Alpha Synthesis Ltd', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
      prisma.company.create({
        data: { code: `SZB_${suffix}`.slice(0, 20), name: 'Beta Catalyst Ltd', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      }),
    ])
    compAId = cA.id
    compBId = cB.id

    // Synthetic chemical-name actors
    const [argonU, neonU, hrU, adminU, saU] = await Promise.all([
      prisma.user.create({
        data: { email: `argon_${suffix}@example.invalid`, name: 'Argon Element', passwordHash: 'x', role: 'EMPLOYEE' },
      }),
      prisma.user.create({
        data: { email: `neon_${suffix}@example.invalid`, name: 'Neon Element', passwordHash: 'x', role: 'EMPLOYEE' },
      }),
      prisma.user.create({
        data: { email: `krypton_${suffix}@example.invalid`, name: 'Krypton HR', passwordHash: 'x', role: 'HR' },
      }),
      prisma.user.create({
        data: { email: `xenon_${suffix}@example.invalid`, name: 'Xenon Admin', passwordHash: 'x', role: 'COMPANY_ADMIN' },
      }),
      prisma.user.create({
        data: { email: `radon_${suffix}@example.invalid`, name: 'Radon Super', passwordHash: 'x', role: 'SUPER_ADMIN' },
      }),
    ])
    argonUserId = argonU.id
    neonUserId = neonU.id
    hrUserId = hrU.id
    adminNoProfileUserId = adminU.id
    superAdminUserId = saU.id

    const [argonE, neonE, hrE] = await Promise.all([
      prisma.employee.create({
        data: { userId: argonUserId, employeeCode: `AR-${suffix}`.slice(0, 20), designation: 'Analyst', status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
      }),
      prisma.employee.create({
        data: { userId: neonUserId, employeeCode: `NE-${suffix}`.slice(0, 20), designation: 'Chemist', status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
      }),
      prisma.employee.create({
        data: { userId: hrUserId, employeeCode: `KR-${suffix}`.slice(0, 20), designation: 'HR Associate', status: 'ACTIVE', joinedAt: new Date('2025-01-01T00:00:00.000Z') },
      }),
    ])
    argonEmpId = argonE.id
    neonEmpId = neonE.id
    hrEmpId = hrE.id

    // Multi-company assignment for Argon (Company A primary + Company B secondary)
    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: argonEmpId, companyId: compAId, designation: 'Senior Analyst', isPrimary: true },
        { employeeId: argonEmpId, companyId: compBId, designation: 'Visiting Specialist', isPrimary: false },
        { employeeId: neonEmpId, companyId: compAId, designation: 'Chemist', isPrimary: true },
        { employeeId: hrEmpId, companyId: compAId, designation: 'HR Associate', isPrimary: true },
      ],
    })

    // Argon Company A salary history:
    // 1. Initial setup: 2025-04-01 -> 30,000 gross
    await prisma.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: argonEmpId,
        effectiveFrom: new Date('2025-04-01T00:00:00.000Z'),
        effectiveTo: new Date('2025-12-31T23:59:59.999Z'),
        versionNumber: 1,
        approvedById: superAdminUserId,
        approvedAt: new Date('2025-03-25T00:00:00.000Z'),
        changeReason: 'CONFIDENTIAL_INITIAL_REASON',
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('20000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('50.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('10000.00') },
          ],
        },
      },
    })

    // 2. Increase (+10%): 2026-01-01 -> 33,000 gross
    const rev2 = await prisma.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: argonEmpId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: new Date('2026-05-31T23:59:59.999Z'),
        versionNumber: 2,
        approvedById: superAdminUserId,
        approvedAt: new Date('2025-12-20T00:00:00.000Z'),
        changeReason: 'INTERNAL_MERIT_NOTE',
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('22000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('50.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('11000.00') },
            { name: 'CANTEEN', code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('1000.00') },
          ],
        },
      },
    })
    effectiveRevId = rev2.id

    // 3. Reduction (-10% approx: 33000 -> 29700): 2026-06-01 -> active
    await prisma.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: argonEmpId,
        effectiveFrom: new Date('2026-06-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 3,
        approvedById: superAdminUserId,
        approvedAt: new Date('2026-05-20T00:00:00.000Z'),
        changeReason: 'INTERNAL_RESTRUCTURING_NOTE',
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('19800.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('50.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('9900.00') },
          ],
        },
      },
    })

    // 4. Future scheduled revision (MUST BE HIDDEN!)
    const fut = await prisma.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: argonEmpId,
        effectiveFrom: new Date('2027-04-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 4,
        approvedById: superAdminUserId,
        approvedAt: new Date('2026-12-01T00:00:00.000Z'),
        changeReason: 'FUTURE_SECRET_REASON',
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('99000.00') },
          ],
        },
      },
    })
    futureRevId = fut.id

    // Draft / Pending / Rejected proposals (MUST NEVER APPEAR!)
    await prisma.salaryStructureProposal.createMany({
      data: [
        { companyId: compAId, employeeId: argonEmpId, status: 'DRAFT', isDraftComplete: false, changeReason: 'SECRET_DRAFT_REASON', createdById: superAdminUserId },
        { companyId: compAId, employeeId: argonEmpId, status: 'PENDING_APPROVAL', isDraftComplete: true, effectiveFrom: new Date('2027-01-01T00:00:00.000Z'), changeReason: 'SECRET_PENDING_REASON', createdById: superAdminUserId },
        { companyId: compAId, employeeId: argonEmpId, status: 'REJECTED', isDraftComplete: true, effectiveFrom: new Date('2026-02-01T00:00:00.000Z'), reviewComment: 'SECRET_REJECTION_REASON', createdById: superAdminUserId },
      ],
    })

    // HR own salary in Company A
    await prisma.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: hrEmpId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('25000.00') },
          ],
        },
      },
    })

    // Company B: NO salary structure for Argon -> verifies multi-company isolation & empty state

    // Payroll runs & lines for FY filtering & PAID-only enforcement
    const [paidRunA, paidPrevFyRunA, processedRunA, draftRunA, paidRunB] = await Promise.all([
      prisma.payrollRun.create({ data: { companyId: compAId, month: 4, year: 2026, status: 'PAID', paidAt: new Date('2026-04-30T10:00:00.000Z') } }),
      prisma.payrollRun.create({ data: { companyId: compAId, month: 3, year: 2026, status: 'PAID', paidAt: new Date('2026-03-31T10:00:00.000Z') } }),
      prisma.payrollRun.create({ data: { companyId: compAId, month: 5, year: 2026, status: 'PROCESSED' } }),
      prisma.payrollRun.create({ data: { companyId: compAId, month: 6, year: 2026, status: 'DRAFT' } }),
      prisma.payrollRun.create({ data: { companyId: compBId, month: 4, year: 2026, status: 'PAID', paidAt: new Date('2026-04-30T10:00:00.000Z') } }),
    ])

    const [pA, pPrev, procA, dA, pB, oP] = await Promise.all([
      prisma.payrollLine.create({ data: { runId: paidRunA.id, employeeId: argonEmpId, gross: new Prisma.Decimal('33000.00'), deductions: new Prisma.Decimal('1000.00'), statutory: new Prisma.Decimal('0.00'), net: new Prisma.Decimal('32000.00'), daysPaid: new Prisma.Decimal('30'), lopDays: new Prisma.Decimal('0') } }),
      prisma.payrollLine.create({ data: { runId: paidPrevFyRunA.id, employeeId: argonEmpId, gross: new Prisma.Decimal('33000.00'), deductions: new Prisma.Decimal('1000.00'), statutory: new Prisma.Decimal('0.00'), net: new Prisma.Decimal('32000.00'), daysPaid: new Prisma.Decimal('31'), lopDays: new Prisma.Decimal('0') } }),
      prisma.payrollLine.create({ data: { runId: processedRunA.id, employeeId: argonEmpId, gross: new Prisma.Decimal('33000.00'), deductions: new Prisma.Decimal('0.00'), statutory: new Prisma.Decimal('0.00'), net: new Prisma.Decimal('33000.00') } }),
      prisma.payrollLine.create({ data: { runId: draftRunA.id, employeeId: argonEmpId, gross: new Prisma.Decimal('29700.00'), deductions: new Prisma.Decimal('0.00'), statutory: new Prisma.Decimal('0.00'), net: new Prisma.Decimal('29700.00') } }),
      prisma.payrollLine.create({ data: { runId: paidRunB.id, employeeId: argonEmpId, gross: new Prisma.Decimal('15000.00'), deductions: new Prisma.Decimal('0.00'), statutory: new Prisma.Decimal('0.00'), net: new Prisma.Decimal('15000.00') } }),
      prisma.payrollLine.create({ data: { runId: paidRunA.id, employeeId: neonEmpId, gross: new Prisma.Decimal('40000.00'), deductions: new Prisma.Decimal('0.00'), statutory: new Prisma.Decimal('0.00'), net: new Prisma.Decimal('40000.00') } }),
    ])
    paidLineIdA = pA.id
    paidLinePrevFyIdA = pPrev.id
    processedLineIdA = procA.id
    draftLineIdA = dA.id
    paidLineIdB = pB.id
    otherPaidLineId = oP.id
  })

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: [argonUserId, neonUserId, hrUserId] } } })
    await prisma.salaryStructureProposal.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await prisma.salaryStructure.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await prisma.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await prisma.employee.deleteMany({ where: { id: { in: [argonEmpId, neonEmpId, hrEmpId] } } })
    await prisma.user.deleteMany({ where: { id: { in: [argonUserId, neonUserId, hrUserId, adminNoProfileUserId, superAdminUserId] } } })
    await prisma.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await prisma.$disconnect()
  })

  it('employee views own approved effective structure with NO internal audit metadata or future salary', async () => {
    mockAuthState.userId = argonUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = argonEmpId
    mockAuthState.administeredCompanyIds = []

    const res = await salaryZoneGet(makeReq(`http://localhost/api/salary-zone?companyId=${compAId}`))
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toContain('no-store')
    expect(res.headers.get('Cache-Control')).toContain('private')

    const bodyText = await res.text()
    expect(bodyText).not.toContain('INTERNAL_RESTRUCTURING_NOTE')
    expect(bodyText).not.toContain('FUTURE_SECRET_REASON')
    expect(bodyText).not.toContain('SECRET_DRAFT_REASON')
    expect(bodyText).not.toContain('SECRET_PENDING_REASON')
    expect(bodyText).not.toContain('SECRET_REJECTION_REASON')
    expect(bodyText).not.toContain('sourceProposalId')
    expect(bodyText).not.toContain('approvedById')
    expect(bodyText).not.toContain('99000.00')

    const json = JSON.parse(bodyText)
    expect(json.data.structure.effectiveFrom).toBe('2026-06-01')
    expect(json.data.structure.summary.monthlyGross).toBe('29700.00')
    expect(json.data.structure.summary.annualizedGross).toBe('356400.00')
  })

  it('legacy /api/salary-structures EMPLOYEE response also strips internal metadata', async () => {
    mockAuthState.userId = argonUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = argonEmpId

    const res = await legacySalaryStructuresGet(makeReq(`http://localhost/api/salary-structures`))
    expect(res.status).toBe(200)
    const raw = await res.text()
    expect(raw).not.toContain('approvedById')
    expect(raw).not.toContain('sourceProposalId')
    expect(raw).not.toContain('changeReason')
    expect(raw).not.toContain('INTERNAL_RESTRUCTURING_NOTE')
  })

  it('blocks client-supplied employeeId for EMPLOYEE, HR, COMPANY_ADMIN, and SUPER_ADMIN', async () => {
    for (const actor of [
      { userId: argonUserId, role: 'EMPLOYEE', employeeId: argonEmpId, adminIds: [] as string[] },
      { userId: hrUserId, role: 'HR', employeeId: hrEmpId, adminIds: [] as string[] },
      { userId: adminNoProfileUserId, role: 'COMPANY_ADMIN', employeeId: null, adminIds: [compAId] },
      { userId: superAdminUserId, role: 'SUPER_ADMIN', employeeId: null, adminIds: null },
    ]) {
      mockAuthState.userId = actor.userId
      mockAuthState.role = actor.role
      mockAuthState.employeeId = actor.employeeId
      mockAuthState.administeredCompanyIds = actor.adminIds

      const res = await salaryZoneGet(makeReq(`http://localhost/api/salary-zone?employeeId=${neonEmpId}`))
      expect(res.status).toBe(403)
    }
  })

  it('HR can view own salary only', async () => {
    mockAuthState.userId = hrUserId
    mockAuthState.role = 'HR'
    mockAuthState.employeeId = hrEmpId

    const res = await salaryZoneGet(makeReq(`http://localhost/api/salary-zone`))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.structure.employee.name).toBe('Krypton HR')
    expect(json.data.structure.summary.monthlyGross).toBe('25000.00')
  })

  it('returns unavailable state for admin without employee profile', async () => {
    mockAuthState.userId = adminNoProfileUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compAId]

    const res = await salaryZoneGet(makeReq(`http://localhost/api/salary-zone`))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.hasEmployeeProfile).toBe(false)
    expect(json.data.structure).toBeNull()
  })

  it('isolates shared employee salary structure and payslips by company', async () => {
    mockAuthState.userId = argonUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = argonEmpId

    const resB = await salaryZoneGet(makeReq(`http://localhost/api/salary-zone?companyId=${compBId}`))
    expect(resB.status).toBe(200)
    const jsonB = await resB.json()
    expect(jsonB.data.structure).toBeNull()

    const slipsB = await salaryZonePayslipsGet(makeReq(`http://localhost/api/salary-zone/payslips?companyId=${compBId}&fy=2026`))
    expect(slipsB.status).toBe(200)
    const slipsBJson = await slipsB.json()
    expect(slipsBJson.data.payslips.map((p: { id: string }) => p.id)).toEqual([paidLineIdB])
  })

  it('filters PAID payslips only by April–March FY boundaries', async () => {
    mockAuthState.userId = argonUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = argonEmpId

    // FY 2026–27 (Apr 2026 – Mar 2027) -> ONLY Apr 2026 PAID (excludes May PROCESSED, Jun DRAFT, Mar 2026)
    const fy26 = await salaryZonePayslipsGet(makeReq(`http://localhost/api/salary-zone/payslips?companyId=${compAId}&fy=2026`))
    expect(fy26.status).toBe(200)
    const j26 = await fy26.json()
    expect(j26.data.payslips.map((p: { id: string }) => p.id)).toEqual([paidLineIdA])
    expect(j26.data.payslips.some((p: { id: string }) => p.id === processedLineIdA || p.id === draftLineIdA)).toBe(false)

    // FY 2025–26 (Apr 2025 – Mar 2026) -> ONLY Mar 2026 PAID
    const fy25 = await salaryZonePayslipsGet(makeReq(`http://localhost/api/salary-zone/payslips?companyId=${compAId}&fy=2025`))
    expect(fy25.status).toBe(200)
    const j25 = await fy25.json()
    expect(j25.data.payslips.map((p: { id: string }) => p.id)).toEqual([paidLinePrevFyIdA])
  })

  it('computes revision history accurately: initial setup (no 100%), +10% increase, reduction, hides future', async () => {
    mockAuthState.userId = argonUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = argonEmpId

    const res = await salaryZoneHistoryGet(makeReq(`http://localhost/api/salary-zone/history?companyId=${compAId}`))
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain('99000.00')
    expect(text).not.toContain('INTERNAL_MERIT_NOTE')

    const json = JSON.parse(text)
    const revs = json.data.revisions
    expect(revs).toHaveLength(3)

    // Latest first: 2026-06-01 reduction (33000 -> 29700 = -3300, -10.00%)
    expect(revs[0].effectiveFrom).toBe('2026-06-01')
    expect(revs[0].isReduction).toBe(true)
    expect(revs[0].monthlyDifference).toBe('-3300.00')
    expect(revs[0].incrementPercentage).toBe('-10.00')

    // Second: 2026-01-01 increase (30000 -> 33000 = +3000, +10.00%)
    expect(revs[1].effectiveFrom).toBe('2026-01-01')
    expect(revs[1].isInitialSetup).toBe(false)
    expect(revs[1].monthlyDifference).toBe('3000.00')
    expect(revs[1].incrementPercentage).toBe('10.00')

    // Oldest: 2025-04-01 initial setup (NO 100% increment!)
    expect(revs[2].effectiveFrom).toBe('2025-04-01')
    expect(revs[2].isInitialSetup).toBe(true)
    expect(revs[2].incrementPercentage).toBeNull()
    expect(revs[2].previousMonthlyGross).toBeNull()
  })

  it('streams valid readable PDF for own structure and blocks non-owner/unpaid payslip PDFs', async () => {
    mockAuthState.userId = argonUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = argonEmpId

    const structPdfRes = await salaryZoneStructurePdfGet(
      makeReq(`http://localhost/api/salary-zone/structure/pdf?companyId=${compAId}`)
    )
    expect(structPdfRes.status).toBe(200)
    expect(structPdfRes.headers.get('Content-Type')).toBe('application/pdf')
    expect(structPdfRes.headers.get('Cache-Control')).toContain('no-store')
    const pdfBuf = Buffer.from(await structPdfRes.arrayBuffer())
    expect(pdfBuf.subarray(0, 8).toString('utf-8')).toBe('%PDF-1.4')
    expect(pdfBuf.toString('utf-8')).toContain('Argon Element')
    expect(pdfBuf.toString('utf-8')).toContain('INR 29700.00')

    // Own PAID payslip PDF -> 200
    const ownPaidRes = await salaryZonePayslipPdfGet(
      makeReq(`http://localhost/api/salary-zone/payslips/${paidLineIdA}/pdf`),
      { params: Promise.resolve({ id: paidLineIdA }) }
    )
    expect(ownPaidRes.status).toBe(200)

    // Own PROCESSED (unpaid) payslip PDF -> 404
    const unpaidRes = await salaryZonePayslipPdfGet(
      makeReq(`http://localhost/api/salary-zone/payslips/${processedLineIdA}/pdf`),
      { params: Promise.resolve({ id: processedLineIdA }) }
    )
    expect(unpaidRes.status).toBe(404)

    // Other employee's PAID payslip PDF -> 404 (even for SUPER_ADMIN via SalaryZone)
    mockAuthState.userId = superAdminUserId
    mockAuthState.role = 'SUPER_ADMIN'
    const otherRes = await salaryZonePayslipPdfGet(
      makeReq(`http://localhost/api/salary-zone/payslips/${otherPaidLineId}/pdf`),
      { params: Promise.resolve({ id: otherPaidLineId }) }
    )
    expect(otherRes.status).toBe(404)
  })

  it('drains multiple batches and skips receipts on retry', async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `batch-${suffix}-${i}`)
    const where = { id: { in: ids } }
    const effectiveFrom = new Date('2026-02-01')
    const run = () => deliverSalaryRevisions('2026-02-01', new Date('2026-02-10'), compBId)
    try {
      await prisma.user.createMany({ data: ids.map(id => ({
        id, email: id + '@example.invalid', passwordHash: 'disabled', name: 'Neon',
      })) })
      await prisma.employee.createMany({ data: ids.map(id => ({
        id, userId: id, employeeCode: id, joinedAt: new Date('2025-01-01'),
      })) })
      await prisma.employeeCompanyAssignment.createMany({ data: ids.map(employeeId => ({
        employeeId, companyId: compBId,
      })) })
      await prisma.salaryStructure.createMany({ data: ids.map(id => ({
        id, employeeId: id, companyId: compBId, sourceProposalId: id, effectiveFrom,
        versionNumber: 2, approvedAt: new Date('2026-01-12'), approvedById: superAdminUserId,
      })) })
      await prisma.salaryStructureProposal.createMany({ data: ids.map(id => ({
        id, employeeId: id, companyId: compBId, approvedStructureId: id, effectiveFrom, status: 'APPROVED',
      })) })
      const start = performance.now()
      expect(await run()).toEqual({ delivered: 101, batches: 2, morePossible: false })
      process.stdout.write(`Synthetic 101 revisions: ${(performance.now() - start).toFixed(1)} ms\n`)
      expect((await run()).delivered).toBe(0)
      expect(await prisma.notification.count({ where: { userId: { in: ids } } })).toBe(101)
    } finally {
      await prisma.salaryStructureProposal.deleteMany({ where })
      await prisma.salaryStructure.deleteMany({ where })
      await prisma.employee.deleteMany({ where })
      await prisma.user.deleteMany({ where })
    }
  })

  it('restricts delivery to the employed recipient across roles and recovers after late approval', async () => {
    const day = new Date('2026-03-01')
    const run = () => deliverSalaryRevisions('2026-03-01', new Date('2026-03-08'), compAId)
    for (const [i, role] of ['HR', 'COMPANY_ADMIN', 'SUPER_ADMIN'].entries()) {
      await prisma.user.update({ where: { id: hrUserId }, data: { role } })
      const proposal = await prisma.salaryStructureProposal.create({ data: {
        companyId: compAId, employeeId: hrEmpId, effectiveFrom: day, status: 'DRAFT',
      } })
      const revision = await prisma.salaryStructure.create({ data: {
        companyId: compAId, employeeId: hrEmpId, effectiveFrom: day, versionNumber: i + 2,
        sourceProposalId: proposal.id, approvedAt: new Date('2026-03-05'), approvedById: superAdminUserId,
      } })
      const where = { id: proposal.id }
      await prisma.salaryStructureProposal.update({ where, data: { approvedStructureId: revision.id } })
      for (const status of ['DRAFT', 'REJECTED', 'CANCELLED', 'PENDING_APPROVAL']) {
        await prisma.salaryStructureProposal.update({ where, data: { status } })
        expect((await run()).delivered).toBe(0)
      }
      await prisma.salaryStructureProposal.update({ where, data: { status: 'APPROVED', companyId: compBId } })
      expect((await run()).delivered).toBe(0)
      await prisma.salaryStructureProposal.update({ where, data: { companyId: compAId } })
      await prisma.user.update({ where: { id: hrUserId }, data: { isActive: false } })
      expect((await run()).delivered).toBe(0)
      await prisma.user.update({ where: { id: hrUserId }, data: { isActive: true } })
      // SA-03: SUPER_ADMIN owners are excluded from personal salary-revision notifications
      if (role === 'SUPER_ADMIN') {
        expect(await run()).toEqual({ delivered: 0, batches: 1, morePossible: false })
        expect(await prisma.notification.count({ where: { userId: hrUserId } })).toBe(i)
        await prisma.salaryStructureProposal.update({ where, data: { status: 'CANCELLED' } })
      } else {
        expect(await run()).toEqual({ delivered: 1, batches: 1, morePossible: false })
        expect(await prisma.notification.count({ where: { userId: hrUserId } })).toBe(i + 1)
      }
      expect(await prisma.notification.count({ where: { userId: neonUserId } })).toBe(0)
    }
    await prisma.user.update({ where: { id: hrUserId }, data: { role: 'HR' } })
  })

  it('enforces notification effective-date gating and prevents duplicates with no amount leakage', async () => {
    for (const id of [effectiveRevId, futureRevId]) {
      const revision = await prisma.salaryStructure.findUniqueOrThrow({ where: { id } })
      const p = await prisma.salaryStructureProposal.create({ data: {
        companyId: compAId, employeeId: argonEmpId, effectiveFrom: revision.effectiveFrom,
        status: 'APPROVED', approvedStructureId: id,
      } })
      await prisma.salaryStructure.update({ where: { id }, data: { sourceProposalId: p.id } })
    }
    const run = (date: string, from = '2026-01-01') =>
      deliverSalaryRevisions(from, new Date(date), compAId)
    expect((await run('2025-12-31T18:29:59Z')).delivered).toBe(0)
    expect((await run('2026-01-02', '2026-01-02')).delivered).toBe(0)
    expect((await run('2026-07-01')).delivered).toBe(0)
    const results = await Promise.all([run('2025-12-31T18:30:00Z'), run('2026-01-03')])
    expect(results.map(r => r.delivered).sort()).toEqual([0, 1])
    expect((await run('2026-01-04')).delivered).toBe(0)
    const notifs = await prisma.notification.findMany({ where: { userId: argonUserId } })
    expect(notifs).toHaveLength(1)
    expect(notifs[0].link).toBe('/salary-zone')
    await prisma.notification.delete({ where: { id: notifs[0].id } })
    expect((await run('2026-01-05')).delivered).toBe(0)
    expect(notifs[0].message).toBe(SALARY_EFFECTIVE_NOTIFICATION_MESSAGE)
    expect(notifs[0].message).not.toMatch(/\d|%/)
  })
})
