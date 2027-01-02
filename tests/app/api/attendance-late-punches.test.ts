import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db: any = {
    latePunchQueue: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'lp_1' }),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn(),
    },
    payrollAdjustment: {
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    calendarOverride: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null) },
    holiday: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
    company: { findFirst: vi.fn(), findUnique: vi.fn() },
    employee: { findMany: vi.fn(), findUnique: vi.fn() },
    payrollRun: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    payrollLine: { create: vi.fn(), createMany: vi.fn().mockResolvedValue({ count: 0 }), findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
    companyPayRule: { findUnique: vi.fn(), create: vi.fn() },
    attendance: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null) },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
    attendanceSummary: { upsert: vi.fn(), findMany: vi.fn().mockResolvedValue([]), createMany: vi.fn().mockResolvedValue({ count: 0 }), update: vi.fn() },
    payroll: { upsert: vi.fn(), findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null), create: vi.fn(), createMany: vi.fn().mockResolvedValue({ count: 0 }), update: vi.fn() },
    notification: { create: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_id' }) },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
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
  }
})
vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: vi.fn().mockReturnValue(true),
  isInstituteEnabled: vi.fn().mockReturnValue(true),
}))
vi.mock('@/lib/payroll/exceptions', () => ({
  getUnresolvedAttendanceExceptions: vi.fn().mockResolvedValue([]),
}))

