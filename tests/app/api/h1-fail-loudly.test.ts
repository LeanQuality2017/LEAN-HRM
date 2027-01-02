import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PATCH as patchPayroll, POST as postPayroll } from '@/app/api/payroll/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    company: {
      findUnique: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    payrollRun: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payrollLine: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    payroll: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendance: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    leaveRequest: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    payrollAdjustment: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
    },
    latePunchQueue: {
      updateMany: vi.fn(),
    },
    attendanceSummary: {
      upsert: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    },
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
    setAuthContext: (val: AuthContext | null) => {
      currentAuth = val
    },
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
    requireAuth: vi.fn(async () => getAuthContext()),
    getScopedCompanyIds: vi.fn(async () => null),
    verifySuperadminStepUp: vi.fn().mockResolvedValue({ id: 'u_admin', email: 'admin@unihr.local' }),
  }
})

vi.mock('@/lib/payroll/exceptions', () => ({
  getUnresolvedAttendanceExceptions: vi.fn().mockResolvedValue([]),
}))

describe('H1: Fail Loudly on Missing Company Pay Rule & No Test-Shaped Defaults', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin', employeeId: null, name: 'Super Admin' })
  })

  it('fails loudly with 400 when company pay rule is missing in PATCH to PROCESSED', async () => {
    // Company exists but payRule is null
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_no_rule',
      timezone: 'Asia/Kolkata',
      payRule: null,
    })

    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_no_rule',
      companyId: 'comp_no_rule',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('0.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('0.00'),
      lines: [],
    })

    const req = new Request('http://localhost:3000/api/payroll?runId=run_no_rule', {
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
    expect(json.error).toMatch(/pay rule/i)
  })

  it('fails loudly with 400 when creating a payroll run without a configured company pay rule', async () => {
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_no_rule',
      timezone: 'Asia/Kolkata',
    })
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.payrollRun.findFirst.mockResolvedValue(null)
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_1',
        employeeCode: 'E001',
        joinedAt: new Date('2025-01-01'),
        user: { name: 'Emp One', email: 'emp1@test.local' },
        assignments: [{ companyId: 'comp_no_rule' }],
        salaryStructures: [],
        salaryRevisions: [],
        statutoryProfile: null,
      },
    ])
    mockDb.companyPayRule.findUnique.mockResolvedValue(null)

    const req = new Request('http://localhost:3000/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'comp_no_rule',
        month: 10,
        year: 2026,
      }),
    })

    const res = await postPayroll(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/pay rule is not configured/i)
  })

  it('fails loudly with 400 when getUnresolvedAttendanceExceptions is called without payRule', async () => {
    const { getUnresolvedAttendanceExceptions: realExceptions } = await vi.importActual<
      typeof import('@/lib/payroll/exceptions')
    >('@/lib/payroll/exceptions')

    mockDb.companyPayRule.findUnique.mockResolvedValue(null)

    await expect(realExceptions('comp_no_rule', 10, 2026, mockDb)).rejects.toThrow(
      /pay rule is not configured/i
    )
  })
})
