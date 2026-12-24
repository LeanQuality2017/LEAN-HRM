import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { PrismaClient, Prisma } from '@prisma/client'
import { NextRequest } from 'next/server'

const TEST_DB_URL = process.env.TEST_DATABASE_URL

const mockAuthState = {
  userId: '',
  role: 'SUPER_ADMIN',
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

import { GET as listRoute, POST as createRoute } from '@/app/api/salary-structures/route'
import { GET as getOneRoute, PATCH as patchRoute } from '@/app/api/salary-structures/[id]/route'
import { POST as submitRoute } from '@/app/api/salary-structures/[id]/submit/route'
import { POST as approveRoute } from '@/app/api/salary-structures/[id]/approve/route'
import { POST as rejectRoute } from '@/app/api/salary-structures/[id]/reject/route'
import { GET as compareRoute } from '@/app/api/salary-structures/[id]/compare/route'
import { POST as previewRoute } from '@/app/api/salary-structures/preview/route'
import { GET as listTemplatesRoute, POST as createTemplateRoute } from '@/app/api/salary-structures/templates/route'
import { resolveStructure } from '@/lib/payroll/salary'
import { computePayslip } from '@/lib/payroll/engine'

function makeReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

describe.skipIf(!TEST_DB_URL)('Phase 08B.4D.1 salary structure workflow & isolation (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `p08b4d1_${Date.now()}`

  let compAId = ''
  let compBId = ''
  let superAdminUserId = ''
  let superAdmin2UserId = ''
  let superAdminEmpId = ''
  let companyAdminUserId = ''
  let hrUserId = ''
  let empHeliumUserId = ''
  let empHeliumId = ''
  let empNeonUserId = ''
  let empNeonId = ''

  const futureMonth1 = (() => {
    const d = new Date()
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    return next.toISOString().slice(0, 10)
  })()

  const futureMonth2 = (() => {
    const d = new Date()
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 1))
    return next.toISOString().slice(0, 10)
  })()

  beforeAll(async () => {
    const [cA, cB] = await Promise.all([
      prisma.company.create({
        data: { code: `SA_${suffix}`.slice(0, 20), name: 'Synthetic Alpha Chemical Co', type: 'NORMAL' },
      }),
      prisma.company.create({
        data: { code: `SB_${suffix}`.slice(0, 20), name: 'Synthetic Beta Chemical Co', type: 'NORMAL' },
      }),
    ])
    compAId = cA.id
    compBId = cB.id

    const [saUser, sa2User, caUser, hrUser, heliumUser, neonUser] = await Promise.all([
      prisma.user.create({
        data: { email: `sa_${suffix}@example.invalid`, name: 'Super Admin Cobalt', passwordHash: 'x', role: 'SUPER_ADMIN' },
      }),
      prisma.user.create({
        data: { email: `sa2_${suffix}@example.invalid`, name: 'Super Admin Nickel', passwordHash: 'x', role: 'SUPER_ADMIN' },
      }),
      prisma.user.create({
        data: { email: `ca_${suffix}@example.invalid`, name: 'Company Admin Boron', passwordHash: 'x', role: 'COMPANY_ADMIN' },
      }),
      prisma.user.create({
        data: { email: `hr_${suffix}@example.invalid`, name: 'HR Zinc', passwordHash: 'x', role: 'HR' },
      }),
      prisma.user.create({
        data: { email: `he_${suffix}@example.invalid`, name: 'Employee Helium', passwordHash: 'x', role: 'EMPLOYEE' },
      }),
      prisma.user.create({
        data: { email: `ne_${suffix}@example.invalid`, name: 'Employee Neon', passwordHash: 'x', role: 'EMPLOYEE' },
      }),
    ])

    superAdminUserId = saUser.id
    superAdmin2UserId = sa2User.id
    companyAdminUserId = caUser.id
    hrUserId = hrUser.id
    empHeliumUserId = heliumUser.id
    empNeonUserId = neonUser.id

    const [saEmp, heEmp, neEmp] = await Promise.all([
      prisma.employee.create({
        data: { userId: saUser.id, employeeCode: `CO_${suffix}`.slice(0, 20), designation: 'Director' },
      }),
      prisma.employee.create({
        data: { userId: heliumUser.id, employeeCode: `HE_${suffix}`.slice(0, 20), designation: 'Analyst', joinedAt: new Date('2026-01-15T00:00:00.000Z') },
      }),
      prisma.employee.create({
        data: { userId: neonUser.id, employeeCode: `NE_${suffix}`.slice(0, 20), designation: 'Engineer', joinedAt: new Date('2026-02-01T00:00:00.000Z') },
      }),
    ])

    superAdminEmpId = saEmp.id
    empHeliumId = heEmp.id
    empNeonId = neEmp.id

    // Helium is a SHARED employee assigned to BOTH Company A and Company B
    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: saEmp.id, companyId: compAId, isPrimary: true },
        { employeeId: heEmp.id, companyId: compAId, isPrimary: true },
        { employeeId: heEmp.id, companyId: compBId, isPrimary: false },
        { employeeId: neEmp.id, companyId: compBId, isPrimary: true },
      ],
    })

    await prisma.userCompanyScope.create({
      data: { userId: caUser.id, companyId: compAId },
    })

    await prisma.statutoryProfile.create({
      data: {
        employeeId: heEmp.id,
        pfApplicable: true,
        pfCeiling: true,
        esiApplicable: false,
        ptState: 'TN',
        tdsRegime: 'NEW',
      },
    })
  })

  afterAll(async () => {
    const compIds = [compAId, compBId].filter(Boolean)
    const userIds = [superAdminUserId, superAdmin2UserId, companyAdminUserId, hrUserId, empHeliumUserId, empNeonUserId].filter(Boolean)
    await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.salaryStructureProposal.deleteMany({ where: { companyId: { in: compIds } } })
    await prisma.salaryStructure.deleteMany({ where: { companyId: { in: compIds } } })
    await prisma.salaryTemplate.deleteMany({ where: { companyId: { in: compIds } } })
    await prisma.employee.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.company.deleteMany({ where: { id: { in: compIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  })

  it('denies HR access and blocks cross-company COMPANY_ADMIN access', async () => {
    mockAuthState.userId = hrUserId
    mockAuthState.role = 'HR'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compAId]

    const hrListRes = await listRoute(makeReq(`http://localhost/api/salary-structures?companyId=${compAId}`, 'GET'))
    expect(hrListRes.status).toBe(403)

    mockAuthState.userId = companyAdminUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.administeredCompanyIds = [compAId]

    const crossCoRes = await listRoute(makeReq(`http://localhost/api/salary-structures?companyId=${compBId}`, 'GET'))
    expect(crossCoRes.status).toBe(403)

    const crossCreateRes = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compBId,
        employeeId: empNeonId,
        effectiveFrom: '2026-02-01',
        isInitialSetup: true,
        components: [{ code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' }],
      })
    )
    expect(crossCreateRes.status).toBe(403)
  })

  it('runs full draft -> reject -> revise -> submit -> approve -> revision workflow with strict isolation & concurrency protection', async () => {
    // 1. COMPANY_ADMIN previews calculation
    mockAuthState.userId = companyAdminUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compAId]

    const previewRes = await previewRoute(
      makeReq('http://localhost/api/salary-structures/preview', 'POST', {
        companyId: compAId,
        employeeId: empHeliumId,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '5000' },
          { code: 'CONVEYANCE', displayName: 'Conveyance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '4000' },
          { code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', fixedAmount: '500' },
        ],
      })
    )
    expect(previewRes.status).toBe(200)
    expect(previewRes.headers.get('Cache-Control')).toContain('no-store')
    const previewJson = await previewRes.json()
    expect(previewJson.data.summary.monthlyGross).toBe('30000.00')
    expect(previewJson.data.summary.annualizedGross).toBe('360000.00')
    expect(previewJson.data.summary.preStatutoryBalance).toBe('29500.00')
    expect(previewJson.data.comparison.isInitialSetup).toBe(true)
    expect(previewJson.data.comparison.incrementPercentage).toBeNull()

    // 2. COMPANY_ADMIN creates initial setup draft (NO change reason — optional!)
    const createRes = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empHeliumId,
        effectiveFrom: '2026-01-15',
        isInitialSetup: true,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '5000' },
          { code: 'CONVEYANCE', displayName: 'Conveyance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '4000' },
          { code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', fixedAmount: '500' },
        ],
      })
    )
    expect(createRes.status).toBe(201)
    const createdJson = await createRes.json()
    const proposalId = createdJson.data.id as string
    expect(createdJson.data.status).toBe('DRAFT')
    expect(createdJson.data.changeReason).toBeNull()

    // Unapproved draft MUST NOT appear in operational SalaryStructure table
    const opCountBefore = await prisma.salaryStructure.count({ where: { companyId: compAId, employeeId: empHeliumId } })
    expect(opCountBefore).toBe(0)

    // EMPLOYEE MUST NOT see draft
    mockAuthState.userId = empHeliumUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = empHeliumId
    const empDraftView = await listRoute(makeReq('http://localhost/api/salary-structures', 'GET'))
    expect(empDraftView.status).toBe(200)
    expect((await empDraftView.json()).data).toHaveLength(0)

    // 3. COMPANY_ADMIN submits draft
    mockAuthState.userId = companyAdminUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compAId]

    const submitRes = await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${proposalId}/submit`, 'POST', { expectedVersion: 1 }),
      { params: Promise.resolve({ id: proposalId }) }
    )
    expect(submitRes.status).toBe(200)
    const submitJson = await submitRes.json()
    expect(submitJson.data.status).toBe('PENDING_APPROVAL')
    expect(submitJson.data.version).toBe(2)

    // Duplicate submission MUST fail with 409
    const dupSubmitRes = await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${proposalId}/submit`, 'POST', { expectedVersion: 2 }),
      { params: Promise.resolve({ id: proposalId }) }
    )
    expect(dupSubmitRes.status).toBe(409)

    // Editing PENDING_APPROVAL MUST fail with 409
    const editPendingRes = await patchRoute(
      makeReq(`http://localhost/api/salary-structures/${proposalId}`, 'PATCH', {
        expectedVersion: 2,
        components: [{ code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '16000' }],
      }),
      { params: Promise.resolve({ id: proposalId }) }
    )
    expect(editPendingRes.status).toBe(409)

    // COMPANY_ADMIN CANNOT approve (403)
    const caApproveRes = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${proposalId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: null,
      }),
      { params: Promise.resolve({ id: proposalId }) }
    )
    expect(caApproveRes.status).toBe(403)

    // 4. SUPER_ADMIN rejects proposal
    mockAuthState.userId = superAdminUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.administeredCompanyIds = null

    const rejectRes = await rejectRoute(
      makeReq(`http://localhost/api/salary-structures/${proposalId}/reject`, 'POST', {
        expectedVersion: 2,
        reviewComment: 'Please verify special allowance figure',
      }),
      { params: Promise.resolve({ id: proposalId }) }
    )
    expect(rejectRes.status).toBe(200)
    expect((await rejectRes.json()).data.status).toBe('REJECTED')

    // 5. COMPANY_ADMIN revises rejected proposal and resubmits
    mockAuthState.userId = companyAdminUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.administeredCompanyIds = [compAId]

    const reviseRes = await patchRoute(
      makeReq(`http://localhost/api/salary-structures/${proposalId}`, 'PATCH', {
        expectedVersion: 3,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '5000' },
          { code: 'CONVEYANCE', displayName: 'Conveyance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '4000' },
          { code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', fixedAmount: '500' },
        ],
      }),
      { params: Promise.resolve({ id: proposalId }) }
    )
    expect(reviseRes.status).toBe(200)
    expect((await reviseRes.json()).data.version).toBe(4)

    const resubmitRes = await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${proposalId}/submit`, 'POST', { expectedVersion: 4 }),
      { params: Promise.resolve({ id: proposalId }) }
    )
    expect(resubmitRes.status).toBe(200)
    expect((await resubmitRes.json()).data.version).toBe(5)

    // 6. Concurrent approval attempts by SUPER_ADMIN -> exactly ONE succeeds, one gets 409!
    mockAuthState.userId = superAdminUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.administeredCompanyIds = null

    const [appr1, appr2] = await Promise.all([
      approveRoute(
        makeReq(`http://localhost/api/salary-structures/${proposalId}/approve`, 'POST', {
          expectedVersion: 5,
          expectedPreviousStructureId: null,
        }),
        { params: Promise.resolve({ id: proposalId }) }
      ),
      approveRoute(
        makeReq(`http://localhost/api/salary-structures/${proposalId}/approve`, 'POST', {
          expectedVersion: 5,
          expectedPreviousStructureId: null,
        }),
        { params: Promise.resolve({ id: proposalId }) }
      ),
    ])
    const statuses = [appr1.status, appr2.status].sort()
    expect(statuses).toEqual([200, 409])

    // 7. EMPLOYEE can now see ONLY their approved, effective structure in Company A
    mockAuthState.userId = empHeliumUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = empHeliumId
    const empApprovedView = await listRoute(makeReq('http://localhost/api/salary-structures', 'GET'))
    expect(empApprovedView.status).toBe(200)
    const empApprovedJson = await empApprovedView.json()
    expect(empApprovedJson.data).toHaveLength(1)
    expect(empApprovedJson.data[0].summary.monthlyGross).toBe('30000.00')
    expect(empApprovedJson.data[0].lifecycleState).toBe('ACTIVE')

    // 8. Verify Company B payroll CANNOT use Company A's approved structure for shared employee Helium
    const heliumWithStructures = await prisma.employee.findUniqueOrThrow({
      where: { id: empHeliumId },
      include: {
        salaryStructures: { include: { components: true } },
        salaryRevisions: true,
        statutoryProfile: true,
      },
    })
    const now = new Date()
    const compAResolved = resolveStructure(heliumWithStructures, now.getUTCMonth() + 1, now.getUTCFullYear(), { companyId: compAId })
    const compBResolved = resolveStructure(heliumWithStructures, now.getUTCMonth() + 1, now.getUTCFullYear(), { companyId: compBId })
    expect(compAResolved.gross.toFixed(2)).toBe('30000.00')
    expect(compBResolved.gross.toFixed(2)).toBe('0.00')

    // Verify existing BASIC + FIXED_30 engine compatibility with approved structure
    const payslipDraft = computePayslip({
      runId: 'run_test_p08b4d1',
      companyId: compAId,
      month: now.getUTCMonth() + 1,
      year: now.getUTCFullYear(),
      employee: heliumWithStructures,
      payRule: {
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: new Prisma.Decimal('0.00'),
      },
      summary: {
        presentDays: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
        otHours: new Prisma.Decimal('0.00'),
      },
    })
    expect(payslipDraft.gross.toFixed(2)).toBe('30000.00')

    // 9. Create future-effective revision and verify compare + current payroll unaffected
    mockAuthState.userId = companyAdminUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compAId]

    const revCreateRes = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empHeliumId,
        effectiveFrom: futureMonth1,
        isInitialSetup: false,
        changeReason: 'Annual merit revision',
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '18000' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '6000' },
          { code: 'CONVEYANCE', displayName: 'Conveyance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '4800' },
          { code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', fixedAmount: '500' },
        ],
      })
    )
    expect(revCreateRes.status).toBe(201)
    const revId = (await revCreateRes.json()).data.id as string

    // Compare endpoint
    const compareRes = await compareRoute(
      makeReq(`http://localhost/api/salary-structures/${revId}/compare`, 'GET'),
      { params: Promise.resolve({ id: revId }) }
    )
    expect(compareRes.status).toBe(200)
    const compareJson = await compareRes.json()
    expect(compareJson.data.comparison.existingMonthlyGross).toBe('30000.00')
    expect(compareJson.data.comparison.proposedMonthlyGross).toBe('36000.00')
    expect(compareJson.data.comparison.monthlyDifference).toBe('6000.00')
    expect(compareJson.data.comparison.annualizedDifference).toBe('72000.00')
    expect(compareJson.data.comparison.incrementPercentage).toBe('20.00')

    // Submit & approve future revision
    const revSub = await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${revId}/submit`, 'POST', { expectedVersion: 1 }),
      { params: Promise.resolve({ id: revId }) }
    )
    expect(revSub.status).toBe(200)

    mockAuthState.userId = superAdminUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.administeredCompanyIds = null

    const prevApproved = await prisma.salaryStructure.findFirstOrThrow({
      where: { companyId: compAId, employeeId: empHeliumId },
      orderBy: { effectiveFrom: 'desc' },
      select: { id: true },
    })
    const revAppr = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${revId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: prevApproved.id,
      }),
      { params: Promise.resolve({ id: revId }) }
    )
    expect(revAppr.status).toBe(200)

    // Current month payroll STILL resolves to 30,000.00 (future revision does NOT affect current period!)
    const afterRev = await prisma.employee.findUniqueOrThrow({
      where: { id: empHeliumId },
      include: { salaryStructures: { include: { components: true } }, salaryRevisions: true },
    })
    const curMonthCheck = resolveStructure(afterRev, now.getUTCMonth() + 1, now.getUTCFullYear(), { companyId: compAId })
    expect(curMonthCheck.gross.toFixed(2)).toBe('30000.00')

    const [fYear, fMonth] = futureMonth1.split('-').map(Number)
    const futureMonthCheck = resolveStructure(afterRev, fMonth, fYear, { companyId: compAId })
    expect(futureMonthCheck.gross.toFixed(2)).toBe('36000.00')

    // Template creation copying component names/classifications ONLY
    mockAuthState.userId = companyAdminUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.administeredCompanyIds = [compAId]

    const tplRes = await createTemplateRoute(
      makeReq('http://localhost/api/salary-structures/templates', 'POST', {
        companyId: compAId,
        name: 'Standard Staff Structure',
        sourceEmployeeId: empHeliumId,
      })
    )
    expect(tplRes.status).toBe(201)
    const tplJson = await tplRes.json()
    expect(tplJson.data.components.length).toBe(5)
    expect(JSON.stringify(tplJson.data.components)).not.toMatch(/15000|18000|30000|36000|40\.0000/)
    for (const comp of tplJson.data.components as Array<Record<string, unknown>>) {
      expect(comp.amount).toBeUndefined()
      expect(comp.percentage).toBeUndefined()
    }

    const tplListRes = await listTemplatesRoute(
      makeReq(`http://localhost/api/salary-structures/templates?companyId=${compAId}`, 'GET')
    )
    expect(tplListRes.status).toBe(200)
    expect((await tplListRes.json()).data).toHaveLength(1)

    // Verify GET single proposal enforces company scope
    const getOneOk = await getOneRoute(
      makeReq(`http://localhost/api/salary-structures/${proposalId}`, 'GET'),
      { params: Promise.resolve({ id: proposalId }) }
    )
    expect(getOneOk.status).toBe(200)
  })

  it('prevents SUPER_ADMIN self-approval on their own salary proposal', async () => {
    mockAuthState.userId = companyAdminUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compAId]

    const createRes = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: superAdminEmpId,
        effectiveFrom: futureMonth2,
        isInitialSetup: false,
        components: [
          { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '25000' },
        ],
      })
    )
    expect(createRes.status).toBe(201)
    const selfProposalId = (await createRes.json()).data.id as string

    await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${selfProposalId}/submit`, 'POST', { expectedVersion: 1 }),
      { params: Promise.resolve({ id: selfProposalId }) }
    )

    mockAuthState.userId = superAdminUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.employeeId = superAdminEmpId
    mockAuthState.administeredCompanyIds = null

    const selfApproveRes = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${selfProposalId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: null,
      }),
      { params: Promise.resolve({ id: selfProposalId }) }
    )
    expect(selfApproveRes.status).toBe(403)
  })

  it('prevents a SUPER_ADMIN from approving or rejecting a proposal they created or submitted', async () => {
    // SUPER_ADMIN #1 creates and submits a proposal for Neon in Company B
    mockAuthState.userId = superAdminUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.employeeId = superAdminEmpId
    mockAuthState.administeredCompanyIds = null

    const createRes = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compBId,
        employeeId: empNeonId,
        effectiveFrom: '2026-02-01',
        isInitialSetup: true,
        components: [
          { code: 'BASIC', displayName: 'Basic', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '20000' },
        ],
      })
    )
    expect(createRes.status).toBe(201)
    const propId = (await createRes.json()).data.id as string

    const submitRes = await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/submit`, 'POST', { expectedVersion: 1 }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(submitRes.status).toBe(200)

    // Same SUPER_ADMIN #1 MUST be denied approval & rejection
    const sameApprove = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: null,
      }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(sameApprove.status).toBe(403)

    const sameReject = await rejectRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/reject`, 'POST', { expectedVersion: 2 }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(sameReject.status).toBe(403)

    // Independent SUPER_ADMIN #2 CAN approve it
    mockAuthState.userId = superAdmin2UserId
    mockAuthState.employeeId = null

    const indepApprove = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: null,
      }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(indepApprove.status).toBe(200)
  })
})
