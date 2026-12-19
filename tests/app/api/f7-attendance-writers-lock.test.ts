import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as resolveException } from '@/app/api/payroll/[id]/exceptions/route'
import { PATCH as reviewRegularisation } from '@/app/api/attendance/regularisation/[id]/route'
import { POST as punchAttendance, PATCH as patchAttendance } from '@/app/api/attendance/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
}))

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    payrollRun: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    payroll: {
      findFirst: vi.fn(),
    },
    company: {
      findUnique: vi.fn().mockResolvedValue({ id: 'comp_alpha', timezone: 'Asia/Kolkata' }),
    },
    companyPayRule: {
      findUnique: vi.fn().mockResolvedValue({ companyId: 'comp_alpha', timezone: 'Asia/Kolkata' }),
    },
    employee: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    attendance: {
      findUnique: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
    },
    attendanceRegularisation: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    holiday: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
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
    requireAuth: vi.fn(async () => getAuthContext()),
    getScopedCompanyIds: vi.fn(async () => null),
    assertCompanyInScope: vi.fn(),
  }
})

vi.mock('@/lib/attendance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/attendance')>()
  return {
    ...actual,
    resolveAttendanceCompanyId: vi.fn().mockResolvedValue('comp_alpha'),
    resolveShiftForDate: vi.fn().mockResolvedValue({
      shift: { id: 'shift_1', name: 'General', startTime: '09:00', endTime: '18:00', graceMinutes: 15, halfDayMinutes: 240, workHours: 8 },
    }),
    classifyDay: vi.fn().mockReturnValue({
      status: 'PRESENT',
      lateMinutes: { toNumber: () => 0 },
      earlyExitMinutes: { toNumber: () => 0 },
      otHours: { mul: () => ({ toNumber: () => 0 }) },
      isLop: false,
    }),
  }
})

describe('F7: Shared Lock Guard Inside Transaction Across All Attendance Writers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin' })

    // Month 10/2026 is locked in PROCESSED
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_locked',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
    })
    mockDb.$queryRaw.mockResolvedValue([
      {
        id: 'run_locked',
        companyId: 'comp_alpha',
        month: 10,
        year: 2026,
        status: PAYROLL_STATUS.PROCESSED,
      },
    ])
  })

  it('rejects POST /api/payroll/[id]/exceptions with 409 inside transaction when month is locked', async () => {
    const req = new Request('http://localhost:3000/api/payroll/run_locked/exceptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId: 'emp_1',
        date: '2026-10-15',
        action: 'MARK_LOP',
      }),
    })

    const res = await resolveException(req, { params: Promise.resolve({ id: 'run_locked' }) })
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/Attendance locked/i)
  })

  it('rejects PATCH /api/attendance/regularisation/[id] with 409 inside transaction when month is locked', async () => {
    mockDb.attendanceRegularisation.findUnique.mockResolvedValue({
      id: 'reg_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_user',
      date: new Date('2026-10-15T00:00:00.000Z'),
      status: 'PENDING',
      requestedCheckIn: new Date('2026-10-15T09:00:00.000Z'),
      requestedCheckOut: new Date('2026-10-15T18:00:00.000Z'),
      employee: {
        id: 'emp_user',
        employeeCode: 'EMP_U',
        managerId: 'emp_admin',
        userId: 'u_user',
        user: { id: 'u_user', role: ROLES.EMPLOYEE },
      },
    })

    const req = new Request('http://localhost:3000/api/attendance/regularisation/reg_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'APPROVE',
      }),
    })

    const res = await reviewRegularisation(req, { params: Promise.resolve({ id: 'reg_1' }) })
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/Attendance locked/i)
  })
})