describe('2.5 Late Biometric Punch Queue & Payroll Adjustments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0],
    })
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      id: 'cpr_1',
      companyId: 'comp_1',
      workingDaysBasis: 'CALENDAR',
    })
  })

  it('2.5 (a) GET /api/attendance/late-punches blocks unauthorized roles with 403', async () => {
    setAuthContext({
      userId: 'emp_user',
      role: ROLES.EMPLOYEE,
      name: 'Employee',
      employeeId: 'emp_1',
    })

    const { GET } = await import('@/app/api/attendance/late-punches/route')
    const req = new Request('http://localhost/api/attendance/late-punches')
    const res = await GET(req)
    expect(res.status).toBe(403)
  })

  it('2.5 (b) GET /api/attendance/late-punches returns queued punches for HR', async () => {
    setAuthContext({
      userId: 'hr_user',
      role: ROLES.HR,
      name: 'HR User',
      employeeId: null,
    })

    mockDb.latePunchQueue.count.mockResolvedValue(1)
    mockDb.latePunchQueue.findMany.mockResolvedValue([
      {
        id: 'lp_1',
        companyId: 'comp_1',
        employeeId: 'emp_1',
        punchTime: new Date('2026-10-15T09:00:00Z'),
        status: 'PENDING',
        targetMonth: 10,
        targetYear: 2026,
      },
    ])

    const { GET } = await import('@/app/api/attendance/late-punches/route')
    const req = new Request('http://localhost/api/attendance/late-punches')
    const res = await GET(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.data).toHaveLength(1)
    expect(json.data[0].id).toBe('lp_1')
  })

  it('2.5 (c) POST resolve rejects without reason with 400', async () => {
    setAuthContext({
      userId: 'hr_user',
      role: ROLES.HR,
      name: 'HR User',
      employeeId: null,
    })

    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_1',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchTime: new Date('2026-10-15T09:00:00Z'),
      targetMonth: 10,
      targetYear: 2026,
      employee: { id: 'emp_1', baseSalary: new Prisma.Decimal('50000.00') },
    })

    const { POST } = await import('@/app/api/attendance/late-punches/[id]/resolve/route')
    const req = new Request('http://localhost/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REJECT' }),
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toContain('Reason is required')
  })

  it('2.5 (d) POST resolve REJECT updates queue item to REJECTED', async () => {
    setAuthContext({
      userId: 'hr_user',
      role: ROLES.HR,
      name: 'HR User',
      employeeId: null,
    })

    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_1',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchTime: new Date('2026-10-15T09:00:00Z'),
      targetMonth: 10,
      targetYear: 2026,
      employee: { id: 'emp_1', baseSalary: new Prisma.Decimal('50000.00') },
    })

    mockDb.latePunchQueue.update.mockResolvedValue({
      id: 'lp_1',
      status: 'REJECTED',
      rejectReason: 'Not valid punch',
    })

    const { POST } = await import('@/app/api/attendance/late-punches/[id]/resolve/route')
    const req = new Request('http://localhost/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REJECT', reason: 'Not valid punch' }),
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(mockDb.latePunchQueue.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'lp_1', companyId: 'comp_1', employeeId: 'emp_1', status: 'PENDING' },
        data: expect.objectContaining({
          status: 'REJECTED',
          rejectReason: 'Not valid punch',
          resolvedById: 'hr_user',
        }),
      })
    )
  })

  it('2.5 (e) POST resolve APPROVE marks queue APPLIED and creates PayrollAdjustment', async () => {
    setAuthContext({
      userId: 'hr_user',
      role: ROLES.HR,
      name: 'HR User',
      employeeId: null,
    })

    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_1',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchTime: new Date('2026-10-15T09:00:00Z'),
      targetMonth: 10,
      targetYear: 2026,
      employee: { id: 'emp_1', baseSalary: new Prisma.Decimal('50000.00') },
    })

    mockDb.latePunchQueue.update.mockResolvedValue({
      id: 'lp_1',
      status: 'APPLIED',
    })
    mockDb.payrollAdjustment.create.mockResolvedValue({
      id: 'adj_1',
      companyId: 'comp_1',
      employeeId: 'emp_1',
      amount: new Prisma.Decimal('2000.00'),
      type: 'ADDITION',
      status: 'PENDING',
      targetMonth: 11,
      targetYear: 2026,
    })

    const { POST } = await import('@/app/api/attendance/late-punches/[id]/resolve/route')
    const req = new Request('http://localhost/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', creditDays: 1 }),
    })
    const res = await POST(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)

    expect(mockDb.latePunchQueue.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'lp_1', companyId: 'comp_1', employeeId: 'emp_1', status: 'PENDING' },
        data: expect.objectContaining({
          status: 'APPROVED',
          resolvedById: 'hr_user',
        }),
      })
    )
    expect(mockDb.payrollAdjustment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'comp_1',
          employeeId: 'emp_1',
          type: 'ADDITION',
          status: 'PENDING',
          targetMonth: 11,
          targetYear: 2026,
        }),
      })
    )
  })

  it('2.5 (f) POST /api/payroll ingests pending PayrollAdjustment and marks it APPLIED', async () => {
    setAuthContext({
      userId: 'admin_1',
      role: ROLES.COMPANY_ADMIN,
      name: 'Admin 1',
      employeeId: null,
    })

    mockDb.company.findFirst.mockResolvedValue({ id: 'comp_1' })
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      companyId: 'comp_1',
      workingDaysBasis: 'CALENDAR',
      standardDays: 30,
      otMultiplier: new Prisma.Decimal('1.5'),
      pfRate: new Prisma.Decimal('0.12'),
      ptAmount: new Prisma.Decimal('200.00'),
    })

    mockDb.employee.findMany.mockResolvedValue([
      {
        id: 'emp_1',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00Z'),
        exitDate: null,
        assignments: [{ companyId: 'comp_1', isActive: true, endedAt: null }],
        salaryStructures: [],
        salaryRevisions: [],
        employeeCode: 'EMP001',
        userId: 'user_1',
        departmentId: 'dept_1',
        baseSalary: new Prisma.Decimal('30000.00'),
        statutoryProfile: {
          tdsRegime: 'NEW',
          pfApplicable: false,
          esiApplicable: false,
          ptState: null,
          declarations: null,
        },
        user: { name: 'Test Employee', email: 'test@example.com' },
      },
    ])

    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.payrollRun.create.mockResolvedValue({ id: 'run_1' })
    mockDb.payrollRun.update.mockResolvedValue({ id: 'run_1' })

    // Provide a pending adjustment of ₹2,500.00
    mockDb.payrollAdjustment.findMany.mockResolvedValue([
      {
        id: 'adj_1',
        companyId: 'comp_1',
        employeeId: 'emp_1',
        amount: new Prisma.Decimal('2500.00'),
        type: 'ADDITION',
        reason: 'Late punch credit',
        status: 'PENDING',
        targetMonth: 10,
        targetYear: 2026,
      },
    ])

    const { POST } = await import('@/app/api/payroll/route')
    const req = new Request('http://localhost/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId: 'comp_1', month: 10, year: 2026 }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)

    // Verify PayrollLine.createMany was called with the employee's payroll line
    expect(mockDb.payrollLine.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            runId: 'run_1',
            employeeId: 'emp_1',
          }),
        ]),
      })
    )

    // Verify adjustment status was updated to APPLIED
    expect(mockDb.payrollAdjustment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['adj_1'] }, status: 'PENDING' },
        data: expect.objectContaining({
          status: 'APPLIED',
          appliedRunId: 'run_1',
        }),
      })
    )
  })
})
