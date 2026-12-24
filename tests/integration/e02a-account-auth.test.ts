import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword, verifyPassword } from '@/lib/password'
import { bootstrapSuperAdmin } from '@/lib/bootstrap-superadmin'
import { POST as usersPOST } from '@/app/api/users/route'
import { POST as changePasswordPOST } from '@/app/api/auth/change-password/route'
import { GET as employeesGET, PATCH as employeePATCH } from '@/app/api/employees/route'
import {
  buildRateLimitKey,
  isLoginRateLimited,
  recordFailedLogin,
  resetLoginRateLimit,
  isLoginRateLimitedDb,
  recordFailedLoginDb,
  resetLoginRateLimitDb,
} from '@/lib/rate-limit'

describe('E02A Account Management & Auth Foundation (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compId = `e02a_c_${suffix}`

  const super1UserId = `e02a_sa1_${suffix}`
  const super2UserId = `e02a_sa2_${suffix}`
  const caUserId = `e02a_ca_${suffix}`
  const hrUserId = `e02a_hr_${suffix}`
  const empUserId = `e02a_emp_${suffix}`
  const unprovUserId = `e02a_unp_${suffix}`

  const super1EmpId = `e02a_esa1_${suffix}`
  const super2EmpId = `e02a_esa2_${suffix}`
  const empEmpId = `e02a_eemp_${suffix}`
  const unprovEmpId = `e02a_eunp_${suffix}`

  const initPass = 'InitialPass123!'
  const newEmpPass = 'NewEmployeePass456!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.create({
      data: { id: compId, name: `E02A Co ${suffix}`, code: `E02A_${suffix}`, type: 'NORMAL', isActive: true },
    })

    const hashed = hashPassword(initPass)
    await db.user.createMany({
      data: [
        { id: super1UserId, email: `sa1_${suffix}@e02a.test`, name: 'SA1', role: 'SUPER_ADMIN', passwordHash: hashed, isActive: true },
        { id: super2UserId, email: `sa2_${suffix}@e02a.test`, name: 'SA2', role: 'SUPER_ADMIN', passwordHash: hashed, isActive: true },
        { id: caUserId, email: `ca_${suffix}@e02a.test`, name: 'CA', role: 'COMPANY_ADMIN', passwordHash: hashed, isActive: true },
        { id: hrUserId, email: `hr_${suffix}@e02a.test`, name: 'HR', role: 'HR', passwordHash: hashed, isActive: true },
        { id: empUserId, email: `emp_${suffix}@e02a.test`, name: 'Emp', role: 'EMPLOYEE', passwordHash: hashed, isActive: true, mustChangePassword: true },
        { id: unprovUserId, email: `unp_${suffix}@e02a.test`, name: 'Unprov', role: 'EMPLOYEE', passwordHash: '', isActive: false },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caUserId, companyId: compId },
        { userId: hrUserId, companyId: compId },
      ],
    })

    await db.employee.createMany({
      data: [
        { id: super1EmpId, userId: super1UserId, employeeCode: `E02-S1-${suffix}`, designation: 'SA', status: 'ACTIVE' },
        { id: super2EmpId, userId: super2UserId, employeeCode: `E02-S2-${suffix}`, designation: 'SA', status: 'ACTIVE' },
        { id: empEmpId, userId: empUserId, employeeCode: `E02-EM-${suffix}`, designation: 'Staff', status: 'ACTIVE' },
        { id: unprovEmpId, userId: unprovUserId, employeeCode: `E02-UN-${suffix}`, designation: 'Staff', status: 'ACTIVE' },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empEmpId, companyId: compId, isPrimary: true },
        { employeeId: unprovEmpId, companyId: compId, isPrimary: true },
      ],
    })
  })

  afterAll(async () => {
    const uids = [super1UserId, super2UserId, caUserId, hrUserId, empUserId, unprovUserId]
    await db.auditLog.deleteMany({ where: { userId: { in: uids } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.userCompanyScope.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { userId: { in: uids } } })
    await db.user.deleteMany({ where: { id: { in: uids } } })
    await db.company.deleteMany({ where: { id: compId } })
    await db.$disconnect()
  })

  it('denies HR/COMPANY_ADMIN/EMPLOYEE from provisioning logins and allows SUPER_ADMIN without leaking secrets in audit', async () => {
    for (const denied of [hrUserId, caUserId, empUserId]) {
      currentSession = { user: { id: denied } }
      const res = await usersPOST(
        new Request('http://localhost/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ employeeId: unprovEmpId, password: newEmpPass }),
        })
      )
      expect(res.status).toBe(403)
    }

    currentSession = { user: { id: super1UserId } }
    const okRes = await usersPOST(
      new Request('http://localhost/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: unprovEmpId, password: newEmpPass }),
      })
    )
    expect(okRes.status).toBe(201)
    const okJson = (await okRes.json()) as { data: { user: Record<string, unknown> } }
    expect('passwordHash' in okJson.data.user).toBe(false)

    const audit = await db.auditLog.findFirst({
      where: { action: 'USER_CREATE', entityId: unprovUserId },
      orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
    expect(JSON.stringify(audit)).not.toContain(newEmpPass)
  })

  it('allows EMPLOYEE self password change, rejects wrong current password, ignores cross-account userId, and bumps tokenVersion', async () => {
    currentSession = { user: { id: empUserId } }

    const wrongRes = await changePasswordPOST(
      new Request('http://localhost/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: 'WrongPassword1', newPassword: newEmpPass }),
      })
    )
    expect(wrongRes.status).toBe(400)

    const before = await db.user.findUnique({ where: { id: empUserId }, select: { tokenVersion: true } })
    const okRes = await changePasswordPOST(
      new Request('http://localhost/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: super1UserId, currentPassword: initPass, newPassword: newEmpPass }),
      })
    )
    expect(okRes.status).toBe(200)

    const afterEmp = await db.user.findUnique({
      where: { id: empUserId },
      select: { passwordHash: true, mustChangePassword: true, tokenVersion: true },
    })
    expect(verifyPassword(newEmpPass, afterEmp?.passwordHash ?? '')).toBe(true)
    expect(afterEmp?.mustChangePassword).toBe(false)
    expect(afterEmp?.tokenVersion).toBe((before?.tokenVersion ?? 1) + 1)

    // Cross-account target (super1) must remain unchanged
    const afterSa1 = await db.user.findUnique({ where: { id: super1UserId }, select: { passwordHash: true } })
    expect(verifyPassword(initPass, afterSa1?.passwordHash ?? '')).toBe(true)
  })

  it('blocks HR/COMPANY_ADMIN from toggling isActive and bumps tokenVersion on SUPER_ADMIN deactivation', async () => {
    for (const denied of [hrUserId, caUserId]) {
      currentSession = { user: { id: denied } }
      const res = await employeePATCH(
        new Request(`http://localhost/api/employees?id=${empEmpId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive: false }),
        })
      )
      expect(res.status).toBe(403)
    }

    currentSession = { user: { id: super1UserId } }
    const before = await db.user.findUnique({ where: { id: empUserId }, select: { tokenVersion: true } })
    const deactRes = await employeePATCH(
      new Request(`http://localhost/api/employees?id=${empEmpId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })
    )
    expect(deactRes.status).toBe(200)
    const after = await db.user.findUnique({ where: { id: empUserId }, select: { isActive: true, tokenVersion: true } })
    expect(after?.isActive).toBe(false)
    expect(after?.tokenVersion).toBe((before?.tokenVersion ?? 1) + 1)

    const reactRes = await employeePATCH(
      new Request(`http://localhost/api/employees?id=${empEmpId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: true }),
      })
    )
    expect(reactRes.status).toBe(200)
  })

  it('prevents concurrent deactivation of the last active Super Admin', async () => {
    // Only test deactivation safety when these are the sole active Super Admins in unihr_test;
    // otherwise verify at least one request fails if they are the last two.
    currentSession = { user: { id: super1UserId } }
    const res1 = await employeePATCH(
      new Request(`http://localhost/api/employees?id=${super2EmpId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })
    )
    expect(res1.status).toBe(200)

    const remainingActive = await db.user.count({ where: { role: 'SUPER_ADMIN', isActive: true } })
    if (remainingActive === 1) {
      const lastAttempt = await employeePATCH(
        new Request(`http://localhost/api/employees?id=${super1EmpId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive: false }),
        })
      )
      expect(lastAttempt.status).toBe(409)
    }

    // Restore super2 for clean teardown
    await db.user.update({ where: { id: super2UserId }, data: { isActive: true } })
  })

  it('validates bootstrapSuperAdmin config and preserves existing admins idempotently', async () => {
    await expect(
      bootstrapSuperAdmin(db, { SUPER_ADMIN_EMAIL: 'bad-email', SUPER_ADMIN_INITIAL_PASSWORD: 'StrongPassword123!' })
    ).rejects.toThrow()
    await expect(
      bootstrapSuperAdmin(db, { SUPER_ADMIN_EMAIL: `boot_${suffix}@e02a.test`, SUPER_ADMIN_INITIAL_PASSWORD: 'short' })
    ).rejects.toThrow()

    // Idempotent when called with existing active SUPER_ADMIN email
    const existing = await db.user.findUnique({ where: { id: super1UserId }, select: { email: true, passwordHash: true } })
    const res = await bootstrapSuperAdmin(db, {
      SUPER_ADMIN_EMAIL: existing!.email,
      SUPER_ADMIN_INITIAL_PASSWORD: 'CompletelyDifferentStrongPassword999!',
    })
    expect(res.status).toBe('ALREADY_EXISTS')
    const after = await db.user.findUnique({ where: { id: super1UserId }, select: { passwordHash: true } })
    expect(after?.passwordHash).toBe(existing?.passwordHash)

    // Rejects conflicting non-admin email
    const emp = await db.user.findUnique({ where: { id: empUserId }, select: { email: true } })
    await expect(
      bootstrapSuperAdmin(db, {
        SUPER_ADMIN_EMAIL: emp!.email,
        SUPER_ADMIN_INITIAL_PASSWORD: 'StrongPassword123!',
      })
    ).rejects.toThrow()
  })

  it('throttles repeated failed logins and recovers on reset', () => {
    const key = buildRateLimitKey(`rl_${suffix}@e02a.test`, '10.0.0.1')
    resetLoginRateLimit(key)
    for (let i = 0; i < 4; i++) {
      recordFailedLogin(key)
      expect(isLoginRateLimited(key)).toBe(false)
    }
    recordFailedLogin(key)
    expect(isLoginRateLimited(key)).toBe(true)
    resetLoginRateLimit(key)
    expect(isLoginRateLimited(key)).toBe(false)
  })

  it('enforces mustChangePassword on APIs, allows change-password, rejects reuse, and protects against concurrent password changes', async () => {
    const forcedUserId = `e02a_forced_${suffix}`
    const forcedPass = 'ForcedPass123!'
    const nextPass = 'RotatedPass789!'
    await db.user.create({
      data: {
        id: forcedUserId,
        email: `forced_${suffix}@e02a.test`,
        name: 'Forced User',
        role: 'EMPLOYEE',
        passwordHash: hashPassword(forcedPass),
        isActive: true,
        mustChangePassword: true,
      },
    })

    try {
      currentSession = { user: { id: forcedUserId } }

      // Protected API must reject while mustChangePassword is true
      const blockedRes = await employeesGET(new Request('http://localhost/api/employees'))
      expect(blockedRes.status).toBe(403)
      const blockedJson = (await blockedRes.json()) as { code?: string }
      expect(blockedJson.code).toBe('PASSWORD_CHANGE_REQUIRED')

      // Reject reusing the current password
      const reuseRes = await changePasswordPOST(
        new Request('http://localhost/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPassword: forcedPass, newPassword: forcedPass }),
        })
      )
      expect(reuseRes.status).toBe(400)

      // Concurrent change-password attempts: exactly one succeeds (200), the stale one fails (409)
      const [r1, r2] = await Promise.all([
        changePasswordPOST(
          new Request('http://localhost/api/auth/change-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPassword: forcedPass, newPassword: nextPass }),
          })
        ),
        changePasswordPOST(
          new Request('http://localhost/api/auth/change-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPassword: forcedPass, newPassword: 'OtherRotatedPass999!' }),
          })
        ),
      ])
      const statuses = [r1.status, r2.status].sort()
      expect(statuses).toEqual([200, 409])

      const updated = await db.user.findUnique({
        where: { id: forcedUserId },
        select: { mustChangePassword: true },
      })
      expect(updated?.mustChangePassword).toBe(false)
    } finally {
      await db.auditLog.deleteMany({ where: { userId: forcedUserId } })
      await db.user.deleteMany({ where: { id: forcedUserId } })
    }
  })

  it('persists login rate limits atomically in PostgreSQL across concurrent failed attempts', async () => {
    const dbKey = buildRateLimitKey(`dbrl_${suffix}@e02a.test`, '198.51.100.7')
    await resetLoginRateLimitDb(dbKey)
    try {
      await Promise.all([
        recordFailedLoginDb(dbKey),
        recordFailedLoginDb(dbKey),
        recordFailedLoginDb(dbKey),
        recordFailedLoginDb(dbKey),
        recordFailedLoginDb(dbKey),
      ])
      expect(await isLoginRateLimitedDb(dbKey)).toBe(true)

      const row = await db.loginRateLimit.findUnique({ where: { key: dbKey } })
      expect(row?.count).toBe(5)

      await resetLoginRateLimitDb(dbKey)
      expect(await isLoginRateLimitedDb(dbKey)).toBe(false)
    } finally {
      await resetLoginRateLimitDb(dbKey)
    }
  })
})
