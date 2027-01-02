import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db = {
    company: { findUnique: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn(), count: vi.fn() },
    employee: { findMany: vi.fn(), findUnique: vi.fn() },
    payroll: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn(), groupBy: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    payrollRun: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }), count: vi.fn() },
    payrollLine: {
      create: vi.fn(),
      findMany: vi.fn(),
      aggregate: vi.fn(),
    },
    attendance: { findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() },
    leaveRequest: { findMany: vi.fn() },
    calendarOverride: { findMany: vi.fn(), findUnique: vi.fn() },
    holiday: { findMany: vi.fn(), findFirst: vi.fn() },
    companyPayRule: { findUnique: vi.fn() },
    attendanceSummary: { upsert: vi.fn(), create: vi.fn() },
    payrollAdjustment: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() },
    latePunchQueue: { updateMany: vi.fn() },
    notification: { create: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_id' }) },
    $queryRaw: vi.fn().mockResolvedValue([]),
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

describe('2.3 Payroll LOP & Missing-Day Exceptions (Spec 4.d)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    const mockPayRule = {
      id: 'cpr_1',
      companyId: 'comp_1',
      workingDaysBasis: 'CALENDAR',
    }
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0], // Sundays off
      payRule: mockPayRule,
    })
    mockDb.companyPayRule.findUnique.mockResolvedValue(mockPayRule)
    mockDb.calendarOverride.findMany.mockResolvedValue([])
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)
    mockDb.holiday.findMany.mockResolvedValue([])
    mockDb.holiday.findFirst.mockResolvedValue(null)
    mockDb.payrollLine.findMany.mockResolvedValue([])
    mockDb.payrollLine.aggregate.mockResolvedValue({
      _sum: {
        gross: new Prisma.Decimal('50000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('50000.00'),
      },
    })
  })

  it('hard blocks transition to PROCESSED with 400 when an employee has a missing attendance day', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')

    // Run in LOCKED status for Oct 2026
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_lock_1',
      companyId: 'comp_1',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
      lines: [],
    })

    // 1 active employee
    mockDb.employee.findMany.mockResolvedValue([{ id: 'emp_1' }])

    // Attendance only covers up to 2026-10-02, but working days continue past that without record or leave
    mockDb.attendance.findMany.mockResolvedValue([
      { employeeId: 'emp_1', date: new Date('2026-10-02T00:00:00.000Z'), status: 'PRESENT' },
    ])
    mockDb.leaveRequest.findMany.mockResolvedValue([])

    const req = new Request('http://localhost:3001/api/payroll?runId=run_lock_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PROCESSED,
        email: 'admin@alpha.com',
        password: 'pass',
      }),
    })

    const res = await PATCH(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.ok).toBe(false)
    expect(json.error).toMatch(/unresolved attendance exceptions/i)
    expect(Array.isArray(json.exceptions)).toBe(true)
    expect(json.exceptions.length).toBeGreaterThan(0)
    expect(json.exceptions[0].type).toBe('MISSING_ATTENDANCE')
  })

  it('POST /api/payroll/[id]/exceptions with MARK_LOP creates LOP attendance record', async () => {
    const { POST } = await import('@/app/api/payroll/[id]/exceptions/route')

    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_lock_1',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
    })
    mockDb.$queryRaw.mockResolvedValue([
      {
        id: 'run_lock_1',
        companyId: 'comp_1',
        month: 11,
        year: 2026,
        status: PAYROLL_STATUS.LOCKED,
      },
    ])

    mockDb.attendance.upsert.mockResolvedValue({
      id: 'att_lop_1',
      employeeId: 'emp_1',
      companyId: 'comp_1',
      date: new Date('2026-11-03T00:00:00.000Z'),
      status: 'ABSENT',
      isLop: true,
    })

    const req = new Request('http://localhost:3001/api/payroll/run_lock_1/exceptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId: 'emp_1',
        date: '2026-11-03',
        action: 'MARK_LOP',
        reason: 'Unexcused Absence',
      }),
    })

    const res = await POST(req, { params: Promise.resolve({ id: 'run_lock_1' }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(mockDb.attendance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.anything(),
        create: expect.objectContaining({
          status: 'ABSENT',
          isLop: true,
        }),
      })
    )
  })

  it('allows transition to PROCESSED once all working days have attendance or approved leave', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')

    const existingRun = {
      id: 'run_lock_clean',
      companyId: 'comp_1',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
      lines: [],
    }
    mockDb.payrollRun.findUnique.mockResolvedValue(existingRun)
    mockDb.employee.findMany.mockResolvedValue([{ id: 'emp_1' }])

    // Generate attendances for every working date in October
    const octDates: string[] = []
    for (let d = 1; d <= 31; d++) {
      octDates.push(`2026-10-${String(d).padStart(2, '0')}`)
    }

    mockDb.attendance.findMany.mockResolvedValue(
      octDates.map((d) => ({
        employeeId: 'emp_1',
        date: new Date(`${d}T00:00:00.000Z`),
        status: d === '2026-10-05' ? 'ABSENT' : 'PRESENT', // 1 day LOP
        isLop: d === '2026-10-05',
      }))
    )
    mockDb.leaveRequest.findMany.mockResolvedValue([])

    mockDb.payrollRun.update.mockResolvedValue({
      ...existingRun,
      status: PAYROLL_STATUS.PROCESSED,
      processedAt: new Date(),
    })

    const req = new Request('http://localhost:3001/api/payroll?runId=run_lock_clean', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PROCESSED,
        email: 'admin@alpha.com',
        password: 'pass',
      }),
    })

    const res = await PATCH(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.data.status).toBe(PAYROLL_STATUS.PROCESSED)
  })

  it('calculates exact LOP deduction based on total working days in month', async () => {
    const { computeLop } = await import('@/lib/payroll/attendance')

    // 25 total working days in month, 1 day LOP
    const result = computeLop(
      { lopDays: 1 },
      { workingDaysBasis: 'CALENDAR' },
      {
        month: 11,
        year: 2026,
        totalWorkingDays: 25,
      }
    )

    expect(result.totalMonthDays.toString()).toBe('30')
    expect(result.lopDays.toString()).toBe('1')
    expect(result.paidDays.toString()).toBe('29')
    // prorationFactor = 29 / 30
    expect(result.prorationFactor.toString()).toBe('0.96666666666666666667')

    // Base salary 30,000 * (29/30) = 29,000. Exact deduction = 1,000.
    const salary = new Prisma.Decimal('30000.00')
    const proratedSalary = salary.mul(result.prorationFactor).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    const lopDeduction = salary.sub(proratedSalary)

    expect(proratedSalary.toString()).toBe('29000')
    expect(lopDeduction.toString()).toBe('1000')
  })
})
