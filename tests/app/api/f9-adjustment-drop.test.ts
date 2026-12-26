import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DELETE as dropAdjustment } from '@/app/api/payroll/adjustments/[id]/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db: any = {
    payrollAdjustment: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'adj_1', status: 'DROPPED' }),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    latePunchQueue: {
      update: vi.fn(),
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

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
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

describe('F9: Adjustment Drop Mandatory Reason & Soft Drop', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_admin' })

    mockDb.payrollAdjustment.findUnique.mockResolvedValue({
      id: 'adj_1',
      companyId: 'comp_alpha',
      employeeId: 'emp_1',
      status: 'PENDING',
      sourceLatePunchId: 'lp_1',
      appliedRunId: null,
      appliedRun: null,
    })
    mockDb.payrollAdjustment.update.mockResolvedValue({ id: 'adj_1', status: 'DROPPED' })
    mockDb.latePunchQueue.update.mockResolvedValue({ id: 'lp_1', status: 'DROPPED' })
  })

  it('rejects DELETE without reason with 400', async () => {
    const req = new Request('http://localhost:3000/api/payroll/adjustments/adj_1', {
      method: 'DELETE',
    })

    const res = await dropAdjustment(req, { params: Promise.resolve({ id: 'adj_1' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/reason.*required/i)
  })

  it('rejects DELETE with reason shorter than 3 characters with 400', async () => {
    const req = new Request('http://localhost:3000/api/payroll/adjustments/adj_1', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'no' }),
    })

    const res = await dropAdjustment(req, { params: Promise.resolve({ id: 'adj_1' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/reason.*3 characters/i)
  })

  it('drops adjustment and updates linked late punch when valid reason is provided in body', async () => {
    const req = new Request('http://localhost:3000/api/payroll/adjustments/adj_1', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Duplicate adjustment created by mistake' }),
    })

    const res = await dropAdjustment(req, { params: Promise.resolve({ id: 'adj_1' }) })
    expect(res.status).toBe(200)

    expect(mockDb.payrollAdjustment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'adj_1', status: 'PENDING' }),
        data: expect.objectContaining({ status: 'DROPPED', appliedRunId: null }),
      })
    )

    expect(mockDb.latePunchQueue.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'lp_1' },
        data: expect.objectContaining({ status: 'DROPPED' }),
      })
    )

    expect(mockDb.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'ADJUSTMENT_DROP',
          meta: expect.stringContaining('Duplicate adjustment created by mistake'),
        }),
      })
    )
  })

  it('drops adjustment when valid reason is provided in query param', async () => {
    const req = new Request('http://localhost:3000/api/payroll/adjustments/adj_1?reason=Employee%20request%20cancelled', {
      method: 'DELETE',
    })

    const res = await dropAdjustment(req, { params: Promise.resolve({ id: 'adj_1' }) })
    expect(res.status).toBe(200)
  })
})
