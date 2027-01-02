import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as resolveLatePunch } from '@/app/api/attendance/late-punches/[id]/resolve/route'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    company: {
      findUnique: vi.fn().mockResolvedValue({ id: 'c1', timezone: 'Asia/Kolkata', weeklyOffDays: [0] }),
    },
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
    holiday: {
      findFirst: vi.fn(),
    },
    calendarOverride: {
      findUnique: vi.fn(),
    },
    companyPayRule: {
      findUnique: vi.fn(),
    },
    employee: {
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

describe('F3: Late Punch Credit Calculation at Approval Time', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin' })
  })

  it('calculates amount = creditDays * perDayRate using original punch month salary and payRule at approval', async () => {
    // Punch happened on Oct 5, 2026 (targetMonth: 10, targetYear: 2026 - 31 days in Oct)
    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchDate: new Date('2026-10-05T00:00:00.000Z'),
      targetMonth: 10,
      targetYear: 2026,
    })

    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.leaveRequest.findFirst.mockResolvedValue(null)
    mockDb.holiday.findFirst.mockResolvedValue(null)
    mockDb.calendarOverride.findUnique.mockResolvedValue(null)

    // PayRule: CALENDAR basis (31 days in Oct 2026), GROSS deduction mode
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      companyId: 'comp_alpha',
      workingDaysBasis: 'CALENDAR',
      lopDeductionMode: 'GROSS',
    })

    // Employee salary: 62000 baseSalary -> perDayRate = 62000 / 31 = 2000.00
    mockDb.employee.findUnique.mockResolvedValue({
      id: 'emp_1',
      baseSalary: new Prisma.Decimal('62000.00'),
      salaryStructures: [],
      salaryRevisions: [],
    })

    mockDb.latePunchQueue.update.mockResolvedValue({ id: 'lp_1', status: 'APPROVED' })
    mockDb.payrollAdjustment.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'adj_1', ...data }))

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'APPROVE',
        creditDays: 1,
      }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(200)

    expect(mockDb.payrollAdjustment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          creditDays: new Prisma.Decimal('1'),
          amount: new Prisma.Decimal('2000.00'),
          targetMonth: 11,
          targetYear: 2026,
        }),
      })
    )
  })
})

