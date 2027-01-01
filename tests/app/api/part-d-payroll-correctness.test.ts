import { describe, it, expect, vi, beforeEach } from 'vitest'
import { computeLop } from '@/lib/payroll/attendance'
import { getUnresolvedAttendanceExceptions, detectPayrollExceptions } from '@/lib/payroll/exceptions'
import { POST as createPayroll, PATCH as patchPayroll } from '@/app/api/payroll/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    company: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
    },
    payrollRun: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn(),
    },
    payrollLine: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
      aggregate: vi.fn(),
    },
    payroll: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    attendance: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    attendanceSummary: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    leaveRequest: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    payrollAdjustment: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    holiday: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    calendarOverride: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
    },
    notification: {
      create: vi.fn(),
    },
    user: {
      count: vi.fn().mockResolvedValue(1),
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
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'u_super',
            role: ctx.role || ROLES.SUPER_ADMIN,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : null,
            name: ctx.name || 'Super Admin',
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
    assertCompanyInScope: vi.fn(),
    verifySuperadminStepUp: vi.fn(async () => ({ id: 'u_super', role: ROLES.SUPER_ADMIN })),
  }
})

describe('PART D - Payroll Correctness (Recompute, Proration, Exceptions)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_super' })
    mockDb.payrollLine.aggregate.mockResolvedValue({
      _sum: {
        gross: new Prisma.Decimal('60000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('60000.00'),
      },
    })
    mockDb.payrollAdjustment.findMany.mockResolvedValue([])
    mockDb.payrollLine.findMany.mockResolvedValue([])
    mockDb.attendanceSummary.findMany.mockResolvedValue([])
    mockDb.payroll.findMany.mockResolvedValue([])
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      id: 'cpr_1',
      companyId: 'comp_alpha',
      workingDaysBasis: 'CALENDAR',
    })
  })

  // D2: Exception detector: mid-month joiner and mid-month leaver
  it('D2: detectPayrollExceptions does not flag missing days before join date for mid-month joiner', async () => {
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0], // Sunday off
    })
    mockDb.holiday.findMany.mockResolvedValue([])
    mockDb.calendarOverride.findMany.mockResolvedValue([])

    // Employee joined on Oct 15, 2026
    const empJoiner = {
      id: 'emp_mid_joiner',
      joinedAt: new Date('2026-10-15T00:00:00.000Z'),
    }

    // Has attendance for all working days from Oct 15 to Oct 31
    const octDatesAfter15: string[] = []
    for (let day = 15; day <= 31; day++) {
      octDatesAfter15.push(`2026-10-${String(day).padStart(2, '0')}`)
    }

    mockDb.attendance.findMany.mockResolvedValue(
      octDatesAfter15.map((d) => ({
        employeeId: 'emp_mid_joiner',
        date: new Date(`${d}T00:00:00.000Z`),
        status: 'PRESENT',
      }))
    )
    mockDb.leaveRequest.findMany.mockResolvedValue([])

    const exceptions = await detectPayrollExceptions('comp_alpha', 10, 2026, mockDb, [empJoiner])
    // Must NOT flag any working days before Oct 15
    expect(exceptions).toEqual([])
  })

  it('D2: detectPayrollExceptions does not flag missing days after exit date for mid-month leaver', async () => {
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0], // Sunday off
    })
    mockDb.holiday.findMany.mockResolvedValue([])
    mockDb.calendarOverride.findMany.mockResolvedValue([])

    // Employee exited on Oct 10, 2026
    const empLeaver = {
      id: 'emp_mid_leaver',
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      exitDate: new Date('2026-10-10T00:00:00.000Z'),
    }

    // Has attendance for working days up to Oct 10
    const octDatesUpTo10: string[] = []
    for (let day = 1; day <= 10; day++) {
      octDatesUpTo10.push(`2026-10-${String(day).padStart(2, '0')}`)
    }

    mockDb.attendance.findMany.mockResolvedValue(
      octDatesUpTo10.map((d) => ({
        employeeId: 'emp_mid_leaver',
        date: new Date(`${d}T00:00:00.000Z`),
        status: 'PRESENT',
      }))
    )
    mockDb.leaveRequest.findMany.mockResolvedValue([])

    const exceptions = await detectPayrollExceptions('comp_alpha', 10, 2026, mockDb, [empLeaver])
    // Must NOT flag any working days after Oct 10
    expect(exceptions).toEqual([])
  })

  // D3: Proration modes (CALENDAR, FIXED_26, FIXED_30) without totalWorkingDays override
  it('D3: computeLop proration modes obey PayRule.workingDaysBasis, not working-day counts', () => {
    // October 2026 has 31 calendar days. Suppose calendar has 26 working days.
    // CALENDAR mode: totalMonthDays must be 31
    const resCalendar = computeLop(
      { lopDays: 1 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, totalWorkingDays: 26 } as any
    )
    expect(resCalendar.totalMonthDays.toString()).toBe('31')
    expect(resCalendar.lopDays.toString()).toBe('1')
    expect(resCalendar.paidDays.toString()).toBe('30')
    expect(resCalendar.lopDivisor.toString()).toBe('31')

    // FIXED_26 mode: totalMonthDays must be 26
    const resFixed26 = computeLop(
      { lopDays: 1 },
      { workingDaysBasis: 'FIXED_26' },
      { month: 10, year: 2026, totalWorkingDays: 22 } as any
    )
    expect(resFixed26.totalMonthDays.toString()).toBe('26')
    expect(resFixed26.lopDays.toString()).toBe('1')
    expect(resFixed26.paidDays.toString()).toBe('25')
    expect(resFixed26.lopDivisor.toString()).toBe('26')

    // FIXED_30 mode: totalMonthDays must be 30
    const resFixed30 = computeLop(
      { lopDays: 1 },
      { workingDaysBasis: 'FIXED_30' },
      { month: 10, year: 2026, totalWorkingDays: 22 } as any
    )
    expect(resFixed30.totalMonthDays.toString()).toBe('30')
    expect(resFixed30.lopDays.toString()).toBe('1')
    expect(resFixed30.paidDays.toString()).toBe('29')
    expect(resFixed30.lopDivisor.toString()).toBe('30')

    // Regression with commit 442627d: full attendance (0 LOP) -> prorationFactor === 1.00
    const fullCalendar = computeLop({ lopDays: 0 }, { workingDaysBasis: 'CALENDAR' }, { month: 10, year: 2026 })
    expect(fullCalendar.prorationFactor.toString()).toBe('1')
  })

  // D4: Net pay cannot be negative: collection of errors as a list
  it('D4: POST /api/payroll collects negative net pay errors in a list and blocks run', async () => {
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
    })
    mockDb.company.findFirst.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
    })
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      workingDaysBasis: 'CALENDAR',
    })
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.payrollRun.create.mockResolvedValue({ id: 'run_neg' })
    mockDb.holiday.findMany.mockResolvedValue([])
    mockDb.calendarOverride.findMany.mockResolvedValue([])

    // Employee whose deductions exceed gross (e.g. gross 10000, fixed deduction 15000)
    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_neg',
        employeeCode: 'EMP-NEG',
        userId: 'u_neg',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01'),
        assignments: [{ companyId: 'comp_alpha', isActive: true, joinedAt: new Date('2025-01-01'), endedAt: null }],
        user: { name: 'Negative Net', email: 'neg@alpha.com' },
        baseSalary: new Prisma.Decimal('10000.00'),
        salaryStructures: [
          {
            effectiveFrom: new Date('2025-01-01'),
            gross: new Prisma.Decimal('10000.00'),
            components: [
              { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('10000.00') },
              { name: 'LOAN_DEDUCTION', type: 'DEDUCTION', amount: new Prisma.Decimal('15000.00') },
            ],
          },
        ],
        salaryRevisions: [],
        statutoryProfile: { tdsRegime: 'NEW' },
      },
    ])

    const req = new Request('http://localhost:3000/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'comp_alpha',
        month: 10,
        year: 2026,
      }),
    })

    const res = await createPayroll(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/negative net/i)
    expect(Array.isArray(json.errors)).toBe(true)
    expect(json.errors.length).toBeGreaterThan(0)
    expect(json.errors[0].employeeId).toBe('emp_neg')
  })

  // D1: Phase 08B.3 — Transition to PROCESSED blocks silent drift if inputs changed after locking
  it('D1: PATCH /api/payroll to PROCESSED returns 409 when recomputed values drift from locked PayrollLine', async () => {
    const lockedLines = [
      {
        id: 'line_1',
        employeeId: 'emp_1',
        gross: new Prisma.Decimal('50000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        tds: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('50000.00'),
        daysPaid: new Prisma.Decimal('31.00'),
        lopDays: new Prisma.Decimal('0.00'),
      },
    ]
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_oct_recompute',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
      lines: lockedLines,
    })
    mockDb.payrollLine.findMany.mockResolvedValue(lockedLines)

    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
      payRule: { workingDaysBasis: 'CALENDAR' },
    })

    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_1',
        employeeCode: 'EMP-001',
        userId: 'u_emp_1',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01'),
        assignments: [{ companyId: 'comp_alpha', isActive: true, joinedAt: new Date('2025-01-01'), endedAt: null }],
        user: { name: 'Worker', email: 'worker@alpha.com' },
        baseSalary: new Prisma.Decimal('60000.00'),
        salaryStructures: [
          {
            effectiveFrom: new Date('2025-01-01'),
            gross: new Prisma.Decimal('60000.00'),
            components: [
              { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('60000.00') },
            ],
          },
        ],
        salaryRevisions: [],
        statutoryProfile: { tdsRegime: 'NEW' },
      },
    ])

    // Attendance has 31 days with 0 LOP
    const octDates: string[] = []
    for (let d = 1; d <= 31; d++) octDates.push(`2026-10-${String(d).padStart(2, '0')}`)
    mockDb.attendance.findMany.mockResolvedValue(
      octDates.map((d) => ({
        employeeId: 'emp_1',
        date: new Date(`${d}T00:00:00.000Z`),
        status: 'PRESENT',
        isLop: false,
      }))
    )
    mockDb.leaveRequest.findMany.mockResolvedValue([])

    const req = new Request('http://localhost:3000/api/payroll?runId=run_oct_recompute', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PROCESSED,
        email: 'admin@alpha.com',
        password: 'pass',
      }),
    })

    const res = await patchPayroll(req)
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/Locked payroll inputs changed after locking/i)
    expect(mockDb.payrollLine.upsert).not.toHaveBeenCalled()
  })
})
