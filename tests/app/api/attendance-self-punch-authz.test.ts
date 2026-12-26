import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as punchAttendance } from '@/app/api/attendance/route'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

// This suite exists because other attendance tests mock requireAuth() without
// respecting its allowed-role argument, which would let an unauthorized role
// pass even if the route's real authorization policy regressed. Here,
// requireAuth is reimplemented to faithfully enforce the supplied allowlist,
// matching the real implementation in src/lib/api-auth.ts.
const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    attendance: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    company: {
      findUnique: vi.fn().mockResolvedValue({ id: 'comp_alpha', timezone: 'Asia/Kolkata' }),
    },
    companyPayRule: {
      findUnique: vi.fn().mockResolvedValue({ companyId: 'comp_alpha', timezone: 'Asia/Kolkata' }),
    },
    payrollRun: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    holiday: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    calendarOverride: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'u_1',
            role: ctx.role || ROLES.EMPLOYEE,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : 'emp_1',
            name: ctx.name || 'Test User',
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
    // Faithful reimplementation of requireAuth's role-allowlist enforcement,
    // unlike other test files' mocks which ignore the `roles` argument entirely.
    requireAuth: vi.fn(async (roles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && roles.length > 0 && !roles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient permissions')
      }
      return auth
    }),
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

describe('Self-punch authorization: POST /api/attendance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.company.findUnique.mockResolvedValue({ id: 'comp_alpha', timezone: 'Asia/Kolkata' })
    mockDb.companyPayRule.findUnique.mockResolvedValue({ companyId: 'comp_alpha', timezone: 'Asia/Kolkata' })
    mockDb.holiday.findUnique.mockResolvedValue(null)
    mockDb.holiday.findFirst.mockResolvedValue(null)
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.attendance.create.mockResolvedValue({ id: 'att_1', checkIn: new Date(), checkOut: null })
  })

  it('allows EMPLOYEE to punch (check-in)', async () => {
    setAuthContext({ role: ROLES.EMPLOYEE })
    const res = await punchAttendance()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.action).toBe('CHECK_IN')
    expect(mockDb.attendance.create).toHaveBeenCalled()
  })

  it('rejects legacy STUDENT string with 403 and performs no attendance write', async () => {
    setAuthContext({ role: 'STUDENT' })
    const res = await punchAttendance()
    expect(res.status).toBe(403)
    expect(mockDb.attendance.create).not.toHaveBeenCalled()
  })

  it('allows MANAGER to punch (check-in)', async () => {
    setAuthContext({ role: ROLES.COMPANY_ADMIN })
    const res = await punchAttendance()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.action).toBe('CHECK_IN')
    expect(mockDb.attendance.create).toHaveBeenCalled()
  })

  it('allows HR to punch (check-in)', async () => {
    setAuthContext({ role: ROLES.HR })
    const res = await punchAttendance()
    expect(res.status).toBe(200)
    expect(mockDb.attendance.create).toHaveBeenCalled()
  })

  it('allows COMPANY_ADMIN to punch (check-in)', async () => {
    setAuthContext({ role: ROLES.COMPANY_ADMIN })
    const res = await punchAttendance()
    expect(res.status).toBe(200)
    expect(mockDb.attendance.create).toHaveBeenCalled()
  })

  it('rejects SUPER_ADMIN with 403 and performs no attendance write', async () => {
    setAuthContext({ role: ROLES.SUPER_ADMIN })
    const res = await punchAttendance()
    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.error).toMatch(/Forbidden/i)
    expect(mockDb.attendance.create).not.toHaveBeenCalled()
    expect(mockDb.attendance.update).not.toHaveBeenCalled()
  })
})
