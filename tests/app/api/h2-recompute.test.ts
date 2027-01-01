import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PATCH as patchPayroll } from '@/app/api/payroll/route'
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
    },
    payrollRun: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payrollLine: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      upsert: vi.fn(),
      aggregate: vi.fn(),
    },
    payroll: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    attendance: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    holiday: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    calendarOverride: {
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
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn(),
    },
    notification: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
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

describe('H2: PROCESSED Recompute Fails Loudly on Calc Errors & Scoped to existing lines', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin', employeeId: null, name: 'Super Admin' })
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
      payRule: {
        id: 'cpr_1',
        companyId: 'comp_1',
        workingDaysBasis: 'CALENDAR',
        otMultiplier: new Prisma.Decimal('1.50'),
      },
    })
  })

  it('fails loudly with 400 and list of errors when computePayslip throws PayrollCalculationError (e.g. missing statutoryProfile)', async () => {
    // Existing run has one line with emp_broken
    const lines = [
      {
        id: 'line_broken',
        employeeId: 'emp_broken',
        gross: new Prisma.Decimal('60000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('60000.00'),
        componentBreakdown: null,
      },
    ]
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_1',
      companyId: 'comp_1',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
      lines,
    })
    mockDb.payrollLine.findMany.mockResolvedValue(lines)

    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_broken',
        employeeCode: 'EMP_BROKEN',
        joinedAt: new Date('2025-01-01'),
        user: { name: 'Broken Emp', email: 'broken@test.local' },
        assignments: [{ companyId: 'comp_1' }],
        salaryStructures: [
          {
            effectiveFrom: new Date('2025-01-01'),
            components: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('50000.00') }],
          },
        ],
        salaryRevisions: [],
        statutoryProfile: null, // missing statutory profile -> throws PayrollCalculationError('TDS regime not configured')
      },
    ])

    const req = new Request('http://localhost:3000/api/payroll?runId=run_1', {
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
    expect(json.error).toMatch(/Calculation errors/i)
    expect(json.errors).toBeDefined()
    expect(json.errors[0].employeeCode).toBe('EMP_BROKEN')
    expect(json.errors[0].error).toMatch(/TDS regime not configured/i)
  })

  it('recomputes only lines present in existingRun.lines and updates totals via DB aggregate', async () => {
    const lines = [
      {
        id: 'line_1',
        employeeId: 'emp_in_run',
        gross: new Prisma.Decimal('60000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('60000.00'),
        componentBreakdown: null,
      },
    ]
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_valid_1',
      companyId: 'comp_1',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
      lines,
    })
    mockDb.payrollLine.findMany.mockResolvedValue(lines)

    mockDb.employee.findMany.mockImplementation(async (args: any) => {
      // Must query where: { id: { in: ['emp_in_run'] } }
      expect(args.where.id).toEqual({ in: ['emp_in_run'] })
      return [
        {
          id: 'emp_in_run',
          employeeCode: 'E001',
          joinedAt: new Date('2025-01-01'),
          user: { name: 'Valid Emp', email: 'valid@test.local' },
          assignments: [{ companyId: 'comp_1' }],
          salaryStructures: [
            {
              effectiveFrom: new Date('2025-01-01'),
              components: [{ name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('60000.00') }],
            },
          ],
          salaryRevisions: [],
          statutoryProfile: {
            pfApplicable: false,
            esiApplicable: false,
            ptState: '',
            tdsRegime: 'NEW',
          },
        },
      ]
    })

    mockDb.payrollLine.aggregate.mockResolvedValue({
      _sum: {
        gross: new Prisma.Decimal('60000.00'),
        deductions: new Prisma.Decimal('1000.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('59000.00'),
      },
    })

    let updatedData: any = null
    mockDb.payrollRun.update.mockImplementation(async (args: any) => {
      updatedData = args.data
      return { id: 'run_valid_1', ...args.data, lines: [] }
    })

    const req = new Request('http://localhost:3000/api/payroll?runId=run_valid_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@unihr.local',
        password: 'Password123!',
        status: PAYROLL_STATUS.PROCESSED,
      }),
    })

    const res = await patchPayroll(req)
    expect(res.status).toBe(200)
    expect(mockDb.payrollLine.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { runId: 'run_valid_1' },
      })
    )
    expect(new Prisma.Decimal(updatedData.totalGross).toFixed(2)).toBe('60000.00')
    expect(new Prisma.Decimal(updatedData.totalNet).toFixed(2)).toBe('59000.00')
  })
})
