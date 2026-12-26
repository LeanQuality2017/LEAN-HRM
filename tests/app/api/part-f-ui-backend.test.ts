import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as resolveException, GET as getExceptions } from '@/app/api/payroll/[id]/exceptions/route'
import { POST as revertPayroll } from '@/app/api/payroll/[id]/revert/route'
import { DELETE as deleteOverride, POST as createOverride } from '@/app/api/calendar/overrides/route'
import { POST as resolveLatePunch } from '@/app/api/attendance/late-punches/[id]/resolve/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
}))

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    payrollRun: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    payrollLine: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    payroll: {
      updateMany: vi.fn(),
    },
    payrollAdjustment: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    latePunchQueue: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'lp_1' }),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    attendance: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    leaveRequest: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    holiday: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    companyPayRule: {
      findUnique: vi.fn().mockResolvedValue({ workingDaysBasis: 'CALENDAR', timezone: 'Asia/Kolkata' }),
    },
    calendarOverride: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
      delete: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: AuthContext | null) => {
      currentAuth = ctx
    },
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
    getScopedCompanyIds: vi.fn().mockResolvedValue(['comp_alpha']),
    assertCompanyInScope: vi.fn(),
  }
})

vi.mock('@/lib/attendance/lock', () => ({
  assertAttendanceNotLocked: vi.fn().mockResolvedValue(undefined),
  lockPayrollRunRow: vi.fn(async () => {
    const rows = await mockDb.$queryRaw()
    return Array.isArray(rows) ? rows[0] ?? null : null
  }),
  lockPayrollRunForDate: vi.fn().mockResolvedValue(null),
}))

vi.mock('@/lib/payroll/exceptions', () => ({
  getUnresolvedAttendanceExceptions: vi.fn().mockResolvedValue([
    {
      employeeId: 'emp_1',
      employeeCode: 'ALPHA-001',
      employeeName: 'John Doe',
      date: '2026-10-15',
    },
  ]),
}))

describe('PART F - Minimal UI Endpoints & Backend Support', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.attendance.findFirst.mockResolvedValue(null)
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)
    mockDb.leaveRequest.findFirst.mockResolvedValue(null)
    mockDb.holiday.findFirst.mockResolvedValue(null)
    setAuthContext({
      userId: 'usr_admin',
      role: ROLES.SUPER_ADMIN,
      employeeId: null,
      name: 'Super Admin',
    })
  })

  // F1: Exception resolution support for MARK_LOP, REGULARIZE, REGULARIZE_HALF_DAY
  it('F1: POST /api/payroll/[id]/exceptions resolves REGULARIZE_HALF_DAY', async () => {
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_1',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: 'DRAFT',
    })
    mockDb.$queryRaw.mockResolvedValue([
      {
        id: 'run_1',
        companyId: 'comp_alpha',
        month: 10,
        year: 2026,
        status: 'DRAFT',
      },
    ])

    mockDb.attendance.upsert.mockResolvedValue({
      id: 'att_1',
      employeeId: 'emp_1',
      companyId: 'comp_alpha',
      date: new Date('2026-10-15T00:00:00.000Z'),
      status: 'HALF_DAY',
      isLop: false,
    })

    const req = new Request('http://localhost:3000/api/payroll/run_1/exceptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId: 'emp_1',
        date: '2026-10-15',
        action: 'REGULARIZE_HALF_DAY',
      }),
    })

    const res = await resolveException(req, { params: Promise.resolve({ id: 'run_1' }) })
    expect(res.status).toBe(200)

    expect(mockDb.attendance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          status: 'HALF_DAY',
          isLop: false,
        }),
        create: expect.objectContaining({
          status: 'HALF_DAY',
          isLop: false,
        }),
      })
    )
  })

  it('F1: GET /api/payroll/[id]/exceptions returns unresolved exceptions', async () => {
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_1',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: 'DRAFT',
    })
    mockDb.$queryRaw.mockResolvedValue([
      {
        id: 'run_1',
        companyId: 'comp_alpha',
        month: 10,
        year: 2026,
        status: 'DRAFT',
      },
    ])

    const req = new Request('http://localhost:3000/api/payroll/run_1/exceptions')
    const res = await getExceptions(req, { params: Promise.resolve({ id: 'run_1' }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.count).toBe(1)
    expect(json.data[0].employeeCode).toBe('ALPHA-001')
  })

  // F2: Revert mandatory reason >= 5 characters
  it('F2: POST /api/payroll/[id]/revert rejects reason < 5 chars with 400', async () => {
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_1',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
    })

    const req = new Request('http://localhost:3000/api/payroll/run_1/revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'abc' }),
    })

    const res = await revertPayroll(req, { params: Promise.resolve({ id: 'run_1' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/at least 5 characters/i)
  })

  // F3: Calendar overrides DELETE and POST
  it('F3: DELETE /api/calendar/overrides deletes override by id', async () => {
    mockDb.calendarOverride.findUnique.mockResolvedValue({
      id: 'cov_1',
      companyId: 'comp_alpha',
      date: new Date('2026-10-15T00:00:00.000Z'),
      type: 'HOLIDAY',
    })

    const req = new Request('http://localhost:3000/api/calendar/overrides?id=cov_1', {
      method: 'DELETE',
    })

    const res = await deleteOverride(req)
    expect(res.status).toBe(200)
    expect(mockDb.calendarOverride.delete).toHaveBeenCalledWith({
      where: { id: 'cov_1' },
    })
  })

  // F4: Late punch resolution with creditDays selector
  it('F4: POST /api/attendance/late-punches/[id]/resolve with creditDays: 0.5 succeeds', async () => {
    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      targetMonth: 10,
      targetYear: 2026,
      punchDate: new Date('2026-10-15T09:00:00.000Z'),
    })

    mockDb.latePunchQueue.update.mockResolvedValue({
      id: 'lp_1',
      status: 'APPROVED',
    })

    mockDb.payrollAdjustment.create.mockResolvedValue({
      id: 'adj_1',
      creditDays: new Prisma.Decimal('0.5'),
    })

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'APPROVE',
        creditDays: 0.5,
      }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
  })
})
