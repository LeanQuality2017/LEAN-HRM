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
    companyPayRuleVersion: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    payrollRun: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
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
      findMany: vi.fn().mockResolvedValue([]),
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
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'u_admin' }),
      count: vi.fn().mockResolvedValue(1),
    },
    notification: {
      create: vi.fn(),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('')
      if (sql.includes('FROM "PayrollRun"')) {
        const run = await db.payrollRun.findUnique({ where: { id: 'run_1' } })
        return run ? [run] : []
      }
      return []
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
    requireAuth: vi.fn(async () => getAuthContext()),
    getScopedCompanyIds: vi.fn(async () => null),
    verifySuperadminStepUp: vi.fn().mockResolvedValue({ id: 'u_admin', email: 'admin@unihr.local' }),
  }
})

vi.mock('@/lib/payroll/exceptions', () => ({
  getUnresolvedAttendanceExceptions: vi.fn().mockResolvedValue([]),
  detectPayrollExceptions: vi.fn().mockResolvedValue([]),
}))

describe('F6: Atomic Recompute Lock & Manual Line Preservation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin' })
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      workingDaysBasis: 'CALENDAR',
      lopDivisor: null,
      otMultiplier: new Prisma.Decimal('0.00'),
      payrollCutoffDay: 31,
      regularisationWindowDays: 7,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      lopDeductionMode: 'BASIC',
    })
    mockDb.companyPayRuleVersion.findMany.mockResolvedValue([])
    mockDb.payrollLine.aggregate.mockResolvedValue({
      _sum: {
        gross: new Prisma.Decimal('50000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('50000.00'),
      },
    })
  })

  it('rejects with 409 when concurrent transition causes lock updateMany to match 0 rows', async () => {
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
      payRule: { workingDaysBasis: 'CALENDAR' },
    })

    // Run in LOCKED, ended month (e.g. Oct 2026)
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_1',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('5000.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('45000.00'),
      lines: [],
    })

    // Simulate conditional update failure (another transaction already transitioned)
    mockDb.payrollRun.updateMany.mockResolvedValue({ count: 0 })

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
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/no longer in (DRAFT|LOCKED) status/i)
  })

  it('preserves manual line amounts on recompute at PROCESSED', async () => {
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
      payRule: { workingDaysBasis: 'CALENDAR' },
    })

    const manualLine = {
      id: 'line_manual',
      runId: 'run_2',
      employeeId: 'emp_manual',
      gross: new Prisma.Decimal('100000.00'),
      deductions: new Prisma.Decimal('10000.00'),
      statutory: new Prisma.Decimal('0.00'),
      net: new Prisma.Decimal('90000.00'),
      componentBreakdown: JSON.stringify({ isManual: true, manualNet: '90000.00' }),
    }

    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_2',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('100000.00'),
      totalDeductions: new Prisma.Decimal('10000.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('90000.00'),
      lines: [manualLine],
    })
    mockDb.payrollLine.findMany.mockResolvedValue([manualLine])

    // Lock update succeeds
    mockDb.payrollRun.updateMany.mockResolvedValue({ count: 1 })

    mockDb.payrollLine.aggregate.mockResolvedValue({
      _sum: {
        gross: new Prisma.Decimal('100000.00'),
        deductions: new Prisma.Decimal('10000.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('90000.00'),
      },
    })

    // Employee in scope
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_manual',
        employeeCode: 'EMP_MANUAL',
        user: { name: 'Manual User', email: 'manual@alpha.com' },
        assignments: [{ companyId: 'comp_alpha' }],
        salaryStructures: [],
        salaryRevisions: [],
      },
    ])

    mockDb.payrollRun.update.mockResolvedValue({
      id: 'run_2',
      status: PAYROLL_STATUS.PROCESSED,
      totalGross: new Prisma.Decimal('100000.00'),
      totalDeductions: new Prisma.Decimal('10000.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('90000.00'),
    })

    const req = new Request('http://localhost:3000/api/payroll?runId=run_2', {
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
    const json = await res.json()
    expect(json.data.manualLinesPreserved).toBe(1)
    expect(json.data.manualEmployeeCodes).toEqual(['EMP_MANUAL'])

    expect(mockDb.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          meta: expect.stringContaining('"manualLinesPreserved":1'),
        }),
      })
    )

    // Verify payrollLine.upsert was NOT called for emp_manual (manual line preserved)
    expect(mockDb.payrollLine.upsert).not.toHaveBeenCalled()

    // Verify totalNet retained the manual line's 90,000
    expect(mockDb.payrollRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run_2' },
        data: expect.objectContaining({
          status: PAYROLL_STATUS.PROCESSED,
          totalNet: new Prisma.Decimal('90000.00'),
        }),
      })
    )
  })
})
