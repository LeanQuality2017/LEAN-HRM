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

import { POST as createProposalRoute } from '@/app/api/salary-structures/route'
import { POST as submitRoute } from '@/app/api/salary-structures/[id]/submit/route'
import { POST as approveRoute } from '@/app/api/salary-structures/[id]/approve/route'
import { GET as listTemplatesRoute, POST as createTemplateRoute } from '@/app/api/salary-structures/templates/route'
import {
  GET as getTemplateRoute,
  PATCH as patchTemplateRoute,
} from '@/app/api/salary-structures/templates/[id]/route'
import { POST as archiveTemplateRoute } from '@/app/api/salary-structures/templates/[id]/archive/route'
import { POST as restoreTemplateRoute } from '@/app/api/salary-structures/templates/[id]/restore/route'
import {
  GET as listCopySourcesRoute,
  POST as copyStructureRoute,
} from '@/app/api/salary-structures/copy-structure/route'

function makeReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

describe.skipIf(!TEST_DB_URL)('Phase 08B.4D.4A approval integrity, templates & structure copy (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `p4d4a_${Date.now()}`

  let compAId = ''
  let compBId = ''
  let caUserId = ''
  let saUserId = ''
  let hrUserId = ''
  let empUserId = ''
  let empId = ''
  let baseStructId = ''

  const monthPlus1 = (() => {
    const d = new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10)
  })()

  beforeAll(async () => {
    const [cA, cB] = await Promise.all([
      prisma.company.create({ data: { code: `TA_${suffix}`.slice(0, 20), name: 'Template Alpha Co', type: 'NORMAL' } }),
      prisma.company.create({ data: { code: `TB_${suffix}`.slice(0, 20), name: 'Template Beta Co', type: 'NORMAL' } }),
    ])
    compAId = cA.id
    compBId = cB.id

    const [ca, sa, hr, eu] = await Promise.all([
      prisma.user.create({ data: { email: `ca_${suffix}@example.invalid`, name: 'CA Boron', passwordHash: 'x', role: 'COMPANY_ADMIN' } }),
      prisma.user.create({ data: { email: `sa_${suffix}@example.invalid`, name: 'SA Cobalt', passwordHash: 'x', role: 'SUPER_ADMIN' } }),
      prisma.user.create({ data: { email: `hr_${suffix}@example.invalid`, name: 'HR Zinc', passwordHash: 'x', role: 'HR' } }),
      prisma.user.create({ data: { email: `eu_${suffix}@example.invalid`, name: 'Element Scandium', passwordHash: 'x', role: 'EMPLOYEE' } }),
    ])
    caUserId = ca.id
    saUserId = sa.id
    hrUserId = hr.id
    empUserId = eu.id

    const emp = await prisma.employee.create({
      data: { userId: eu.id, employeeCode: `SC_${suffix.slice(-6)}`, designation: 'Research Chemist', status: 'ACTIVE' },
    })
    empId = emp.id

    await prisma.employeeCompanyAssignment.create({ data: { employeeId: empId, companyId: compAId, isPrimary: true } })
    await prisma.userCompanyScope.create({ data: { userId: ca.id, companyId: compAId } })

    const base = await prisma.salaryStructure.create({
      data: {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('40.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('6000.00') },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('9000.00') },
          ],
        },
      },
    })
    baseStructId = base.id
  })

  afterAll(async () => {
    const userIds = [caUserId, saUserId, hrUserId, empUserId].filter(Boolean)
    const compIds = [compAId, compBId].filter(Boolean)
    await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.salaryStructureProposal.deleteMany({ where: { companyId: { in: compIds } } })
    await prisma.salaryStructure.deleteMany({ where: { companyId: { in: compIds } } })
    await prisma.salaryTemplate.deleteMany({ where: { companyId: { in: compIds } } })
    await prisma.employee.deleteMany({ where: { userId: { in: userIds } } })
    await prisma.company.deleteMany({ where: { id: { in: compIds } } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  })

  it('enforces mandatory expectedPreviousStructureId and server-side confirmSalaryReduction', async () => {
    mockAuthState.userId = caUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.administeredCompanyIds = [compAId]

    // Salary reduction proposal (30,000 -> 27,000)
    const createRes = await createProposalRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: monthPlus1,
        isInitialSetup: false,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '12000' },
        ],
      })
    )
    const propId = (await createRes.json()).data.id as string

    await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/submit`, 'POST', { expectedVersion: 1 }),
      { params: Promise.resolve({ id: propId }) }
    )

    mockAuthState.userId = saUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.administeredCompanyIds = null

    // 1. Missing expectedPreviousStructureId rejected (400)
    const missingBaseline = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/approve`, 'POST', {
        expectedVersion: 2,
        confirmSalaryReduction: true,
      }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(missingBaseline.status).toBe(400)

    // 2. Reduction without confirmSalaryReduction rejected (400), proposal remains PENDING_APPROVAL
    const missingConfirm = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: baseStructId,
      }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(missingConfirm.status).toBe(400)
    const stillPending = await prisma.salaryStructureProposal.findUniqueOrThrow({ where: { id: propId } })
    expect(stillPending.status).toBe('PENDING_APPROVAL')

    // 3. Confirmed reduction succeeds (200) and records confirmation in audit log
    const confirmed = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/approve`, 'POST', {
        expectedVersion: 2,
        expectedPreviousStructureId: baseStructId,
        confirmSalaryReduction: true,
      }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(confirmed.status).toBe(200)

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'SALARY_PROPOSAL_APPROVE', entityId: propId },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit?.meta).toContain('"salaryReductionConfirmed":true')
  })

  it('supports template CRUD, rejects monetary fields & duplicates, isolates companies, and copies structure metadata only', async () => {
    mockAuthState.userId = caUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.administeredCompanyIds = [compAId]

    // Rejects unexpected monetary fields via strict schema
    const moneyRes = await createTemplateRoute(
      makeReq('http://localhost/api/salary-structures/templates', 'POST', {
        companyId: compAId,
        name: 'Bad Money Template',
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
        ],
      })
    )
    expect(moneyRes.status).toBe(400)

    // Rejects missing BASIC
    const noBasicRes = await createTemplateRoute(
      makeReq('http://localhost/api/salary-structures/templates', 'POST', {
        companyId: compAId,
        name: 'No Basic Template',
        components: [
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE' },
        ],
      })
    )
    expect(noBasicRes.status).toBe(400)

    // Create valid metadata-only template
    const createTpl = await createTemplateRoute(
      makeReq('http://localhost/api/salary-structures/templates', 'POST', {
        companyId: compAId,
        name: 'Chemist Standard',
        description: 'Reusable structure',
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT' },
          { code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE' },
          { code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT' },
        ],
      })
    )
    expect(createTpl.status).toBe(201)
    const tplId = (await createTpl.json()).data.id as string

    // Duplicate name rejected (409)
    const dupTpl = await createTemplateRoute(
      makeReq('http://localhost/api/salary-structures/templates', 'POST', {
        companyId: compAId,
        name: 'Chemist Standard',
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT' },
        ],
      })
    )
    expect(dupTpl.status).toBe(409)

    // Read & Update template
    expect((await getTemplateRoute(makeReq(`http://localhost/api/salary-structures/templates/${tplId}`, 'GET'), { params: Promise.resolve({ id: tplId }) })).status).toBe(200)
    const patchRes = await patchTemplateRoute(
      makeReq(`http://localhost/api/salary-structures/templates/${tplId}`, 'PATCH', {
        name: 'Chemist Standard v2',
        description: 'Updated',
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT' },
          { code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE' },
        ],
      }),
      { params: Promise.resolve({ id: tplId }) }
    )
    expect(patchRes.status).toBe(200)

    // Cross-company isolation
    expect((await listTemplatesRoute(makeReq(`http://localhost/api/salary-structures/templates?companyId=${compBId}`, 'GET'))).status).toBe(403)

    // Copy structure returns identity-only sources and metadata-only components (ZERO amounts/rates!)
    const sourcesRes = await listCopySourcesRoute(
      makeReq(`http://localhost/api/salary-structures/copy-structure?companyId=${compAId}`, 'GET')
    )
    expect(sourcesRes.status).toBe(200)
    const sourcesData = (await sourcesRes.json()).data as Array<Record<string, unknown>>
    const scandiumSource = sourcesData.find((s) => s.employeeName === 'Element Scandium')
    expect(scandiumSource).toBeDefined()
    for (const row of sourcesData) {
      expect(Object.keys(row).sort()).toEqual(['designation', 'employeeCode', 'employeeId', 'employeeName'])
      for (const forbiddenKey of [
        'monthlyGross',
        'annualCtc',
        'basic',
        'amount',
        'fixedAmount',
        'percentageValue',
        'percentageBasis',
        'salary',
        'components',
        'netPay',
      ]) {
        expect(row).not.toHaveProperty(forbiddenKey)
      }
    }

    const copyRes = await copyStructureRoute(
      makeReq('http://localhost/api/salary-structures/copy-structure', 'POST', {
        companyId: compAId,
        sourceEmployeeId: empId,
      })
    )
    expect(copyRes.status).toBe(200)
    const copiedData = (await copyRes.json()).data as {
      components?: Array<Record<string, unknown>>
      [key: string]: unknown
    }
    const copiedComponents = Array.isArray(copiedData.components) ? copiedData.components : []
    expect(copiedComponents.some((c) => c.displayName === 'Special Allowance')).toBe(true)
    for (const comp of copiedComponents) {
      for (const forbiddenKey of ['amount', 'fixedAmount', 'percentageValue', 'percentageBasis', 'monthlyAmount', 'annualAmount', 'value', 'rate']) {
        expect(comp).not.toHaveProperty(forbiddenKey)
        expect(comp[forbiddenKey]).toBeUndefined()
      }
      expect(typeof comp.displayName).toBe('string')
      expect(comp.displayName).not.toMatch(/15000|6000|9000|30000|40\.0000/)
    }

    // Archive template (non-destructive; existing SalaryStructure untouched!)
    expect((await archiveTemplateRoute(makeReq(`http://localhost/api/salary-structures/templates/${tplId}/archive`, 'POST'), { params: Promise.resolve({ id: tplId }) })).status).toBe(200)
    expect(await prisma.salaryStructure.count({ where: { id: baseStructId } })).toBe(1)

    // Restore template back to active
    expect((await restoreTemplateRoute(makeReq(`http://localhost/api/salary-structures/templates/${tplId}/restore`, 'POST', {}), { params: Promise.resolve({ id: tplId }) })).status).toBe(200)
    expect(await prisma.salaryStructure.count({ where: { id: baseStructId } })).toBe(1)

    // HR & EMPLOYEE denied 403 on templates and copy-structure
    for (const role of ['HR', 'EMPLOYEE']) {
      mockAuthState.userId = role === 'HR' ? hrUserId : empUserId
      mockAuthState.role = role
      expect((await listTemplatesRoute(makeReq(`http://localhost/api/salary-structures/templates?companyId=${compAId}`, 'GET'))).status).toBe(403)
      expect((await listCopySourcesRoute(makeReq(`http://localhost/api/salary-structures/copy-structure?companyId=${compAId}`, 'GET'))).status).toBe(403)
    }
  })
})
