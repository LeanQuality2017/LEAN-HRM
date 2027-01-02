import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as createPayroll, PATCH as patchPayroll } from '@/app/api/payroll/route'
import { PATCH as updateLeave } from '@/app/api/leaves/[id]/route'
import { POST as createHoliday } from '@/app/api/holidays/route'
import { PATCH as updateHoliday, DELETE as deleteHoliday } from '@/app/api/holidays/[id]/route'
import { POST as postOverride, DELETE as deleteOverride } from '@/app/api/calendar/overrides/route'
import { ROLES, PAYROLL_STATUS, LEAVE_STATUS, ATTENDANCE_STATUS, AUDIT_ACTIONS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    company: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    payrollRun: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    payroll: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    employeeCompanyAssignment: {
      findMany: vi.fn(),
    },
    leaveRequest: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    leaveEncashmentRequest: { groupBy: vi.fn().mockResolvedValue([]) },
    leaveBalance: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    attendance: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    holiday: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    calendarOverride: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
      delete: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
    },
    notification: {
      create: vi.fn(),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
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

describe('PART C - Month Rule, Lock Coverage, Calendar Governance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_super' })
    mockDb.leaveRequest.findMany.mockResolvedValue([])
  })

  // C1: Payroll create and process for month M allowed only when M has fully ended in company timezone
  it('C1: rejects payroll create for month that has not yet ended with 400 Month not yet ended', async () => {
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
    })
    mockDb.company.findFirst.mockResolvedValue({
      id: 'comp_alpha',
      timezone: 'Asia/Kolkata',
    })

    const now = new Date()
    const currentMonth = now.getUTCMonth() + 1
    const currentYear = now.getUTCFullYear()

    const req = new Request('http://localhost:3000/api/payroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'comp_alpha',
        month: currentMonth,
        year: currentYear,
      }),
    })

    const res = await createPayroll(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/Month not yet ended/i)
  })

  // C2: Leave approve: dates in locked month -> 409
  it('C2: rejects leave approval when target month is locked by PROCESSED payroll with 409', async () => {
    mockDb.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave_1',
      employeeId: 'emp_1',
      leaveTypeId: 'lt_1',
      deductibleDays: 2,
      startDate: new Date('2026-10-10T00:00:00.000Z'),
      endDate: new Date('2026-10-11T00:00:00.000Z'),
      status: LEAVE_STATUS.PENDING,
      leaveType: { companyId: 'comp_alpha', isPaid: true },
      employee: {
        userId: 'u_emp_1',
        assignments: [{ companyId: 'comp_alpha', isPrimary: true }],
      },
    })

    mockDb.employeeCompanyAssignment.findMany.mockResolvedValue([
      { companyId: 'comp_alpha', isPrimary: true },
    ])

    // Locked month October 2026
    setAuthContext({ role: ROLES.COMPANY_ADMIN, userId: 'u_ca' })
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_oct',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
    })
    mockDb.leaveRequest.updateMany.mockResolvedValue({ count: 1 })

    const req = new Request('http://localhost:3000/api/leaves/leave_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: LEAVE_STATUS.APPROVED,
      }),
    })

    const res = await updateLeave(req, { params: Promise.resolve({ id: 'leave_1' }) })
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/locked/i)
  })

  // C3: Leave cancel/reject of an APPROVED leave must remove the LEAVE attendance rows in same transaction if month not locked
  it('C3: leave reject of APPROVED leave removes LEAVE attendance rows', async () => {
    setAuthContext({ role: ROLES.COMPANY_ADMIN, userId: 'u_ca' })
    mockDb.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave_2',
      employeeId: 'emp_1',
      leaveTypeId: 'lt_1',
      deductibleDays: 1,
      startDate: new Date('2026-09-15T00:00:00.000Z'),
      endDate: new Date('2026-09-15T00:00:00.000Z'),
      status: LEAVE_STATUS.APPROVED,
      leaveType: { companyId: 'comp_alpha', isPaid: true },
      employee: {
        userId: 'u_emp_1',
        assignments: [{ companyId: 'comp_alpha', isPrimary: true }],
      },
    })

    mockDb.employeeCompanyAssignment.findMany.mockResolvedValue([
      { companyId: 'comp_alpha', isPrimary: true },
    ])

    // Unlocked month
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.leaveRequest.updateMany.mockResolvedValue({ count: 1 })

    const req = new Request('http://localhost:3000/api/leaves/leave_2', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: LEAVE_STATUS.REJECTED,
      }),
    })

    const res = await updateLeave(req, { params: Promise.resolve({ id: 'leave_2' }) })
    expect(res.status).toBe(200)

    expect(mockDb.attendance.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: 'emp_1',
          status: ATTENDANCE_STATUS.LEAVE,
          checkIn: null,
          checkOut: null,
        }),
      })
    )
  })

  // C4: Holidays create/edit/delete: SUPER_ADMIN only, blocked in locked month
  it('C4: rejects HR attempting to create holiday with 403', async () => {
    setAuthContext({ role: ROLES.HR, userId: 'u_hr' })

    const req = new Request('http://localhost:3000/api/holidays', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'comp_alpha',
        name: 'New Year',
        date: '2027-01-01',
      }),
    })

    const res = await createHoliday(req)
    expect(res.status).toBe(403)
  })

  // C5: CalendarOverride add DELETE (SUPER_ADMIN only, blocked in locked month)
  it('C5: DELETE /api/calendar/overrides deletes override and logs audit', async () => {
    mockDb.calendarOverride.findUnique.mockResolvedValue({
      id: 'ov_1',
      companyId: 'comp_alpha',
      date: new Date('2026-09-01T00:00:00.000Z'),
      type: 'WORKING_DAY',
    })
    mockDb.payrollRun.findUnique.mockResolvedValue(null)

    const req = new Request('http://localhost:3000/api/calendar/overrides?companyId=comp_alpha&date=2026-09-01', {
      method: 'DELETE',
    })

    const res = await deleteOverride(req)
    expect(res.status).toBe(200)

    expect(mockDb.calendarOverride.delete).toHaveBeenCalled()
    expect(mockDb.auditLog.create).toHaveBeenCalled()
  })
})
