import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockState = vi.hoisted(() => ({
  activeSuperAdminsResult: [] as Array<{ id: string }>,
  updateCalled: false,
  auditActions: [] as string[],
  targetUser: {
    id: 'owner_target',
    email: 'target@sa02.test',
    role: 'SUPER_ADMIN',
    isActive: true,
    passwordHash: 'hashed-value',
    employee: null as { id: string } | null,
  },
}))

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'owner_actor' } })),
}))

vi.mock('@/lib/password', () => ({
  verifyPassword: vi.fn(() => true),
  hashPassword: vi.fn(() => 'new-hash'),
}))

vi.mock('@/lib/rate-limit', () => ({
  buildRateLimitKey: vi.fn(() => 'key'),
  isLoginRateLimitedDb: vi.fn(async () => false),
  recordFailedLoginDb: vi.fn(async () => {}),
  resetLoginRateLimitDb: vi.fn(async () => {}),
  getClientIp: vi.fn(() => '127.0.0.1'),
}))

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async (_db: unknown, _actor: unknown, action: string) => {
    mockState.auditActions.push(action)
  }),
}))

vi.mock('@/lib/db', () => {
  const tx = {
    user: {
      findUnique: vi.fn(async () => mockState.targetUser),
      findUniqueOrThrow: vi.fn(async () => ({
        id: mockState.targetUser.id,
        isActive: false,
        tokenVersion: 2,
      })),
      updateMany: vi.fn(async () => {
        mockState.updateCalled = true
        return { count: 1 }
      }),
      update: vi.fn(async () => {
        mockState.updateCalled = true
        return {
          id: mockState.targetUser.id,
          isActive: false,
          tokenVersion: 2,
        }
      }),
    },
    $queryRaw: vi.fn(async () =>
      mockState.activeSuperAdminsResult.map((row) => ({
        id: row.id,
        role: 'SUPER_ADMIN',
        isActive: true,
      }))
    ),
  }

  return {
    db: {
      user: {
        findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
          if (where.id === 'owner_actor' || where.email === 'actor@sa02.test') {
            return {
              id: 'owner_actor',
              email: 'actor@sa02.test',
              name: 'Actor Owner',
              role: 'SUPER_ADMIN',
              isActive: true,
              mustChangePassword: false,
              passwordHash: 'actor-hash',
              employee: null,
            }
          }
          return mockState.targetUser
        }),
      },
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    },
  }
})

import { PATCH as userStatusPATCH } from '@/app/api/users/[id]/status/route'

describe('SA-02 Deterministic Last-Active Super Admin Guard (unit, zero unrelated DB writes)', () => {
  beforeEach(() => {
    mockState.updateCalled = false
    mockState.auditActions = []
    mockState.targetUser = {
      id: 'owner_target',
      email: 'target@sa02.test',
      role: 'SUPER_ADMIN',
      isActive: true,
      passwordHash: 'hashed-value',
      employee: null,
    }
  })

  it('rejects disabling the sole active SUPER_ADMIN with 409 without updating user or emitting deactivate audit', async () => {
    mockState.activeSuperAdminsResult = [{ id: 'owner_target' }]

    const res = await userStatusPATCH(
      new Request('http://localhost/api/users/owner_target/status', {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false, currentPassword: 'ValidActorPassword1!' }),
      }),
      { params: Promise.resolve({ id: 'owner_target' }) }
    )

    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/last active Super Admin/i)
    expect(mockState.updateCalled).toBe(false)
    expect(mockState.auditActions).toContain('STEP_UP_SUCCESS')
    expect(mockState.auditActions).not.toContain('USER_DEACTIVATE')
  })

  it('allows competing disable only while at least two active SUPER_ADMIN rows exist, and blocks the second', async () => {
    // First call sees 2 active Super Admins -> succeeds
    mockState.activeSuperAdminsResult = [{ id: 'owner_actor' }, { id: 'owner_target' }]
    const first = await userStatusPATCH(
      new Request('http://localhost/api/users/owner_target/status', {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false, currentPassword: 'ValidActorPassword1!' }),
      }),
      { params: Promise.resolve({ id: 'owner_target' }) }
    )
    expect(first.status).toBe(200)
    expect(mockState.updateCalled).toBe(true)

    // Second competing call now sees only 1 active Super Admin -> blocked with 409
    mockState.updateCalled = false
    mockState.activeSuperAdminsResult = [{ id: 'owner_target' }]
    const second = await userStatusPATCH(
      new Request('http://localhost/api/users/owner_target/status', {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false, currentPassword: 'ValidActorPassword1!' }),
      }),
      { params: Promise.resolve({ id: 'owner_target' }) }
    )
    expect(second.status).toBe(409)
    expect(mockState.updateCalled).toBe(false)
  })
})
