import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'

let currentAuth = {
  userId: 'u-sa',
  role: 'SUPER_ADMIN',
  employeeId: null as string | null,
  tokenVersion: 1,
  administeredCompanyIds: null as string[] | null,
  employedCompanyIds: [] as string[],
}

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      if (roles && roles.length > 0 && !roles.includes(currentAuth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return currentAuth
    }),
    getScopedCompanyIds: vi.fn(async () => currentAuth.administeredCompanyIds),
  }
})

const { existingCaseFindUnique, dbCountSpy, dbFindManySpy, dbTransactionSpy } = vi.hoisted(() => {
  const existingCaseFindUnique = vi.fn()
  const dbCountSpy = vi.fn().mockResolvedValue(1)
  const dbFindManySpy = vi.fn().mockResolvedValue([])
  const dbTransactionSpy = vi.fn()
  return { existingCaseFindUnique, dbCountSpy, dbFindManySpy, dbTransactionSpy }
})

const caseRow = (() => {
  const now = new Date('2026-12-04T10:00:00.000Z')
  const zero = new Prisma.Decimal('0.00')
  return {
    id: 'ff_existing',
    companyId: 'comp_a',
    employeeId: 'emp_1',
    exitDate: new Date('2026-12-15T00:00:00.000Z'),
    status: 'DRAFT',
    finalGross: null,
    finalDeductions: null,
    finalStatutory: null,
    finalTds: null,
    finalNet: null,
    daysPaid: null,
    lopDays: null,
    componentBreakdown: null,
    salaryMonth: null,
    salaryYear: null,
    salaryComputedAt: null,
    blockReason: null,
    totalAdditions: zero,
    totalDeductions: zero,
    netPayable: zero,
    recoverableBalance: zero,
    finalSalaryIncluded: false,
    overlapReviewRequired: false,
    overlapPayrollRunId: null,
    overlapReviewNote: null,
    overlapReviewedAt: null,
    overlapReviewedById: null,
    preparedById: null,
    preparedAt: null,
    approvedById: null,
    approvedAt: null,
    paidById: null,
    paidAt: null,
    paymentNote: null,
    createdById: 'u-sa',
    createdAt: now,
    updatedAt: now,
    company: { name: 'LeanQuality', code: 'LQS', timezone: 'Asia/Kolkata' },
    employee: {
      id: 'emp_1',
      employeeCode: 'LQS-001',
      designation: 'Engineer',
      joinedAt: new Date('2024-01-01T00:00:00.000Z'),
      exitDate: new Date('2026-12-15T00:00:00.000Z'),
      user: { name: 'Employee One', email: 'employee@example.com' },
    },
    createdBy: { id: 'u-sa', name: 'Super Admin' },
    preparedBy: null,
    approvedBy: null,
    paidBy: null,
    overlapReviewedBy: null,
    lineItems: [],
  }
})()

vi.mock('@/lib/db', () => ({
  db: {
    fullAndFinalCase: {
      count: dbCountSpy,
      findMany: dbFindManySpy,
      findUnique: existingCaseFindUnique,
    },
    $transaction: dbTransactionSpy,
  },
}))

import { GET as listGET, POST as createPOST } from '@/app/api/payroll/settlement/route'
import { GET as detailGET } from '@/app/api/payroll/settlement/[id]/route'
import { POST as computePOST } from '@/app/api/payroll/settlement/[id]/compute-salary/route'
import { POST as lineItemPOST } from '@/app/api/payroll/settlement/[id]/line-items/route'
import { DELETE as lineItemDELETE } from '@/app/api/payroll/settlement/[id]/line-items/[lineItemId]/route'
import { POST as overlapPOST } from '@/app/api/payroll/settlement/[id]/overlap-review/route'
import { GET as statementGET } from '@/app/api/payroll/settlement/[id]/statement/route'
import { PATCH as statusPATCH } from '@/app/api/payroll/settlement/[id]/status/route'
import { checkPageAccess } from '@/lib/page-guard'

function caseParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function lineParams(id: string, lineItemId: string) {
  return { params: Promise.resolve({ id, lineItemId }) }
}

