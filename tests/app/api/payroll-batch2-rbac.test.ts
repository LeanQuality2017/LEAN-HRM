import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db = {
    company: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn(), count: vi.fn() },
    employee: { findMany: vi.fn(), findUnique: vi.fn() },
    payroll: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null), count: vi.fn(), groupBy: vi.fn(), create: vi.fn(), createMany: vi.fn().mockResolvedValue({ count: 0 }), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
    payrollRun: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }), count: vi.fn() },
    payrollLine: { create: vi.fn(), createMany: vi.fn().mockResolvedValue({ count: 0 }), findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
    attendance: { findMany: vi.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    companyPayRule: { findUnique: vi.fn(), create: vi.fn() },
    attendanceSummary: { create: vi.fn(), createMany: vi.fn().mockResolvedValue({ count: 0 }), findMany: vi.fn().mockResolvedValue([]), update: vi.fn(), upsert: vi.fn() },
    notification: { create: vi.fn() },
    payrollAdjustment: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() },
    calendarOverride: { findMany: vi.fn().mockResolvedValue([]) },
    holiday: { findMany: vi.fn().mockResolvedValue([]) },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_id' }) },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings)
      if (sql.includes('"PayrollRun"') && values[0]) {
        const run = await db.payrollRun.findUnique({ where: { id: String(values[0]) } })
        return run ? [run] : []
      }
      return []
    }),
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }
  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (val: AuthContext | null) => { currentAuth = val },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && roles.length > 0 && !roles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn().mockResolvedValue(['comp_1']),
    assertCompanyInScope: vi.fn(),
    verifySuperadminStepUp: vi.fn().mockResolvedValue(true),
  }
})
vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: vi.fn().mockReturnValue(true),
  isInstituteEnabled: vi.fn().mockReturnValue(true),
}))

describe('2.1 Payroll RBAC & Separation of Duties', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
    })
  })

  it('2.1 (a) HR CANNOT POST /api/payroll (returns 403)', async () => {
    const { POST } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'usr_hr', role: ROLES.HR, employeeId: null, name: 'HR Officer' })

    const req = new Request('http://localhost:3001/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: 11, year: 2026, companyId: 'comp_1' }),
    })
    const res = await POST(req)
    expect(res.status).toBe(403)
  })

  it('2.1 (a) HR CANNOT PATCH /api/payroll (returns 403)', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'usr_hr', role: ROLES.HR, employeeId: null, name: 'HR Officer' })

    const req = new Request('http://localhost:3001/api/payroll?runId=run_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: PAYROLL_STATUS.PAID, email: 'hr@alpha.com', password: 'pass' }),
    })
    const res = await PATCH(req)
    expect(res.status).toBe(403)
  })

  it('2.1 (a) HR CANNOT export payroll CSV via /api/export/payroll (returns 403)', async () => {
    const { GET } = await import('@/app/api/export/[type]/route')
    setAuthContext({ userId: 'usr_hr', role: ROLES.HR, employeeId: null, name: 'HR Officer' })

    const req = new Request('http://localhost:3001/api/export/payroll', { method: 'GET' })
    const res = await GET(req, { params: Promise.resolve({ type: 'payroll' }) })
    expect(res.status).toBe(403)
  })

  it('2.1 (b) POST /api/payroll saves preparedById = auth.userId', async () => {
    const { POST } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'usr_cadmin', role: ROLES.COMPANY_ADMIN, employeeId: null, name: 'Company Admin' })

    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_1',
        userId: 'usr_emp1',
        employeeCode: 'EMP-001',
        status: 'ACTIVE',
        joinedAt: new Date('2026-01-01'),
        assignments: [{ companyId: 'comp_1', isActive: true, joinedAt: new Date('2026-01-01'), endedAt: null }],
        user: { id: 'usr_emp1', name: 'Employee One', email: 'emp1@alpha.com' },
        salaryStructures: [
          {
            effectiveFrom: new Date('2026-01-01'),
            components: [
              { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('50000.00'), isTaxable: true, isStatutory: false },
            ],
          },
        ],
        salaryRevisions: [],
        statutoryProfile: {
          ptExempt: true,
          isPfCovered: false,
          isEsiCovered: false,
          tdsRegime: 'NEW',
          panNumber: 'ABCDE1234F',
        },
      },
    ])
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      id: 'cpr_1',
      companyId: 'comp_1',
      workingDaysBasis: 'CALENDAR',
      otMultiplier: new Prisma.Decimal('1.50'),
      payrollCutoffDay: 25,
      currency: 'INR',
    })

    let createdRunData: any = null
    mockDb.payrollRun.create.mockImplementation(async (args: any) => {
      createdRunData = args.data
      return {
        id: 'run_new_1',
        ...args.data,
        lines: [],
      }
    })
    mockDb.payrollRun.update.mockResolvedValue({
      id: 'run_new_1',
      companyId: 'comp_1',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.DRAFT,
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
    })
    mockDb.payrollLine.create.mockResolvedValue({ id: 'line_1' })
    mockDb.attendanceSummary.create.mockResolvedValue({ id: 'att_sum_1' })

    const req = new Request('http://localhost:3001/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: 10, year: 2026, companyId: 'comp_1' }),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(createdRunData).toBeDefined()
    expect(createdRunData.preparedById).toBe('usr_cadmin')
  })

  it('2.1 (c) PATCH /api/payroll rejects finalization if preparer is same and >1 SUPER_ADMIN exists', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'usr_super1', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin 1' })

    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_prep_1',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
      preparedById: 'usr_super1',
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
      lines: [],
    })
    mockDb.user.count.mockResolvedValue(2) // 2 Super Admins exist

    const req = new Request('http://localhost:3001/api/payroll?runId=run_prep_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PAID,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'UTR-RBAC-001',
        email: 'super1@alpha.com',
        password: 'pass',
      }),
    })
    const res = await PATCH(req)
    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.error).toMatch(/preparer cannot finalize/i)
  })

  it('2.1 (c) PATCH /api/payroll allows sole SUPER_ADMIN self-finalization and writes soleSuperAdminSelfFinalized: true', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'usr_super_sole', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Sole Super' })

    const existingRun = {
      id: 'run_prep_sole',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
      preparedById: 'usr_super_sole',
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
      lines: [],
    }
    mockDb.payrollRun.findUnique.mockResolvedValue(existingRun)
    mockDb.user.count.mockResolvedValue(1) // Only 1 Super Admin in system
    mockDb.payrollRun.update.mockResolvedValue({
      ...existingRun,
      status: PAYROLL_STATUS.PAID,
      paidAt: new Date(),
    })
    mockDb.employee.findMany.mockResolvedValue([])

    const req = new Request('http://localhost:3001/api/payroll?runId=run_prep_sole', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PAID,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'UTR-RBAC-002',
        email: 'sole@alpha.com',
        password: 'pass',
      }),
    })
    const res = await PATCH(req)
    expect(res.status).toBe(200)

    // Check audit log contains soleSuperAdminSelfFinalized: true
    expect(mockDb.auditLog.create).toHaveBeenCalled()
    const callArgs = mockDb.auditLog.create.mock.calls.find((c: any) => c[0]?.data?.action === 'PAYROLL_PAY')
    expect(callArgs).toBeDefined()
    const meta = JSON.parse(callArgs![0].data.meta)
    expect(meta.soleSuperAdminSelfFinalized).toBe(true)
  })
})
