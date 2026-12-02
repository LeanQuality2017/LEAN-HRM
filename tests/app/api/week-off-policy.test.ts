import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { GET, PATCH } from '@/app/api/calendar/week-off/route'

const { mockDb, getAuthContext, setAuthContext, getScopedIds, setScopedIds } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let scopedCompanyIds: string[] | null = null

  interface TransactionCallback<T> {
    (tx: typeof db): Promise<T>
  }

  const db = {
    company: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(async <T>(cb: TransactionCallback<T>): Promise<T> => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'user_1',
            role: ctx.role || ROLES.SUPER_ADMIN,
            employeeId: ctx.employeeId ?? null,
            name: ctx.name || 'Test User',
          } as AuthContext)
        : null
    },
    getScopedIds: () => scopedCompanyIds,
    setScopedIds: (ids: string[] | null) => {
      scopedCompanyIds = ids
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
      if (allowedRoles && !allowedRoles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient permissions')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn(async () => getScopedIds()),
  }
})

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn().mockResolvedValue({ id: 'audit_1' }),
}))

describe('/api/calendar/week-off', () => {
  const lqs = {
    id: 'comp_lqs',
    code: 'LQS',
    name: 'LeanQuality Solutions India Pvt. Ltd.',
    type: 'NORMAL',
    timezone: 'Asia/Kolkata',
    weeklyOffDays: [0],
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  }
  const lke = {
    id: 'comp_lke',
    code: 'LKE',
    name: 'Lean K (KEI) Services (I) Pvt. Ltd.',
    type: 'NORMAL',
    timezone: 'Asia/Kolkata',
    weeklyOffDays: [0],
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  }
  const ybw = {
    id: 'comp_ybw',
    code: 'YBW',
    name: 'Ybroworlld Placement Institute',
    type: 'INSTITUTE',
    timezone: 'Asia/Kolkata',
    weeklyOffDays: [0],
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
    setScopedIds(null)
  })

  it('returns 401 when unauthenticated on GET and PATCH', async () => {
    const getRes = await GET(new Request('http://localhost/api/calendar/week-off'))
    expect(getRes.status).toBe(401)

    const patchRes = await PATCH(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: 'comp_lqs', weeklyOffDays: [0] }),
      })
    )
    expect(patchRes.status).toBe(401)
  })

  it('allows HR scoped GET via UserCompanyScope and forbids HR PATCH with 403', async () => {
    setAuthContext({ userId: 'hr_lqs', role: ROLES.HR })
    setScopedIds(['comp_lqs'])
    mockDb.company.findMany.mockResolvedValue([lqs])

    const getRes = await GET(new Request('http://localhost/api/calendar/week-off'))
    expect(getRes.status).toBe(200)
    const getJson = (await getRes.json()) as { ok: boolean; data: typeof lqs[] }
    expect(getJson.data).toHaveLength(1)
    expect(getJson.data[0].code).toBe('LQS')
    expect(mockDb.company.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['comp_lqs'] } },
      })
    )

    const patchRes = await PATCH(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: 'comp_lqs', weeklyOffDays: [0, 6] }),
      })
    )
    expect(patchRes.status).toBe(403)
    expect(mockDb.company.update).not.toHaveBeenCalled()
  })

  it('allows scoped COMPANY_ADMIN PATCH inside $transaction with audit log and blocks out-of-scope with 403', async () => {
    setAuthContext({ userId: 'ca_1', role: ROLES.COMPANY_ADMIN })
    setScopedIds(['comp_lqs', 'comp_lke'])

    mockDb.company.findUnique.mockResolvedValue(lqs)
    mockDb.company.update.mockResolvedValue({ ...lqs, weeklyOffDays: [0, 6] })

    const okRes = await PATCH(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: 'comp_lqs', weeklyOffDays: [6, 0] }),
      })
    )
    expect(okRes.status).toBe(200)
    const okJson = (await okRes.json()) as { ok: boolean; data: { weeklyOffDays: number[] } }
    expect(okJson.data.weeklyOffDays).toEqual([0, 6])
    expect(mockDb.$transaction).toHaveBeenCalledTimes(1)
    expect(mockDb.company.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'comp_lqs' },
        data: { weeklyOffDays: [0, 6] },
      })
    )

    const { logAudit } = await import('@/lib/audit')
    expect(logAudit).toHaveBeenCalledWith(
      expect.anything(),
      'ca_1',
      AUDIT_ACTIONS.COMPANY_WEEK_OFF_UPDATE,
      'Company',
      'comp_lqs',
      expect.objectContaining({
        companyCode: 'LQS',
        oldWeeklyOffDays: [0],
        newWeeklyOffDays: [0, 6],
      })
    )

    const forbiddenRes = await PATCH(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: 'comp_ybw', weeklyOffDays: [0, 6] }),
      })
    )
    expect(forbiddenRes.status).toBe(403)
  })

  it('allows SUPER_ADMIN to view and update LQS, LKE, and YBW', async () => {
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN })
    setScopedIds(null)
    mockDb.company.findMany.mockResolvedValue([lqs, lke, ybw])

    const getRes = await GET(new Request('http://localhost/api/calendar/week-off'))
    expect(getRes.status).toBe(200)
    const getJson = (await getRes.json()) as { ok: boolean; data: typeof lqs[] }
    expect(getJson.data.map((c) => c.code)).toEqual(['LQS', 'LKE', 'YBW'])

    mockDb.company.findUnique.mockResolvedValueOnce(ybw)
    mockDb.company.update.mockResolvedValueOnce({ ...ybw, weeklyOffDays: [0, 6] })

    const patchRes = await PATCH(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: 'comp_ybw', weeklyOffDays: [0, 6] }),
      })
    )
    expect(patchRes.status).toBe(200)
  })

  it('returns 400 for empty array, all 7 days, duplicate days, and malformed JSON', async () => {
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN })
    setScopedIds(null)

    const cases = [
      JSON.stringify({ companyId: 'comp_lqs', weeklyOffDays: [] }),
      JSON.stringify({ companyId: 'comp_lqs', weeklyOffDays: [0, 1, 2, 3, 4, 5, 6] }),
      JSON.stringify({ companyId: 'comp_lqs', weeklyOffDays: [0, 0] }),
      '{bad-json',
    ]

    for (const rawBody of cases) {
      const res = await PATCH(
        new Request('http://localhost/api/calendar/week-off', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: rawBody,
        })
      )
      expect(res.status).toBe(400)
    }
    expect(mockDb.company.update).not.toHaveBeenCalled()
  })

  it('returns 404 when company does not exist', async () => {
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN })
    setScopedIds(null)
    mockDb.company.findUnique.mockResolvedValue(null)

    const getRes = await GET(new Request('http://localhost/api/calendar/week-off?companyId=missing_co'))
    expect(getRes.status).toBe(404)

    const patchRes = await PATCH(
      new Request('http://localhost/api/calendar/week-off', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: 'missing_co', weeklyOffDays: [0] }),
      })
    )
    expect(patchRes.status).toBe(404)
  })
})
