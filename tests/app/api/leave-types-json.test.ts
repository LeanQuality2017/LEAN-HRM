import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST as createLeaveType } from '@/app/api/leave-types/route'
import { PATCH as updateLeaveType } from '@/app/api/leave-types/[id]/route'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db: Record<string, unknown> = {
    company: { findUnique: vi.fn() },
    leaveType: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_1' }) },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(db)),
  }
  return {
    mockDb: db as {
      company: { findUnique: ReturnType<typeof vi.fn> }
      leaveType: {
        findUnique: ReturnType<typeof vi.fn>
        create: ReturnType<typeof vi.fn>
        update: ReturnType<typeof vi.fn>
      }
      auditLog: { create: ReturnType<typeof vi.fn> }
    },
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'u_sa',
            role: ctx.role || ROLES.SUPER_ADMIN,
            employeeId: null,
            name: 'Super Admin',
          } as AuthContext)
        : null
    },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (allowedRoles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (allowedRoles?.length && !allowedRoles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn(async () => null),
  }
})

describe('/api/leave-types JSON body handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext({ role: ROLES.SUPER_ADMIN, userId: 'u_sa' })
  })

  it('PATCH /api/leave-types/[id] returns 400 Invalid JSON body on empty body instead of 500', async () => {
    mockDb.leaveType.findUnique.mockResolvedValueOnce({
      id: 'lt_1',
      companyId: 'comp_1',
      name: 'Casual Leave',
      daysPerYear: 12,
      isUnpaid: false,
      isActive: true,
      isCarryForwardEligible: false,
      isEncashable: false,
    })

    const req = new Request('http://localhost:3002/api/leave-types/lt_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '',
    })

    const res = await updateLeaveType(req, { params: Promise.resolve({ id: 'lt_1' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Invalid JSON body')
  })

  it('PATCH /api/leave-types/[id] returns 400 Invalid JSON body on malformed JSON', async () => {
    mockDb.leaveType.findUnique.mockResolvedValueOnce({
      id: 'lt_1',
      companyId: 'comp_1',
      name: 'Casual Leave',
      daysPerYear: 12,
      isUnpaid: false,
      isActive: true,
      isCarryForwardEligible: false,
      isEncashable: false,
    })

    const req = new Request('http://localhost:3002/api/leave-types/lt_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json',
    })

    const res = await updateLeaveType(req, { params: Promise.resolve({ id: 'lt_1' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Invalid JSON body')
  })

  it('POST /api/leave-types returns 400 Invalid JSON body on empty body', async () => {
    const req = new Request('http://localhost:3002/api/leave-types', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '',
    })

    const res = await createLeaveType(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Invalid JSON body')
  })

  it('PATCH /api/leave-types/[id] succeeds (200) on valid JSON body', async () => {
    mockDb.leaveType.findUnique.mockResolvedValueOnce({
      id: 'lt_1',
      companyId: 'comp_1',
      name: 'Casual Leave',
      daysPerYear: 12,
      isUnpaid: false,
      isActive: true,
      isCarryForwardEligible: false,
      isEncashable: false,
    })
    mockDb.leaveType.update.mockResolvedValueOnce({
      id: 'lt_1',
      companyId: 'comp_1',
      name: 'Casual Leave',
      daysPerYear: 12,
      isUnpaid: false,
      isActive: false,
      isCarryForwardEligible: false,
      isEncashable: false,
    })

    const req = new Request('http://localhost:3002/api/leave-types/lt_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    })

    const res = await updateLeaveType(req, { params: Promise.resolve({ id: 'lt_1' }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.data.isActive).toBe(false)
  })
})
