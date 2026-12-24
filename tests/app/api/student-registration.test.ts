import { expect, it, vi } from 'vitest'
import { POST } from '@/app/api/students/route'
import { authOptions } from '@/lib/auth'
import { isInstituteEnabled, isPayrollEnabled } from '@/lib/feature-gates'

const state = vi.hoisted(() => ({
  role: 'HR',
  institute: true,
  existingCode: null as { id: string; archivedAt: Date | null } | null,
  rateLimitFindUnique: vi.fn(async () => null),
  executeRaw: vi.fn(async () => 1),
  rateLimitDeleteMany: vi.fn(async () => ({ count: 0 })),
}))

vi.mock('@/lib/api-auth', async (load) => {
  const api = await load<typeof import('@/lib/api-auth')>()
  return {
    ...api,
    requireAuth: async () => ({ role: state.role, userId: 'staff', name: 'Staff User', employeeId: null }),
  }
})
vi.mock('@/lib/password', () => ({ verifyPassword: () => true }))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(async () => undefined) }))
vi.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: async () => ({ role: 'STUDENT', isActive: true, passwordHash: 'x' }) },
    loginRateLimit: { findUnique: state.rateLimitFindUnique, deleteMany: state.rateLimitDeleteMany },
    $executeRaw: state.executeRaw,
    userCompanyScope: { findMany: async () => [{ companyId: 'ybw' }] },
    company: { findMany: async () => (state.institute ? [{ id: 'ybw' }] : []) },
    student: {
      findUnique: async () => state.existingCode,
    },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
      run({
        student: { create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'stu_new', ...data }) },
        studentEnrollment: { create: async ({ data }: { data: unknown }) => data },
        auditLog: { create: async ({ data }: { data: unknown }) => data },
      }),
  },
}))

function register(code = '00125') {
  return POST(
    new Request('http://localhost/api/students', {
      method: 'POST',
      body: JSON.stringify({ code, name: 'Test Student', email: null }),
    })
  )
}

it('enables manual Student ID registration for authorized YBW roles without creating a login', async () => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('ENABLE_DEMO_MODULES', 'false')
  vi.stubEnv('ENABLE_INSTITUTE', 'true')
  try {
    expect(isInstituteEnabled()).toBe(true)
    expect(isPayrollEnabled()).toBe(false)

    // Leading zeros & manual Student ID preserved, no userId created
    for (const role of ['HR', 'COMPANY_ADMIN', 'SUPER_ADMIN']) {
      state.role = role
      const result = await register('  00125  ')
      expect(result.status).toBe(200)
      const { data } = await result.json()
      expect(data).toMatchObject({ code: '00125', name: 'Test Student', companyId: 'ybw', email: null })
      expect(data).not.toHaveProperty('userId')
    }
    state.role = 'HR'

    // Blank Student ID rejected (400)
    expect((await register('   ')).status).toBe(400)

    // Duplicate & archived Student ID rejected (409)
    state.existingCode = { id: 'stu_dup', archivedAt: null }
    expect((await register('00125')).status).toBe(409)
    state.existingCode = { id: 'stu_arch', archivedAt: new Date() }
    expect((await register('00125')).status).toBe(409)
    state.existingCode = null

    // Feature gate disabled -> 403
    state.institute = false
    expect((await register('YBW-001')).status).toBe(403)
    state.institute = true

    // Disallowed roles rejected (403)
    for (const role of ['EMPLOYEE', 'MANAGER', 'STUDENT']) {
      state.role = role
      expect((await register('YBW-002')).status).toBe(403)
    }
  } finally {
    state.role = 'HR'
    state.institute = true
    state.existingCode = null
    vi.unstubAllEnvs()
  }
})

it('rejects legacy student sign-in even with a matching password', async () => {
  state.rateLimitFindUnique.mockClear()
  state.executeRaw.mockClear()
  const provider = authOptions.providers[0]
  if (provider.type !== 'credentials') throw new Error('Expected credentials provider')
  const authorize = provider.options?.authorize ?? provider.authorize
  expect(await authorize({ email: 'student@example.test', password: 'fixture' }, { headers: {} })).toBeNull()
  expect(state.rateLimitFindUnique).toHaveBeenCalledTimes(1)
  expect(state.rateLimitFindUnique).toHaveBeenCalledWith({
    where: { key: 'student@example.test:127.0.0.1' },
    select: { count: true, resetAt: true },
  })
  expect(state.executeRaw).toHaveBeenCalledTimes(1)
})
