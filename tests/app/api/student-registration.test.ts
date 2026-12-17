import { expect, it, vi } from 'vitest'
import { POST } from '@/app/api/students/route'
import { authOptions } from '@/lib/auth'
import { isInstituteEnabled, isPayrollEnabled } from '@/lib/feature-gates'

const state = vi.hoisted(() => ({ role: 'HR', institute: true }))
vi.mock('@/lib/api-auth', async (load) => {
  const api = await load<typeof import('@/lib/api-auth')>()
  return { ...api, requireAuth: async (roles: string[]) => {
    if (!roles.includes(state.role)) throw new api.ApiError(403, 'Forbidden')
    return { role: state.role, userId: 'staff' }
  } }
})
vi.mock('@/lib/password', () => ({ verifyPassword: () => true }))
vi.mock('@/lib/db', () => ({ db: {
  user: { findUnique: async () => ({ role: 'STUDENT', isActive: true }) },
  userCompanyScope: { findMany: async () => [{ companyId: 'ybw' }] },
  company: { findMany: async () => state.institute ? [{ id: 'ybw' }] : [] },
  $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
    student: { count: async () => 0, create: async ({ data }: { data: unknown }) => data },
  }),
} }))

function register() {
  return POST(new Request('http://localhost/api/students', {
    method: 'POST', body: JSON.stringify({ name: 'Test Student', email: null }),
  }))
}

it('enables institute alone for local HR registration without creating a login', async () => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('ENABLE_DEMO_MODULES', 'false')
  vi.stubEnv('ENABLE_INSTITUTE', 'true')
  try {
    expect(isInstituteEnabled()).toBe(true)
    expect(isPayrollEnabled()).toBe(false)
    const result = await register()
    expect(result.status).toBe(200)
    const { data } = await result.json()
    expect(data).toMatchObject({ name: 'Test Student', companyId: 'ybw', email: null })
    expect(data).not.toHaveProperty('userId')
    state.institute = false
    expect((await register()).status).toBe(403)
    state.institute = true
    for (const role of ['COMPANY_ADMIN', 'SUPER_ADMIN', 'EMPLOYEE', 'MANAGER', 'STUDENT']) {
      state.role = role
      expect((await register()).status).toBe(403)
    }
  } finally {
    state.role = 'HR'
    state.institute = true
    vi.unstubAllEnvs()
  }
})

it('rejects legacy student sign-in even with a matching password', async () => {
  const provider = authOptions.providers[0]
  if (provider.type !== 'credentials') throw new Error('Expected credentials provider')
  const authorize = provider.options?.authorize ?? provider.authorize
  expect(await authorize({ email: 'student@example.test', password: 'fixture' }, { headers: {} })).toBeNull()
})
