import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ROLES, LEAVE_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db = {
    company: {
      findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Kolkata' }),
    },
    payrollRun: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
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
      update: vi.fn(),
      create: vi.fn(),
    },
    leaveType: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'lt_1',
        name: 'Casual Leave',
        companyId: 'comp_1',
        isUnpaid: false,
      }),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    calendarOverride: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    holiday: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendance: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    notification: { create: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_id' }) },
    employeeCompanyAssignment: { findMany: vi.fn() },
    userCompanyScope: { findMany: vi.fn().mockResolvedValue([{ companyId: 'comp_1' }]) },
    $transaction: vi.fn(async (cb: any) => cb(db)),
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([]),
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
  }
})

describe('FIX 1.2: Leave double-approval race condition', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
  })

  it('rejects concurrent second approval with 409 Already processed and increments balance only once', async () => {
    const { PATCH } = await import('@/app/api/leaves/[id]/route')
    setAuthContext({ userId: 'usr_admin', role: ROLES.COMPANY_ADMIN, employeeId: 'emp_admin', name: 'Admin' })

    const initialLeave = {
      id: 'leave_race_1',
      employeeId: 'emp_1',
      leaveTypeId: 'lt_1',
      startDate: new Date('2026-12-01'),
      endDate: new Date('2026-12-02'),
      deductibleDays: 2,
      status: LEAVE_STATUS.PENDING,
      employee: {
        userId: 'usr_emp_1',
        managerId: 'emp_admin',
        assignments: [{ companyId: 'comp_1' }],
        user: { name: 'Emp 1', email: 'emp1@test.com' },
      },
      leaveType: { name: 'Casual Leave', isUnpaid: false, companyId: 'comp_1' },
    }

    mockDb.leaveRequest.findUnique.mockResolvedValue(initialLeave)
    mockDb.leaveBalance.findUnique.mockResolvedValue({
      id: 'bal_1',
      employeeId: 'emp_1',
      leaveTypeId: 'lt_1',
      year: 2026,
      credited: new Prisma.Decimal('10.00'),
      carriedForward: new Prisma.Decimal('0.00'),
      used: new Prisma.Decimal('0.00'),
    })
    mockDb.leaveRequest.findMany.mockResolvedValue([])
    mockDb.employeeCompanyAssignment.findMany.mockResolvedValue([
      { id: 'asgn_1', employeeId: 'emp_1', companyId: 'comp_1', isPrimary: true },
    ])
    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.attendance.create.mockResolvedValue({ id: 'att_1' })

    // Simulate conditional update: first caller gets count: 1, second caller gets count: 0
    let callCount = 0
    mockDb.leaveRequest.updateMany.mockImplementation(async () => {
      callCount++
      return { count: callCount === 1 ? 1 : 0 }
    })

    const makeReq = () =>
      new Request('http://localhost:3001/api/leaves/leave_race_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: LEAVE_STATUS.APPROVED }),
      })

    const [res1, res2] = await Promise.all([
      PATCH(makeReq(), { params: Promise.resolve({ id: 'leave_race_1' }) }),
      PATCH(makeReq(), { params: Promise.resolve({ id: 'leave_race_1' }) }),
    ])

    const json1 = await res1.json()
    const json2 = await res2.json()

    // One must succeed (200), and the concurrent one must be rejected with 409 "Already processed"
    const statuses = [res1.status, res2.status].sort()
    expect(statuses).toEqual([200, 409])

    const errors = [json1.error, json2.error].filter(Boolean)
    expect(errors).toContain('Already processed')

    // Leave balance must only have been updated ONCE via atomic executeRaw
    expect(mockDb.$executeRaw).toHaveBeenCalledTimes(1)
  })
})
