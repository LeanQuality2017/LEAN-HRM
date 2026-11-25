import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { PATCH as patchPayroll } from '@/app/api/payroll/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db: any = {
    company: {
      findUnique: vi.fn(),
    },
    payrollRun: {
      findUnique: vi.fn(),
    },
    payroll: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'u_super' }),
      count: vi.fn().mockResolvedValue(1),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
    },
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }
  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: AuthContext | null) => { currentAuth = ctx },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
}))
vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      return auth
    }),
    getScopedCompanyIds: vi.fn().mockResolvedValue(null),
    assertCompanyInScope: vi.fn(),
    verifySuperadminStepUp: vi.fn().mockResolvedValue({ id: 'u_super', role: 'SUPER_ADMIN' }),
  }
})

describe('H7: Enforce month-ended check on legacy payroll PATCH', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({
      userId: 'u_super',
      role: ROLES.SUPER_ADMIN,
      employeeId: null,
      name: 'Super Admin',
    })
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
  })

  it('rejects transitioning a future month legacy payroll to LOCKED with 400 Month not yet ended', async () => {
    mockDb.payroll.findUnique.mockResolvedValue({
      id: 'pay_future_1',
      employeeId: 'emp_1',
      month: 12,
      year: 2099, // Future month
      status: PAYROLL_STATUS.DRAFT,
      basic: new Prisma.Decimal('50000.00'),
      allowances: new Prisma.Decimal('0.00'),
      deductions: new Prisma.Decimal('0.00'),
      netPay: new Prisma.Decimal('50000.00'),
      employee: {
        assignments: [{ companyId: 'comp_1', isPrimary: true }],
      },
    })

    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
    })

    const req = new Request('http://localhost:3000/api/payroll?id=pay_future_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@unihr.local',
        password: 'Password123!',
        status: PAYROLL_STATUS.LOCKED,
      }),
    })

    const res = await patchPayroll(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Month not yet ended')
  })

  it('rejects transitioning a future month legacy payroll to PROCESSED with 400 Month not yet ended', async () => {
    mockDb.payroll.findUnique.mockResolvedValue({
      id: 'pay_future_2',
      employeeId: 'emp_1',
      month: 12,
      year: 2099, // Future month
      status: PAYROLL_STATUS.LOCKED,
      basic: new Prisma.Decimal('50000.00'),
      allowances: new Prisma.Decimal('0.00'),
      deductions: new Prisma.Decimal('0.00'),
      netPay: new Prisma.Decimal('50000.00'),
      employee: {
        assignments: [{ companyId: 'comp_1', isPrimary: true }],
      },
    })

    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
    })

    const req = new Request('http://localhost:3000/api/payroll?id=pay_future_2', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@unihr.local',
        password: 'Password123!',
        status: PAYROLL_STATUS.PROCESSED,
      }),
    })

    const res = await patchPayroll(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Month not yet ended')
  })
})
