import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as postPayroll } from '@/app/api/payroll/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    company: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    payroll: {
      upsert: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    payrollRun: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    payrollLine: {
      create: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    employee: {
      findMany: vi.fn(),
    },
    payrollAdjustment: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    leaveRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendance: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendanceSummary: {
      upsert: vi.fn().mockResolvedValue({ id: 'sum_1' }),
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    },
    notification: {
      create: vi.fn(),
    },
    calendarOverride: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    holiday: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    $executeRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(' ')
      if (sql.includes('pg_advisory_xact_lock')) return 0
      if (sql.includes('set_config')) return 1
      throw new Error(`Unexpected $executeRaw SQL in f2-negative-net.test.ts: ${sql}`)
    }),
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(' ')
      if (sql.includes("current_setting('lock_timeout')")) {
        return [{ lockTimeout: '5000ms' }]
      }
      if (sql.includes('FROM "EmployeeCompanyAssignment"')) {
        return []
      }
      throw new Error(`Unexpected $queryRaw SQL in f2-negative-net.test.ts: ${sql}`)
    }),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'u_admin',
            role: ctx.role || ROLES.SUPER_ADMIN,
            employeeId: 'emp_admin',
            name: 'Admin',
          } as AuthContext)
        : null
    },
  }
})

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
  isInstituteEnabled: () => true,
}))

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (allowedRoles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient role permissions')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      return ['comp_alpha']
    }),
    getAdministeredCompanyIds: vi.fn(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      return ['comp_alpha']
    }),
  }
})

describe('F2: confirmNegativeNet Removal & Strict Negative Net Blocking', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin' })
  })

  it('strictly rejects negative net pay even if confirmNegativeNet is passed in body', async () => {
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      name: 'Alpha Corp',
      code: 'ALP',
      settings: null,
    })

    const defaultPayRule = {
      companyId: 'comp_alpha',
      workingDaysBasis: 'CALENDAR',
      otMultiplier: new Prisma.Decimal('1.50'),
      payrollCutoffDay: 25,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      lopDeductionMode: 'GROSS',
    }
    mockDb.companyPayRule.findUnique.mockResolvedValue(defaultPayRule)
    mockDb.companyPayRule.create.mockResolvedValue(defaultPayRule)

    mockDb.payrollRun.findFirst.mockResolvedValue(null) // no existing run

    // Employee with huge deduction resulting in negative net
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_1',
        employeeCode: 'EMP001',
        baseSalary: new Prisma.Decimal('10000.00'),
        user: { name: 'Emp One' },
        assignments: [{ companyId: 'comp_alpha' }],
        statutoryProfile: { tdsRegime: 'NEW' },
        tdsDeclarations: [{ financialYear: '2026-2027', regime: 'NEW' }],
        salaryStructures: [
          {
            effectiveFrom: new Date('2026-01-01'),
            components: [
              { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('1000.00'), isTaxable: true, isStatutory: true },
              { name: 'BIG_DEDUCTION', type: 'DEDUCTION', amount: new Prisma.Decimal('5000.00'), isTaxable: false, isStatutory: false },
            ],
          },
        ],
      },
    ])

    mockDb.payrollRun.create.mockResolvedValue({
      id: 'run_neg',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.DRAFT,
      totalGross: new Prisma.Decimal('1000.00'),
      totalDeductions: new Prisma.Decimal('5000.00'),
      totalNet: new Prisma.Decimal('-4000.00'),
    })
    mockDb.payrollRun.update.mockResolvedValue({
      id: 'run_neg',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.DRAFT,
      totalGross: new Prisma.Decimal('1000.00'),
      totalDeductions: new Prisma.Decimal('5000.00'),
      totalNet: new Prisma.Decimal('-4000.00'),
    })

    // In current code, if confirmNegativeNet: true is passed, it allows creation instead of throwing 400!
    const req = new Request('http://localhost:3000/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'comp_alpha',
        month: 10,
        year: 2026,
        confirmNegativeNet: true,
      }),
    })

    const res = await postPayroll(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toContain('negative net pay detected')
  })
})
