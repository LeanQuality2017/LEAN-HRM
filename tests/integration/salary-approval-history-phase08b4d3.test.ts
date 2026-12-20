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

import { POST as createRoute } from '@/app/api/salary-structures/route'
import { POST as submitRoute } from '@/app/api/salary-structures/[id]/submit/route'
import { POST as approveRoute } from '@/app/api/salary-structures/[id]/approve/route'
import { GET as compareRoute } from '@/app/api/salary-structures/[id]/compare/route'
import { GET as historyRoute } from '@/app/api/salary-structures/history/route'

function makeReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

describe.skipIf(!TEST_DB_URL)('Phase 08B.4D.3 approval comparison, stale baseline guard & salary history (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `p08b4d3_${Date.now()}`

  let compAId = ''
  let compBId = ''
  let caUserId = ''
  let saUserId = ''
  let hrUserId = ''
  let empUserId = ''
  let empId = ''

  const monthPlus1 = (() => {
    const d = new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10)
  })()
  const monthPlus2 = (() => {
    const d = new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 1)).toISOString().slice(0, 10)
  })()
  const monthPlus3 = (() => {
    const d = new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1)).toISOString().slice(0, 10)
  })()

  beforeAll(async () => {
    const [cA, cB] = await Promise.all([
      prisma.company.create({ data: { code: `AA_${suffix}`.slice(0, 20), name: 'Alpha Review Co', type: 'NORMAL' } }),
      prisma.company.create({ data: { code: `AB_${suffix}`.slice(0, 20), name: 'Beta Review Co', type: 'NORMAL' } }),
    ])
    compAId = cA.id
    compBId = cB.id

    const [ca, sa, hr, eu] = await Promise.all([
      prisma.user.create({ data: { email: `ca_${suffix}@example.invalid`, name: 'CA Boron', passwordHash: 'x', role: 'COMPANY_ADMIN' } }),
      prisma.user.create({ data: { email: `sa_${suffix}@example.invalid`, name: 'SA Cobalt', passwordHash: 'x', role: 'SUPER_ADMIN' } }),
      prisma.user.create({ data: { email: `hr_${suffix}@example.invalid`, name: 'HR Zinc', passwordHash: 'x', role: 'HR' } }),
      prisma.user.create({ data: { email: `eu_${suffix}@example.invalid`, name: 'Element Palladium', passwordHash: 'x', role: 'EMPLOYEE' } }),
    ])
    caUserId = ca.id
    saUserId = sa.id
    hrUserId = hr.id
    empUserId = eu.id

    const emp = await prisma.employee.create({
      data: { userId: eu.id, employeeCode: `PD_${suffix.slice(-6)}`, designation: 'Catalyst Engineer', status: 'ACTIVE' },
    })
    empId = emp.id

    // Shared employee across Company A and Company B
    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empId, companyId: compAId, isPrimary: true },
        { employeeId: empId, companyId: compBId, isPrimary: false },
      ],
    })
    await prisma.userCompanyScope.create({ data: { userId: ca.id, companyId: compAId } })
  })

  afterAll(async () => {
    const userIds = [caUserId, saUserId, hrUserId, empUserId].filter(Boolean)
    const compIds = [compAId, compBId].filter(Boolean)
    await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.salaryStructureProposal.deleteMany({ where: { companyId: { in: compIds } } })
    await prisma.salaryStructure.deleteMany({ where: { companyId: { in: compIds } } })
    await prisma.employee.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.company.deleteMany({ where: { id: { in: compIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  })

  it('compares initial, increment (+10%), reduction (-10%), redistribution (0%), scheduled baseline, rejects stale baseline, and isolates salary history', async () => {
    // 1. Seed initial approved active structure (30,000) in Company A
    const baseStruct = await prisma.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 1,
        approvedById: saUserId,
        approvedAt: new Date('2026-01-01T00:00:00.000Z'),
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('40.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('6000.00') },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('9000.00') },
          ],
        },
      },
    })

    // 2. Company Admin creates & submits +10% increment (30,000 -> 33,000) effective monthPlus1
    mockAuthState.userId = caUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.administeredCompanyIds = [compAId]

    const incCreate = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: monthPlus1,
        isInitialSetup: false,
        changeReason: 'Annual increment',
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '17000' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '9200' },
        ],
      })
    )
    expect(incCreate.status).toBe(201)
    const incPropId = (await incCreate.json()).data.id as string

    await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${incPropId}/submit`, 'POST', { expectedVersion: 1 }),
      { params: Promise.resolve({ id: incPropId }) }
    )

    // Company Admin sees canReview=false on compare
    const caCompare = await compareRoute(
      makeReq(`http://localhost/api/salary-structures/${incPropId}/compare`, 'GET'),
      { params: Promise.resolve({ id: incPropId }) }
    )
    const caCmpJson = (await caCompare.json()).data
    expect(caCmpJson.canReview).toBe(false)
    expect(caCmpJson.detailedComparison.previousMonthlyGross).toBe('30000.00')
    expect(caCmpJson.detailedComparison.proposedMonthlyGross).toBe('33000.00')
    expect(caCmpJson.detailedComparison.monthlyDifference).toBe('3000.00')
    expect(caCmpJson.detailedComparison.annualizedDifference).toBe('36000.00')
    expect(caCmpJson.detailedComparison.incrementPercentage).toBe('10.00')
    expect(caCmpJson.detailedComparison.isReduction).toBe(false)

    // Independent Super Admin sees canReview=true and approves using expectedPreviousStructureId
    mockAuthState.userId = saUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.administeredCompanyIds = null

    const saCompare = await compareRoute(
      makeReq(`http://localhost/api/salary-structures/${incPropId}/compare`, 'GET'),
      { params: Promise.resolve({ id: incPropId }) }
    )
    expect((await saCompare.json()).data.canReview).toBe(true)

    // Stale baseline MUST return 409
    const staleApprove = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${incPropId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: 'stale_nonexistent_id',
      }),
      { params: Promise.resolve({ id: incPropId }) }
    )
    expect(staleApprove.status).toBe(409)

    // Valid baseline succeeds
    const okApprove = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${incPropId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: baseStruct.id,
      }),
      { params: Promise.resolve({ id: incPropId }) }
    )
    expect(okApprove.status).toBe(200)
    const approvedMonthPlus1Id = (await okApprove.json()).data.structure.id as string

    // 3. Revision effective monthPlus2 MUST compare against monthPlus1 scheduled (33,000), NOT today's active (30,000)!
    mockAuthState.userId = caUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.administeredCompanyIds = [compAId]

    // Salary redistribution (unchanged 33,000 gross)
    const redistCreate = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: monthPlus2,
        isInitialSetup: false,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '18000' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '7800' },
        ],
      })
    )
    const redistPropId = (await redistCreate.json()).data.id as string
    const redistCmp = (await (await compareRoute(
      makeReq(`http://localhost/api/salary-structures/${redistPropId}/compare`, 'GET'),
      { params: Promise.resolve({ id: redistPropId }) }
    )).json()).data

    expect(redistCmp.previousStructureId).toBe(approvedMonthPlus1Id)
    expect(redistCmp.detailedComparison.previousMonthlyGross).toBe('33000.00')
    expect(redistCmp.detailedComparison.proposedMonthlyGross).toBe('33000.00')
    expect(redistCmp.detailedComparison.monthlyDifference).toBe('0.00')
    expect(redistCmp.detailedComparison.incrementPercentage).toBe('0.00')
    expect(redistCmp.detailedComparison.isRedistribution).toBe(true)

    // 4. Salary reduction proposal effective monthPlus3 (33,000 -> 29,700 = -10.00%)
    const redCreate = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: monthPlus3,
        isInitialSetup: false,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '8700' },
        ],
      })
    )
    const redPropId = (await redCreate.json()).data.id as string
    const redCmp = (await (await compareRoute(
      makeReq(`http://localhost/api/salary-structures/${redPropId}/compare`, 'GET'),
      { params: Promise.resolve({ id: redPropId }) }
    )).json()).data
    expect(redCmp.detailedComparison.isReduction).toBe(true)
    expect(redCmp.detailedComparison.monthlyDifference).toBe('-3300.00')
    expect(redCmp.detailedComparison.incrementPercentage).toBe('-10.00')

    // 5. History API returns 2 approved versions in Company A (newest first) & 0 in Company B (isolated!)
    const histARes = await historyRoute(
      makeReq(`http://localhost/api/salary-structures/history?companyId=${compAId}&employeeId=${empId}`, 'GET')
    )
    expect(histARes.status).toBe(200)
    const histA = (await histARes.json()).data
    expect(histA.versions).toHaveLength(2)
    expect(histA.versions[0].lifecycleState).toBe('SCHEDULED')
    expect(histA.versions[0].monthlyGross).toBe('33000.00')
    expect(histA.versions[0].incrementPercentage).toBe('10.00')
    expect(histA.versions[1].lifecycleState).toBe('ACTIVE')
    expect(histA.versions[1].isInitialSetup).toBe(true)
    expect(histA.versions[1].incrementPercentage).toBeNull()

    // Cross-company isolation: Company Admin scoped to Company A cannot query Company B history
    const crossHist = await historyRoute(
      makeReq(`http://localhost/api/salary-structures/history?companyId=${compBId}&employeeId=${empId}`, 'GET')
    )
    expect(crossHist.status).toBe(403)

    // Shared employee has separate empty history in Company B (viewed by SUPER_ADMIN)
    mockAuthState.userId = saUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.administeredCompanyIds = null
    const histBRes = await historyRoute(
      makeReq(`http://localhost/api/salary-structures/history?companyId=${compBId}&employeeId=${empId}`, 'GET')
    )
    expect(histBRes.status).toBe(200)
    expect((await histBRes.json()).data.versions).toHaveLength(0)

    // HR & EMPLOYEE denied 403
    mockAuthState.userId = hrUserId
    mockAuthState.role = 'HR'
    expect((await historyRoute(makeReq(`http://localhost/api/salary-structures/history?companyId=${compAId}&employeeId=${empId}`, 'GET'))).status).toBe(403)

    mockAuthState.userId = empUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = empId
    expect((await historyRoute(makeReq(`http://localhost/api/salary-structures/history?companyId=${compAId}&employeeId=${empId}`, 'GET'))).status).toBe(403)
  })
})
