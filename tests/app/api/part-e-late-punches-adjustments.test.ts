import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as resolveLatePunch } from '@/app/api/attendance/late-punches/[id]/resolve/route'
import { POST as revertPayroll } from '@/app/api/payroll/[id]/revert/route'
import { DELETE as dropAdjustment } from '@/app/api/payroll/adjustments/[id]/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
}))

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    latePunchQueue: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    payrollAdjustment: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'adj_1', status: 'DROPPED' }),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    attendance: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    leaveRequest: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    holiday: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    calendarOverride: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    payrollRun: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payrollLine: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    payroll: {
      updateMany: vi.fn(),
    },
    company: {
      findUnique: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'aud_1' }),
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

describe('PART E - Late Punch Queue & Payroll Adjustments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_super' })
  })

  // E2: creditDays validation: accepts only 0.5 or 1; rejects body.amount and invalid creditDays
  it('E2: POST resolve rejects body.amount with 400', async () => {
    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchDate: new Date('2026-10-05T00:00:00.000Z'),
      targetMonth: 10,
      targetYear: 2026,
    })

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'APPROVE',
        creditDays: 1,
        amount: 2000, // Explicit amount must be rejected
      }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/amount/i)
  })

  it('E2: POST resolve rejects invalid creditDays (e.g. 0.25) with 400', async () => {
    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchDate: new Date('2026-10-05T00:00:00.000Z'),
      targetMonth: 10,
      targetYear: 2026,
    })

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'APPROVE',
        creditDays: 0.25,
      }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/creditDays/i)
  })

  // E2: Already credited check: 409 if employee was already PRESENT on punchDate
  it('E2: POST resolve rejects with 409 Date already credited if employee already earned credit on that date', async () => {
    mockDb.latePunchQueue.findUnique.mockResolvedValue({
      id: 'lp_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      punchDate: new Date('2026-10-05T00:00:00.000Z'),
      targetMonth: 10,
      targetYear: 2026,
    })

    // Employee already has PRESENT attendance record on 2026-10-05
    mockDb.attendance.findUnique.mockResolvedValue({
      id: 'att_1',
      employeeId: 'emp_1',
      date: new Date('2026-10-05T00:00:00.000Z'),
      status: 'PRESENT',
      isLop: false,
    })

    const req = new Request('http://localhost:3000/api/attendance/late-punches/lp_1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'APPROVE',
        creditDays: 1,
      }),
    })

    const res = await resolveLatePunch(req, { params: Promise.resolve({ id: 'lp_1' }) })
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/Date already credited/i)
  })

  // E4: Revert releases adjustments back to PENDING (appliedRunId = null)
  it('E4: POST /api/payroll/[id]/revert releases applied PayrollAdjustments back to PENDING', async () => {
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_proc_1',
      companyId: 'comp_alpha',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
    })
    mockDb.payrollRun.update.mockResolvedValue({
      id: 'run_proc_1',
      status: PAYROLL_STATUS.DRAFT,
    })

    const req = new Request('http://localhost:3000/api/payroll/run_proc_1/revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason: 'Incorrect attendance numbers received from site',
      }),
    })

    const res = await revertPayroll(req, { params: Promise.resolve({ id: 'run_proc_1' }) })
    expect(res.status).toBe(200)

    // Verify payrollAdjustment.updateMany was called to release adjustments back to PENDING
    expect(mockDb.payrollAdjustment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          appliedRunId: 'run_proc_1',
        }),
        data: expect.objectContaining({
          status: 'PENDING',
          appliedRunId: null,
        }),
      })
    )
  })

  // E3: Only SUPER_ADMIN and COMPANY_ADMIN can DROP an adjustment while target run is DRAFT
  it('E3: DELETE /api/payroll/adjustments/[id] drops an adjustment when target run is DRAFT', async () => {
    mockDb.payrollAdjustment.findUnique.mockResolvedValue({
      id: 'adj_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      appliedRunId: 'run_draft_1',
      appliedRun: {
        id: 'run_draft_1',
        status: PAYROLL_STATUS.DRAFT,
      },
    })

    const req = new Request('http://localhost:3000/api/payroll/adjustments/adj_1?reason=Test%20drop', {
      method: 'DELETE',
    })

    const res = await dropAdjustment(req, { params: Promise.resolve({ id: 'adj_1' }) })
    expect(res.status).toBe(200)

    expect(mockDb.payrollAdjustment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'adj_1', status: 'PENDING' }),
        data: expect.objectContaining({
          status: 'DROPPED',
        }),
      })
    )
  })
})
