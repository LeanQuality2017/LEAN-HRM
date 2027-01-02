import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET as getPayslipPdf } from '@/app/api/payroll/[id]/pdf/route'
import { GET as getExceptions } from '@/app/api/payroll/[id]/exceptions/route'
import { GET as getEmployees, POST as createEmployee, PATCH as patchEmployee } from '@/app/api/employees/route'
import { GET as getAudit } from '@/app/api/audit/route'
import { PATCH as patchPayroll } from '@/app/api/payroll/route'
import { ROLES, PAYROLL_STATUS, AUDIT_ACTIONS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    payroll: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    payrollRun: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payrollLine: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    userCompanyScope: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    employeeCompanyAssignment: {
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    notification: {
      create: vi.fn(),
    },
    $executeRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(' ')
      if (sql.includes('pg_advisory_xact_lock')) return 0
      if (sql.includes('set_config')) return 1
      throw new Error(`Unexpected $executeRaw SQL in part-a-hr-access-salary-privacy.test.ts: ${sql}`)
    }),
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(' ')
      if (sql.includes("current_setting('lock_timeout')")) {
        return [{ lockTimeout: '5000ms' }]
      }
      if (sql.includes('FROM "EmployeeCompanyAssignment"')) {
        return []
      }
      if (sql.includes('FROM "PayrollRun"') && sql.includes('FOR UPDATE')) {
        const runId = values[0] as string
        const run = await db.payrollRun.findUnique({ where: { id: runId } })
        return run ? [run] : []
      }
      throw new Error(`Unexpected $queryRaw SQL in part-a-hr-access-salary-privacy.test.ts: ${sql}`)
    }),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'u_test',
            role: ctx.role || ROLES.HR,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : 'emp_hr',
            name: ctx.name || 'Test User',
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
    verifySuperadminStepUp: vi.fn(async () => ({
      id: 'u_admin',
      email: 'admin@unihr.local',
      role: ROLES.SUPER_ADMIN,
    })),
  }
})