async function callAllCaseEndpoints(caseId: string) {
  return {
    detail: await detailGET(
      new Request(`http://localhost:3001/api/payroll/settlement/${caseId}`),
      caseParams(caseId)
    ),
    compute: await computePOST(
      new Request(`http://localhost:3001/api/payroll/settlement/${caseId}/compute-salary`, {
        method: 'POST',
      }),
      caseParams(caseId)
    ),
    lineCreate: await lineItemPOST(
      new Request(`http://localhost:3001/api/payroll/settlement/${caseId}/line-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'ADDITION',
          category: 'EX_GRATIA',
          label: 'Bonus',
          amount: '100.00',
          reason: 'Test reason for settlement',
        }),
      }),
      caseParams(caseId)
    ),
    lineDelete: await lineItemDELETE(
      new Request(`http://localhost:3001/api/payroll/settlement/${caseId}/line-items/line_1`, {
        method: 'DELETE',
      }),
      lineParams(caseId, 'line_1')
    ),
    overlap: await overlapPOST(
      new Request(`http://localhost:3001/api/payroll/settlement/${caseId}/overlap-review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'Reviewed overlap payroll run.' }),
      }),
      caseParams(caseId)
    ),
    statement: await statementGET(
      new Request(`http://localhost:3001/api/payroll/settlement/${caseId}/statement`),
      caseParams(caseId)
    ),
    status: await statusPATCH(
      new Request(`http://localhost:3001/api/payroll/settlement/${caseId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PREPARED' }),
      }),
      caseParams(caseId)
    ),
  }
}

describe('Full and Final Settlement production enablement gate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    existingCaseFindUnique.mockImplementation(async ({ where }: { where: { id?: string } }) =>
      where.id === 'ff_existing' ? caseRow : null
    )
    dbCountSpy.mockResolvedValue(1)
    dbFindManySpy.mockResolvedValue([])
    currentAuth = {
      userId: 'u-sa',
      role: 'SUPER_ADMIN',
      employeeId: null,
      tokenVersion: 1,
      administeredCompanyIds: null,
      employedCompanyIds: [],
    }
    vi.stubEnv('NODE_ENV', 'production')
    delete process.env.ENABLE_PAYROLL
    delete process.env.ENABLE_DEMO_MODULES
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('denies all F&F API endpoints and pages in production when ENABLE_PAYROLL is unset (even with ENABLE_DEMO_MODULES=true) without revealing case existence', async () => {
    vi.stubEnv('ENABLE_DEMO_MODULES', 'true')

    expect(checkPageAccess('SUPER_ADMIN', '/payroll/settlement')).toBe('/dashboard')
    expect(checkPageAccess('SUPER_ADMIN', '/payroll/settlement/ff_existing')).toBe('/dashboard')

    const listRes = await listGET(new Request('http://localhost:3001/api/payroll/settlement'))
    expect(listRes.status).toBe(403)
    expect(await listRes.json()).toEqual({ error: 'Payroll module is not enabled in this environment' })

    const createRes = await createPOST(
      new Request('http://localhost:3001/api/payroll/settlement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: 'emp_1', exitDate: '2026-12-15' }),
      })
    )
    expect(createRes.status).toBe(403)
    expect(await createRes.json()).toEqual({ error: 'Payroll module is not enabled in this environment' })

    const existingResults = await callAllCaseEndpoints('ff_existing')
    const missingResults = await callAllCaseEndpoints('ff_nonexistent')

    for (const key of Object.keys(existingResults) as Array<keyof typeof existingResults>) {
      const resExisting = existingResults[key]
      const resMissing = missingResults[key]
      expect(resExisting.status).toBe(403)
      expect(resMissing.status).toBe(403)
      const bodyExisting = await resExisting.json()
      const bodyMissing = await resMissing.json()
      expect(bodyExisting).toEqual({ error: 'Payroll module is not enabled in this environment' })
      expect(bodyMissing).toEqual(bodyExisting)
    }

    // Gate must fail closed before any DB reads or writes
    expect(dbCountSpy).not.toHaveBeenCalled()
    expect(dbFindManySpy).not.toHaveBeenCalled()
    expect(existingCaseFindUnique).not.toHaveBeenCalled()
    expect(dbTransactionSpy).not.toHaveBeenCalled()
  })

  it('allows F&F API requests when ENABLE_PAYROLL="true" in production and preserves RBAC', async () => {
    vi.stubEnv('ENABLE_PAYROLL', 'true')

    expect(checkPageAccess('SUPER_ADMIN', '/payroll/settlement')).toBeNull()
    expect(checkPageAccess('HR', '/payroll/settlement')).toBeNull()
    expect(checkPageAccess('STUDENT', '/payroll/settlement')).toBe('/dashboard')

    const listRes = await listGET(new Request('http://localhost:3001/api/payroll/settlement'))
    expect(listRes.status).toBe(200)

    const existingDetail = await detailGET(
      new Request('http://localhost:3001/api/payroll/settlement/ff_existing'),
      caseParams('ff_existing')
    )
    expect(existingDetail.status).toBe(200)

    const missingDetail = await detailGET(
      new Request('http://localhost:3001/api/payroll/settlement/ff_nonexistent'),
      caseParams('ff_nonexistent')
    )
    expect(missingDetail.status).toBe(404)

    currentAuth.role = 'COMPANY_ADMIN'
    const caList = await listGET(new Request('http://localhost:3001/api/payroll/settlement'))
    expect(caList.status).toBe(403)
  })
})
