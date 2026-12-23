import { expect, it, vi } from 'vitest'
import { GET } from '@/app/api/export/[type]/route'

const state = vi.hoisted(() => ({
  role: 'HR' as string,
}))

vi.mock('@/lib/api-auth', async (load) => {
  const api = await load<typeof import('@/lib/api-auth')>()
  return {
    ...api,
    requireAuth: async () => ({
      role: state.role,
      userId: 'user_1',
      name: 'Test User',
      employeeId: null,
    }),
    getScopedCompanyIds: async () => (state.role === 'SUPER_ADMIN' ? null : ['cmp_ybw']),
  }
})

vi.mock('@/lib/institute/scope', async (load) => {
  const mod = await load<typeof import('@/lib/institute/scope')>()
  return {
    ...mod,
    getOptionalInstituteScope: async () => (state.role === 'SUPER_ADMIN' ? null : ['cmp_ybw']),
  }
})

vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(async () => undefined) }))

vi.mock('@/lib/db', () => ({
  db: {
    feePayment: {
      findMany: vi.fn(async () => []),
    },
  },
}))

it('blocks HR from exporting fees while allowing COMPANY_ADMIN and SUPER_ADMIN', async () => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('ENABLE_INSTITUTE', 'true')
  try {
    state.role = 'HR'
    const hrRes = await GET(
      new Request('http://localhost/api/export/fees?from=2026-01-01&to=2026-12-31'),
      { params: Promise.resolve({ type: 'fees' }) }
    )
    expect(hrRes.status).toBe(403)

    state.role = 'COMPANY_ADMIN'
    const caRes = await GET(
      new Request('http://localhost/api/export/fees?from=2026-01-01&to=2026-12-31'),
      { params: Promise.resolve({ type: 'fees' }) }
    )
    expect(caRes.status).toBe(200)

    state.role = 'SUPER_ADMIN'
    const saRes = await GET(
      new Request('http://localhost/api/export/fees?from=2026-01-01&to=2026-12-31'),
      { params: Promise.resolve({ type: 'fees' }) }
    )
    expect(saRes.status).toBe(200)
  } finally {
    vi.unstubAllEnvs()
  }
})