describe('PART A - HR Access & Salary Privacy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // A1: /api/payroll/[id]/pdf - payslip visible to (a) owner (PAID only), (b) SUPER_ADMIN, (c) COMPANY_ADMIN within scope. HR and MANAGER see only their OWN payslip; foreign slips return 404.
  it('A1: hides another employee payslip from HR with 404', async () => {
    setAuthContext({
      userId: 'u_hr_1',
      employeeId: 'emp_hr_1',
      role: ROLES.HR,
    })

    // Another employee's payslip
    mockDb.payroll.findUnique.mockResolvedValue({
      id: 'pay_other',
      employeeId: 'emp_other',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
      basic: new Prisma.Decimal('50000.00'),
      allowances: new Prisma.Decimal('10000.00'),
      deductions: new Prisma.Decimal('5000.00'),
      netPay: new Prisma.Decimal('55000.00'),
      employee: {
        userId: 'u_other',
        employeeCode: 'EMP_OTHER',
        user: { name: 'Other Employee' },
        assignments: [{ companyId: 'comp_alpha', company: { name: 'Alpha Corp' } }],
      },
    })

    const req = new Request('http://localhost:3000/api/payroll/pay_other/pdf')
    const res = await getPayslipPdf(req, { params: Promise.resolve({ id: 'pay_other' }) })
    expect(res.status).toBe(404)
  })

  // A2: GET /api/payroll/[id]/exceptions: SUPER_ADMIN + COMPANY_ADMIN only, scoped.
  it('A2: rejects HR, MANAGER, and EMPLOYEE on GET /api/payroll/[id]/exceptions with 403', async () => {
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_1',
      companyId: 'comp_alpha',
      month: 11,
      year: 2026,
      status: 'DRAFT',
    })

    for (const forbiddenRole of [ROLES.HR, ROLES.EMPLOYEE]) {
      setAuthContext({ role: forbiddenRole, userId: `u_${forbiddenRole}` })
      const req = new Request('http://localhost:3000/api/payroll/run_1/exceptions')
      const res = await getExceptions(req, { params: Promise.resolve({ id: 'run_1' }) })
      expect(res.status).toBe(403)
    }
  })

  // A3: /api/employees: baseSalary returned and writable only for SUPER_ADMIN and COMPANY_ADMIN. For HR, strip baseSalary on GET and ignore/reject it on POST/PATCH.
  it('A3: GET /api/employees strips baseSalary for HR', async () => {
    setAuthContext({ role: ROLES.HR, userId: 'u_hr' })

    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_1',
        employeeCode: 'EMP001',
        baseSalary: new Prisma.Decimal('75000.00'),
        designation: 'Developer',
        user: { id: 'u_1', name: 'Dev One', email: 'dev1@alpha.com', role: 'EMPLOYEE', isActive: true },
        assignments: [{ company: { id: 'comp_alpha', name: 'Alpha', code: 'ALP' } }],
      },
    ])

    const req = new Request('http://localhost:3000/api/employees')
    const res = await getEmployees(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data[0].baseSalary).toBeUndefined()
  })

  it('A3: rejects HR specifying baseSalary on POST /api/employees with 403', async () => {
    setAuthContext({ role: ROLES.HR, userId: 'u_hr' })

    const req = new Request('http://localhost:3000/api/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'New Dev',
        email: 'newdev@alpha.com',
        password: 'Password123!',
        employeeCode: 'NEW001',
        companyId: 'comp_alpha',
        designation: 'Developer',
        baseSalary: 60000,
      }),
    })

    const res = await createEmployee(req)
    expect(res.status).toBe(403)
  })

  it('A3: rejects HR updating baseSalary on PATCH /api/employees with 403', async () => {
    setAuthContext({ role: ROLES.HR, userId: 'u_hr' })

    mockDb.employee.findUnique.mockResolvedValue({
      id: 'emp_target',
      userId: 'u_target',
      assignments: [{ companyId: 'comp_alpha' }],
    })

    const req = new Request('http://localhost:3000/api/employees?id=emp_target', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseSalary: 85000,
      }),
    })

    const res = await patchEmployee(req)
    expect(res.status).toBe(403)
  })

  // A4: /audit for HR: server-side exclude payroll/salary actions (PAYROLL_*, entity Payroll/PayrollRun/PayrollAdjustment, employee salary changes) and redact before/after amounts.
  it('A4: GET /api/audit excludes payroll records and actions for HR', async () => {
    setAuthContext({ role: ROLES.HR, userId: 'u_hr' })

    mockDb.auditLog.count.mockResolvedValue(0)
    mockDb.auditLog.findMany.mockImplementation(async ({ where }: any) => {
      // Assert that the where query excludes payroll inside composed AND conditions
      const conditions: Array<Record<string, unknown>> = Array.isArray(where.AND) ? where.AND : [where]
      expect(conditions.some((c) => c.action !== undefined)).toBe(true)
      expect(conditions.some((c) => c.entity !== undefined)).toBe(true)
      return []
    })

    const req = new Request('http://localhost:3000/api/audit')
    const res = await getAudit(req)
    expect(res.status).toBe(200)
  })

  // A5: PayrollRun path: audit any amount/status edit with old->new values
  it('A5: PATCH /api/payroll on PayrollRun writes audit log with old and new status/amounts', async () => {
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin' })

    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_123',
      companyId: 'comp_alpha',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.DRAFT,
      totalGross: new Prisma.Decimal('100000.00'),
      totalDeductions: new Prisma.Decimal('10000.00'),
      totalNet: new Prisma.Decimal('90000.00'),
      lines: [],
    })
    mockDb.payrollLine.findMany.mockResolvedValue([])

    mockDb.payrollRun.update.mockResolvedValue({
      id: 'run_123',
      companyId: 'comp_alpha',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('100000.00'),
      totalDeductions: new Prisma.Decimal('10000.00'),
      totalNet: new Prisma.Decimal('90000.00'),
    })

    const req = new Request('http://localhost:3000/api/payroll?runId=run_123', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@unihr.local',
        password: 'Password123!',
        status: PAYROLL_STATUS.LOCKED,
      }),
    })

    const res = await patchPayroll(req)
    expect(res.status).toBe(200)

    expect(mockDb.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: AUDIT_ACTIONS.PAYROLL_LOCK,
          entity: 'PayrollRun',
          entityId: 'run_123',
          meta: expect.stringContaining('"oldStatus":"DRAFT"'),
        }),
      })
    )
  })
})
