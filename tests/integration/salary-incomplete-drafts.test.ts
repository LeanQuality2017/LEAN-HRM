import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { NextRequest } from 'next/server'

const TEST_DB_URL = process.env.TEST_DATABASE_URL

const mockAuthState = {
  userId: '',
  role: 'COMPANY_ADMIN',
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
import { loadSalaryDirectory } from '@/lib/payroll/salary-directory'
import { resolveStructure } from '@/lib/payroll/salary'
import { evaluatePayrollReadiness } from '@/lib/payroll/readiness'

function makeReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

describe.skipIf(!TEST_DB_URL)('Incomplete salary draft support (Option A, unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `incdraft_${Date.now()}`

  let compAId = ''
  let compBId = ''
  let caUserId = ''
  let saUserId = ''
  let hrUserId = ''
  let empUserId = ''
  let empId = ''

  const futureMonth = (() => {
    const d = new Date()
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    return next.toISOString().slice(0, 10)
  })()

  beforeAll(async () => {
    const [cA, cB] = await Promise.all([
      prisma.company.create({ data: { code: `IA_${suffix}`.slice(0, 20), name: 'Synthetic Draft Co A', type: 'NORMAL' } }),
      prisma.company.create({ data: { code: `IB_${suffix}`.slice(0, 20), name: 'Synthetic Draft Co B', type: 'NORMAL' } }),
    ])
    compAId = cA.id
    compBId = cB.id

    const [ca, sa, hr, eu] = await Promise.all([
      prisma.user.create({ data: { email: `ca_${suffix}@example.invalid`, name: 'CA Boron', passwordHash: 'x', role: 'COMPANY_ADMIN' } }),
      prisma.user.create({ data: { email: `sa_${suffix}@example.invalid`, name: 'SA Cobalt', passwordHash: 'x', role: 'SUPER_ADMIN' } }),
      prisma.user.create({ data: { email: `hr_${suffix}@example.invalid`, name: 'HR Zinc', passwordHash: 'x', role: 'HR' } }),
      prisma.user.create({ data: { email: `eu_${suffix}@example.invalid`, name: 'Element Silicon', passwordHash: 'x', role: 'EMPLOYEE' } }),
    ])
    caUserId = ca.id
    saUserId = sa.id
    hrUserId = hr.id
    empUserId = eu.id

    const emp = await prisma.employee.create({
      data: { userId: eu.id, employeeCode: `SI_${suffix.slice(-6)}`, designation: 'Chemist', status: 'ACTIVE' },
    })
    empId = emp.id

    await prisma.employeeCompanyAssignment.create({ data: { employeeId: empId, companyId: compAId, isPrimary: true } })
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

  it('persists incomplete draft without BASIC, preserves blank vs zero, excludes from payroll/employee/readiness, blocks submit/approve, then completes & submits', async () => {
    mockAuthState.userId = caUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.employeeId = null
    mockAuthState.administeredCompanyIds = [compAId]

    // Rejects negative amount & reserved component even on draft
    const negRes = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: null,
        isInitialSetup: true,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '-500' },
        ],
      })
    )
    expect(negRes.status).toBe(400)

    const reservedRes = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: null,
        isInitialSetup: true,
        components: [
          { code: 'PF', displayName: 'PF', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', fixedAmount: '500' },
        ],
      })
    )
    expect(reservedRes.status).toBe(400)

    // 1–4. Save incomplete draft: missing BASIC, blank effective date, % HRA awaiting BASIC, explicit "0" deduction vs blank earning
    const createRes = await createRoute(
      makeReq('http://localhost/api/salary-structures', 'POST', {
        companyId: compAId,
        employeeId: empId,
        effectiveFrom: null,
        isInitialSetup: true,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '' },
          { code: 'CANTEEN', displayName: 'Canteen', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', fixedAmount: '0' },
        ],
      })
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()).data
    const propId = created.id as string
    expect(created.isDraftComplete).toBe(false)
    expect(created.effectiveFrom).toBeNull()
    expect(created.summary).toBeNull()
    expect(created.components[0].fixedAmount).toBeNull() // blank preserved as null
    expect(created.components[1].percentageValue).toBe('40') // % awaiting BASIC preserved
    expect(created.components[3].fixedAmount).toBe('0') // intentional zero preserved

    // 5. Reopen from GET & Drafts directory tab
    const reopenRes = await getOneRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}`, 'GET'),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(reopenRes.status).toBe(200)
    const reopened = (await reopenRes.json()).data
    expect(reopened.isDraftComplete).toBe(false)
    expect(reopened.summary).toBeNull()

    const draftDir = await loadSalaryDirectory({ companyIds: [compAId], tab: 'drafts' })
    const dirRow = draftDir.rows.find((r) => r.employeeId === empId)!
    expect(dirRow.monthlyBasic).toBeNull()
    expect(dirRow.monthlyGross).toBeNull()
    expect(dirRow.secondaryNotes).toContain('Incomplete draft')

    // 7. Submit rejected when incomplete (status remains DRAFT)
    const badSubmit = await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/submit`, 'POST', { expectedVersion: 1 }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(badSubmit.status).toBe(400)
    const afterBadSubmit = await prisma.salaryStructureProposal.findUniqueOrThrow({ where: { id: propId } })
    expect(afterBadSubmit.status).toBe('DRAFT')

    // 9–11. Excluded from payroll, employee self-service, and readiness
    const empRecord = await prisma.employee.findUniqueOrThrow({
      where: { id: empId },
      include: { salaryStructures: { include: { components: true } }, salaryRevisions: true, assignments: true },
    })
    expect(resolveStructure(empRecord, 12, 2026, { companyId: compAId }).isSynthesized).toBe(true)

    const readiness = evaluatePayrollReadiness({
      company: { id: compAId, code: 'IA', name: 'Draft Co', type: 'NORMAL', timezone: 'Asia/Kolkata', isActive: true },
      payRule: null,
      activeEmployees: [{ salaryStructures: [], salaryRevisions: [], statutoryProfile: null, companyAssignmentCount: 1 }],
      runStatusCounts: [],
    })
    expect(readiness.salary.missingSalaryStructure).toBe(1)
    expect(readiness.salary.withEffectiveStructure).toBe(0)

    mockAuthState.userId = empUserId
    mockAuthState.role = 'EMPLOYEE'
    mockAuthState.employeeId = empId
    const empView = await listRoute(makeReq('http://localhost/api/salary-structures', 'GET'))
    expect((await empView.json()).data).toHaveLength(0)

    // 14. Unauthorized HR & cross-company COMPANY_ADMIN denied
    mockAuthState.userId = hrUserId
    mockAuthState.role = 'HR'
    mockAuthState.employeeId = null
    expect((await getOneRoute(makeReq(`http://localhost/api/salary-structures/${propId}`, 'GET'), { params: Promise.resolve({ id: propId }) })).status).toBe(403)

    mockAuthState.userId = caUserId
    mockAuthState.role = 'COMPANY_ADMIN'
    mockAuthState.administeredCompanyIds = [compBId]
    expect((await getOneRoute(makeReq(`http://localhost/api/salary-structures/${propId}`, 'GET'), { params: Promise.resolve({ id: propId }) })).status).toBe(403)

    // 13. Optimistic concurrency conflict (wrong expectedVersion -> 409)
    mockAuthState.administeredCompanyIds = [compAId]
    const conflictRes = await patchRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}`, 'PATCH', {
        expectedVersion: 99,
        effectiveFrom: futureMonth,
        components: [{ code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' }],
      }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(conflictRes.status).toBe(409)

    // 6. Complete the previously incomplete draft
    const completeRes = await patchRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}`, 'PATCH', {
        expectedVersion: 1,
        effectiveFrom: futureMonth,
        components: [
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '15000' },
          { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: '40', percentageBasis: 'BASIC' },
          { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: '5000' },
          { code: 'CANTEEN', displayName: 'Canteen', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', fixedAmount: '500' },
        ],
      }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(completeRes.status).toBe(200)
    const completed = (await completeRes.json()).data
    expect(completed.isDraftComplete).toBe(true)
    expect(completed.summary.monthlyGross).toBe('26000.00')
    expect(completed.summary.preStatutoryBalance).toBe('25500.00')

    // 8. Submit succeeds after completion
    const okSubmit = await submitRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/submit`, 'POST', { expectedVersion: 2 }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(okSubmit.status).toBe(200)
    expect((await okSubmit.json()).data.status).toBe('PENDING_APPROVAL')

    // 12. Independent SUPER_ADMIN approves successfully
    mockAuthState.userId = saUserId
    mockAuthState.role = 'SUPER_ADMIN'
    mockAuthState.administeredCompanyIds = null
    const okApprove = await approveRoute(
      makeReq(`http://localhost/api/salary-structures/${propId}/approve`, 'POST', {
        expectedVersion: 3,
        expectedPreviousStructureId: null,
      }),
      { params: Promise.resolve({ id: propId }) }
    )
    expect(okApprove.status).toBe(200)
  })
})
