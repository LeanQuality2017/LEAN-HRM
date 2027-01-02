import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { ROLES, LEAVE_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { PATCH as updateLeave } from '@/app/api/leaves/[id]/route'
import { POST as syncAttendance } from '@/app/api/attendance/sync/route'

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
      findFirst: vi.fn(),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    employee: {
      findUnique: vi.fn(),
    },
    leaveEncashmentRequest: { groupBy: vi.fn().mockResolvedValue([]) },
    leaveBalance: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    leaveRequest: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    attendance: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    shift: {
      findFirst: vi.fn(),
    },
    employeeShiftAssignment: {
      findFirst: vi.fn(),
    },
    employeeCompanyAssignment: {
      findMany: vi.fn().mockResolvedValue([{ companyId: 'comp_1', isPrimary: true }]),
    },
    userCompanyScope: {
      findMany: vi.fn().mockResolvedValue([{ companyId: 'comp_1' }]),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'u_super' }),
    },
    latePunchQueue: {
      upsert: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'u_super' }]),
    notification: {
      create: vi.fn(),
    },
    calendarOverride: {
      findFirst: vi.fn(),
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    holiday: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    leaveType: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'lt_1',
        name: 'Paid Leave',
        companyId: 'comp_1',
        isUnpaid: false,
      }),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }
  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: AuthContext | null) => { currentAuth = ctx },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      return auth
    }),
    getScopedCompanyIds: vi.fn().mockResolvedValue(null),
  }
})

describe('H4: Attendance/Leave Dates Normalization to UTC Midnight in Company Timezone', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({
      userId: 'u_admin',
      role: ROLES.SUPER_ADMIN,
      employeeId: null,
      name: 'Super Admin',
    })
    process.env.BIOMETRIC_API_KEY = 'test_secret_key'
  })

  it('leave approval generates attendance row with exact UTC midnight 00:00:00.000Z', async () => {
    setAuthContext({
      userId: 'u_ca',
      role: ROLES.COMPANY_ADMIN,
      employeeId: null,
      name: 'Company Admin',
    })
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
    })
    mockDb.payrollRun.findFirst.mockResolvedValue(null) // Not locked

    // L01: 1 March 2026 is a Sunday, so the owner has configured it as a working day.
    mockDb.calendarOverride.findMany.mockResolvedValue([
      {
        companyId: 'comp_1',
        date: new Date('2026-03-01T00:00:00.000Z'),
        type: 'WORKING_DAY',
      },
    ])

    mockDb.leaveRequest.findUnique.mockResolvedValue({
      id: 'leave_1',
      status: LEAVE_STATUS.PENDING,
      startDate: new Date('2026-03-01T00:00:00.000Z'),
      endDate: new Date('2026-03-01T00:00:00.000Z'),
      deductibleDays: new Prisma.Decimal(1),
      employeeId: 'emp_1',
      leaveTypeId: 'lt_1',
      employee: {
        id: 'emp_1',
        assignments: [{ companyId: 'comp_1', isPrimary: true }],
        user: { name: 'User 1', email: 'u1@test.com' },
      },
      leaveType: {
        name: 'Paid Leave',
        isUnpaid: false,
        companyId: 'comp_1',
      },
    })

    mockDb.leaveBalance.findUnique.mockResolvedValue({
      id: 'lb_1',
      credited: new Prisma.Decimal(12),
      carriedForward: new Prisma.Decimal(0),
      used: new Prisma.Decimal(0),
    })

    mockDb.attendance.findUnique.mockResolvedValue(null) // No existing row
    mockDb.attendance.create.mockResolvedValue({ id: 'att_1' })

    const req = new Request('http://localhost:3000/api/leaves/leave_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: LEAVE_STATUS.APPROVED }),
    })

    const res = await updateLeave(req, { params: Promise.resolve({ id: 'leave_1' }) })
    expect(res.status).toBe(200)

    expect(mockDb.attendance.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          date: new Date('2026-03-01T00:00:00.000Z'),
        }),
      })
    )

    const createdCall = mockDb.attendance.create.mock.calls[0][0]
    const createdDate: Date = createdCall.data.date
    expect(createdDate.toISOString()).toBe('2026-03-01T00:00:00.000Z')
    expect(createdDate.getUTCHours()).toBe(0)
    expect(createdDate.getUTCMinutes()).toBe(0)
    expect(createdDate.getUTCSeconds()).toBe(0)
    expect(createdDate.getUTCMilliseconds()).toBe(0)
  })

  it('punch at 00:30 IST on 1 March 2026 (19:00 UTC 28 Feb) lands on 1 March in Attendance and LatePunchQueue (NOT 28 Feb)', async () => {
    mockDb.employee.findUnique.mockResolvedValue({
      id: 'emp_punch',
      employeeCode: 'EMP-PUNCH',
      assignments: [{ companyId: 'comp_1', isPrimary: true }],
    })

    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0],
    })

    mockDb.companyPayRule.findUnique.mockResolvedValue({
      companyId: 'comp_1',
      timezone: 'Asia/Kolkata',
    })

    mockDb.shift.findFirst.mockResolvedValue({
      id: 'shift_gen',
      companyId: 'comp_1',
      name: 'General Shift',
      startTime: '09:00',
      endTime: '18:00',
    })
    mockDb.employeeShiftAssignment.findFirst.mockResolvedValue(null)
    mockDb.calendarOverride.findFirst.mockResolvedValue(null)
    mockDb.holiday.findFirst.mockResolvedValue(null)

    // Case A: Unlocked month -> lands in Attendance on 1 March 2026
    mockDb.payrollRun.findFirst.mockResolvedValue(null) // Unlocked
    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.attendance.create.mockResolvedValue({ id: 'att_punch' })

    const punchPayload = {
      punches: [
        {
          employeeCode: 'EMP-PUNCH',
          date: '2026-03-01',
          checkIn: '2026-02-28T19:00:00.000Z', // 00:30 IST on 1 March 2026
          companyId: 'comp_1',
        },
      ],
    }

    const reqA = new Request('http://localhost:3000/api/attendance/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'test_secret_key',
      },
      body: JSON.stringify(punchPayload),
    })

    const resA = await syncAttendance(reqA)
    expect(resA.status).toBe(200)

    expect(mockDb.attendance.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          date: new Date('2026-03-01T00:00:00.000Z'),
        }),
      })
    )
    const attDate: Date = mockDb.attendance.create.mock.calls[0][0].data.date
    expect(attDate.toISOString()).toBe('2026-03-01T00:00:00.000Z')

    // Case B: Locked month -> lands in LatePunchQueue on 1 March 2026
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_locked_march',
      status: 'PROCESSED',
      month: 3,
      year: 2026,
    })

    const reqB = new Request('http://localhost:3000/api/attendance/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'test_secret_key',
      },
      body: JSON.stringify(punchPayload),
    })

    const resB = await syncAttendance(reqB)
    expect(resB.status).toBe(200)

    expect(mockDb.latePunchQueue.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          punchDate: new Date('2026-03-01T00:00:00.000Z'),
        }),
      })
    )
    const queueDate: Date = mockDb.latePunchQueue.upsert.mock.calls[0][0].create.punchDate
    expect(queueDate.toISOString()).toBe('2026-03-01T00:00:00.000Z')
  })
})
