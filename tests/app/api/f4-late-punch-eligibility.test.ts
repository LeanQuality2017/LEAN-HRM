import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as resolveLatePunch } from '@/app/api/attendance/late-punches/[id]/resolve/route'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit' }) },
    latePunchQueue: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'lp_1' }),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payrollAdjustment: {
      create: vi.fn(),
    },
    attendance: {
      findUnique: vi.fn(),
    },
    leaveRequest: {
      findFirst: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
    },
    calendarOverride: {
      findUnique: vi.fn(),
    },
    holiday: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
    },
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
    assertCompanyInScope: vi.fn(),
  }
})

describe('F4: Strict Late Punch Eligibility Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin' })

    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchDate: new Date('2026-10-05T00:00:00.000Z'), // Monday
      targetMonth: 10,
      targetYear: 2026,
    })

    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      weeklyOffDays: [0], // Sunday
    })

    mockDb.companyPayRule.findUnique.mockResolvedValue({
      companyId: 'comp_alpha',
      workingDaysBasis: 'CALENDAR',
    })

    mockDb.employee.findUnique.mockResolvedValue({
      id: 'emp_1',
      baseSalary: new Prisma.Decimal('50000.00'),
    })

    mockDb.latePunchQueue.update.mockResolvedValue({ id: 'lp_1', status: 'APPROVED' })
    mockDb.payrollAdjustment.create.mockResolvedValue({ id: 'adj_1' })
  })

  it('rejects approval with 409 if date is covered by an UNPAID approved leave', async () => {
    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)
    mockDb.holiday.findFirst.mockResolvedValue(null)

    // Unpaid approved leave on this date
    mockDb.leaveRequest.findFirst.mockResolvedValue({
      id: 'leave_unpaid',
      employeeId: 'emp_1',
      status: 'APPROVED',
      startDate: new Date('2026-10-05T00:00:00.000Z'),
      endDate: new Date('2026-10-05T00:00:00.000Z'),
      leaveType: { isUnpaid: true },
    })

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', creditDays: 1 }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toContain('approved leave')
  })

  it('rejects approval with 409 if attendance is HALF_DAY', async () => {
    mockDb.attendance.findUnique.mockResolvedValue({
      id: 'att_half',
      employeeId: 'emp_1',
      date: new Date('2026-10-05T00:00:00.000Z'),
      status: 'HALF_DAY',
      isLop: false,
    })
    mockDb.leaveRequest.findFirst.mockResolvedValue(null)
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)
    mockDb.holiday.findFirst.mockResolvedValue(null)

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', creditDays: 1 }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toContain('attendance on this date')
  })

  it('rejects approval with 409 if punchDate is a WEEK_OFF (e.g. Sunday Oct 4, 2026)', async () => {
    // 2026-10-04 was Sunday
    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_sun',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchDate: new Date('2026-10-04T00:00:00.000Z'),
      targetMonth: 10,
      targetYear: 2026,
    })
    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.leaveRequest.findFirst.mockResolvedValue(null)
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)
    mockDb.holiday.findFirst.mockResolvedValue(null)

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_sun/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', creditDays: 1 }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_sun' }) })
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toContain('week-off')
  })

  it('allows approval when attendance status is ABSENT', async () => {
    mockDb.attendance.findUnique.mockResolvedValue({
      id: 'att_absent',
      employeeId: 'emp_1',
      date: new Date('2026-10-05T00:00:00.000Z'),
      status: 'ABSENT',
      isLop: true,
    })
    mockDb.leaveRequest.findFirst.mockResolvedValue(null)
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)
    mockDb.holiday.findFirst.mockResolvedValue(null)

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', creditDays: 1 }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(200)
  })
})
