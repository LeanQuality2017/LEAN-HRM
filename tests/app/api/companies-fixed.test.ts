import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as companiesRoute from '@/app/api/companies/route'
import { ROLES } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const INITIAL_COMPANIES = [
  { id: 'comp_alpha', name: 'Alpha Technologies', code: 'ALPHA', isActive: true },
  { id: 'comp_beta', name: 'Beta Solutions', code: 'BETA', isActive: true },
  { id: 'comp_ybw', name: 'Ybroworlld Placement Institute', code: 'YBW', isActive: true },
]

const { mockDb, getAuthContext, setAuthContext, resetCompanyStore } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let store = [
    { id: 'comp_alpha', name: 'Alpha Technologies', code: 'ALPHA', isActive: true },
    { id: 'comp_beta', name: 'Beta Solutions', code: 'BETA', isActive: true },
    { id: 'comp_ybw', name: 'Ybroworlld Placement Institute', code: 'YBW', isActive: true },
  ]

  const db = {
    company: {
      findMany: vi.fn(async (args?: { where?: { id?: { in?: string[] } } }) => {
        const ids = args?.where?.id?.in
        return ids ? store.filter((c) => ids.includes(c.id)) : [...store]
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        return store.find((c) => c.id === where.id) ?? null
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { isActive: boolean } }) => {
        const idx = store.findIndex((c) => c.id === where.id)
        if (idx === -1) throw Object.assign(new Error('Record not found'), { code: 'P2025' })
        store[idx] = { ...store[idx], isActive: data.isActive }
        return store[idx]
      }),
    },
    userCompanyScope: {
      findMany: vi.fn(),
    },
    employeeCompanyAssignment: {
      findMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(async () => ({ id: 'audit_1' })),
    },
    $transaction: vi.fn(async <T>(cb: (tx: typeof db) => Promise<T>): Promise<T> => cb(db)),
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId ?? 'u_1',
            role: ctx.role ?? ROLES.SUPER_ADMIN,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : null,
            name: ctx.name ?? 'Test User',
          } as AuthContext)
        : null
    },
    resetCompanyStore: () => {
      store = [
        { id: 'comp_alpha', name: 'Alpha Technologies', code: 'ALPHA', isActive: true },
        { id: 'comp_beta', name: 'Beta Solutions', code: 'BETA', isActive: true },
        { id: 'comp_ybw', name: 'Ybroworlld Placement Institute', code: 'YBW', isActive: true },
      ]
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

describe('Fixed 3-company group policy (/api/companies)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetCompanyStore()
    setAuthContext(null)
  })

  it('GET /api/companies returns all companies for SUPER_ADMIN', async () => {
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN })

    const res = await companiesRoute.GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.data).toHaveLength(3)
    expect(mockDb.company.findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: { createdAt: 'asc' },
    })
  })

  it('GET /api/companies returns only scoped companies for HR', async () => {
    setAuthContext({ userId: 'hr_1', role: ROLES.HR })
    mockDb.userCompanyScope.findMany.mockResolvedValue([{ companyId: 'comp_alpha' }])

    const res = await companiesRoute.GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.data).toEqual([INITIAL_COMPANIES[0]])
    expect(mockDb.company.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['comp_alpha'] } },
      orderBy: { createdAt: 'asc' },
    })
  })

  it('POST /api/companies is removed (405 Method Not Allowed)', () => {
    const handler = (companiesRoute as Record<string, unknown>).POST
    expect(handler).toBeUndefined()
    const status = typeof handler === 'function' ? 200 : 405
    expect(status).toBe(405)
  })

  it('PATCH /api/companies?id= with { isActive: false } as SUPER_ADMIN returns 200 and flips row', async () => {
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN })
    const req = new Request('http://localhost/api/companies?id=comp_alpha', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    })

    const res = await companiesRoute.PATCH(req)
    const body = await res.json()
    const reread = await mockDb.company.findUnique({ where: { id: 'comp_alpha' } })

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.data.isActive).toBe(false)
    expect(reread?.isActive).toBe(false)
  })

  it('PATCH /api/companies?id= with { isActive: true } as SUPER_ADMIN returns 200 and flips row back', async () => {
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN })
    await companiesRoute.PATCH(
      new Request('http://localhost/api/companies?id=comp_alpha', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })
    )

    const res = await companiesRoute.PATCH(
      new Request('http://localhost/api/companies?id=comp_alpha', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: true }),
      })
    )
    const body = await res.json()
    const reread = await mockDb.company.findUnique({ where: { id: 'comp_alpha' } })

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.data.isActive).toBe(true)
    expect(reread?.isActive).toBe(true)
  })

  it('PATCH /api/companies?id= as HR returns 403', async () => {
    setAuthContext({ userId: 'hr_1', role: ROLES.HR })
    const req = new Request('http://localhost/api/companies?id=comp_alpha', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    })

    const res = await companiesRoute.PATCH(req)
    expect(res.status).toBe(403)
    expect(mockDb.company.update).not.toHaveBeenCalled()
  })

  it('PATCH /api/companies?id= with { name: "x" } returns 400 (cannot edit company fields)', async () => {
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN })
    const req = new Request('http://localhost/api/companies?id=comp_alpha', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x' }),
    })

    const res = await companiesRoute.PATCH(req)
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toBe('Only isActive can be changed')
    expect(mockDb.company.update).not.toHaveBeenCalled()
  })

  it('POST /api/companies/<id>/delete route is deleted (404 Not Found)', () => {
    const deleteRoutePath = path.resolve(
      process.cwd(),
      'src',
      'app',
      'api',
      'companies',
      '[id]',
      'delete',
      'route.ts'
    )
    expect(fs.existsSync(deleteRoutePath)).toBe(false)
    const status = fs.existsSync(deleteRoutePath) ? 200 : 404
    expect(status).toBe(404)
  })
})
