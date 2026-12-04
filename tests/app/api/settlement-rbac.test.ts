import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'

let currentAuth = {
  userId: 'u-1',
  role: 'HR',
  employeeId: null as string | null,
  name: 'User',
}

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      if (roles && roles.length > 0 && !roles.includes(currentAuth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient permissions')
      }
      return currentAuth
    }),
    getScopedCompanyIds: vi.fn(async () => (currentAuth.role === 'SUPER_ADMIN' ? null : ['comp_1'])),
  }
})

const AMOUNT = '999.99'
const decimal = new Prisma.Decimal(AMOUNT)

function caseRow() {
  const now = new Date('2026-12-04T10:00:00.000Z')
  return {
    id: 'ff_1',
    companyId: 'comp_1',
    employeeId: 'emp_1',
    exitDate: new Date('2026-12-15T00:00:00.000Z'),
    status: 'PREPARED',
    finalGross: decimal,
    finalDeductions: decimal,
    finalStatutory: decimal,
    finalTds: decimal,
    finalNet: decimal,
    daysPaid: new Prisma.Decimal('20.00'),
    lopDays: new Prisma.Decimal('2.00'),
    componentBreakdown: `{"earnings":[{"amount":"${AMOUNT}"}]}`,
    salaryMonth: 12,
    salaryYear: 2026,
    salaryComputedAt: now,
    blockReason: null,
    totalAdditions: decimal,
    totalDeductions: decimal,
    netPayable: decimal,
    recoverableBalance: new Prisma.Decimal('0.00'),
    finalSalaryIncluded: true,
    overlapReviewRequired: false,
    overlapPayrollRunId: null,
    overlapReviewNote: `note ${AMOUNT}`,
    overlapReviewedAt: null,
    overlapReviewedById: null,
    preparedById: 'u-1',
    preparedAt: now,
    approvedById: null,
    approvedAt: null,
    paidById: null,
    paidAt: null,
    paymentNote: `paid ${AMOUNT}`,
    createdById: 'u-1',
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
    createdBy: { id: 'u-1', name: 'HR User' },
    preparedBy: { id: 'u-1', name: 'HR User' },
    approvedBy: null,
    paidBy: null,
    overlapReviewedBy: null,
    lineItems: [
      {
        id: 'line_1',
        type: 'ADDITION',
        category: 'LEAVE_ENCASHMENT',
        label: 'Leave',
        amount: decimal,
        reason: `reason ${AMOUNT}`,
        createdAt: now,
        createdBy: { id: 'u-sa', name: 'Super Admin' },
      },
    ],
  }
}

vi.mock('@/lib/db', () => ({
  db: {
    fullAndFinalCase: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockImplementation(async () => [caseRow()]),
    },
  },
}))

import { GET } from '@/app/api/payroll/settlement/route'

function request(): Request {
  return new Request('http://localhost/api/payroll/settlement')
}

describe('GET /api/payroll/settlement RBAC and privacy', () => {
  beforeEach(() => {
    vi.stubEnv('ENABLE_DEMO_MODULES', 'true')
    currentAuth = { userId: 'u-1', role: 'HR', employeeId: null, name: 'User' }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns no salary or settlement amounts to HR', async () => {
    const res = await GET(request())
    expect(res.status).toBe(200)
    const body = await res.json()
    const row = body.data[0]

    expect(JSON.stringify(row)).not.toContain(AMOUNT)
    expect(row).not.toHaveProperty('finalNet')
    expect(row).not.toHaveProperty('netPayable')
    expect(row).not.toHaveProperty('lineItems')
    expect(row.status).toBe('PREPARED')
    expect(row.salaryComputed).toBe(true)
  })

  it('returns amounts to SUPER_ADMIN', async () => {
    currentAuth = { userId: 'u-sa', role: 'SUPER_ADMIN', employeeId: null, name: 'Super Admin' }
    const res = await GET(request())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data[0].finalNet).toBe(AMOUNT)
    expect(body.data[0].lineItems[0].amount).toBe(AMOUNT)
  })

  it('denies COMPANY_ADMIN, MANAGER, EMPLOYEE and STUDENT', async () => {
    for (const role of ['COMPANY_ADMIN', 'MANAGER', 'EMPLOYEE', 'STUDENT']) {
      currentAuth = { userId: 'u-x', role, employeeId: null, name: role }
      const res = await GET(request())
      expect(res.status).toBe(403)
    }
  })
})
