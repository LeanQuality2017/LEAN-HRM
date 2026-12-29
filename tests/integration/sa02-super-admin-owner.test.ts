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
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { POST as superAdminsPOST } from '@/app/api/users/super-admins/route'
import { PATCH as userStatusPATCH } from '@/app/api/users/[id]/status/route'
import { POST as usersPOST } from '@/app/api/users/route'
import { POST as employeesPOST, PATCH as employeesPATCH } from '@/app/api/employees/route'
import { POST as leavesPOST } from '@/app/api/leaves/route'

describe('SA-02 Independent Super Admin Owner Identity & Account Management (unihr_test)', () => {
  const suffix = `sa02_${Date.now().toString().slice(-6)}`
  const compId = `${suffix}_c`

  const legacyOwnerId = `${suffix}_legacy_sa`
  const legacyOwnerEmpId = `${suffix}_legacy_emp`
  const caUserId = `${suffix}_ca`
  const hrUserId = `${suffix}_hr`
  const empUserId = `${suffix}_emp`
  const empId = `${suffix}_emp_row`
  const unprovUserId = `${suffix}_unprov`
  const unprovEmpId = `${suffix}_unprov_row`

  const actorPass = 'OwnerStrongPass99!'
  const newOwnerPass = 'NewOwnerPass1234!'
  const createdUserIds: string[] = []

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword(actorPass)

    await db.company.create({
      data: { id: compId, name: `SA02 Co ${suffix}`, code: `SA02_${suffix.slice(-4)}`, type: 'NORMAL', isActive: true },
    })

    await db.user.createMany({
      data: [
        { id: legacyOwnerId, email: `legacy_${suffix}@sa02.test`, name: 'Legacy Owner', role: ROLES.SUPER_ADMIN, passwordHash: hashed, isActive: true },
        { id: caUserId, email: `ca_${suffix}@sa02.test`, name: 'CA User', role: ROLES.COMPANY_ADMIN, passwordHash: hashed, isActive: true },
        { id: hrUserId, email: `hr_${suffix}@sa02.test`, name: 'HR User', role: ROLES.HR, passwordHash: hashed, isActive: true },
        { id: empUserId, email: `emp_${suffix}@sa02.test`, name: 'Emp User', role: ROLES.EMPLOYEE, passwordHash: hashed, isActive: true },
        { id: unprovUserId, email: `unp_${suffix}@sa02.test`, name: 'Unprov User', role: ROLES.EMPLOYEE, passwordHash: '', isActive: false },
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
        { id: legacyOwnerEmpId, userId: legacyOwnerId, employeeCode: `LEG-${suffix.slice(-6)}`, joinedAt: new Date('2024-01-01'), status: 'ACTIVE', baseSalary: 100000 },
        { id: empId, userId: empUserId, employeeCode: `EMP-${suffix.slice(-6)}`, joinedAt: new Date('2024-01-01'), status: 'ACTIVE', baseSalary: 50000 },
        { id: unprovEmpId, userId: unprovUserId, employeeCode: `UNP-${suffix.slice(-6)}`, joinedAt: new Date('2024-01-01'), status: 'ACTIVE', baseSalary: 40000 },
      ],
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: legacyOwnerEmpId, companyId: compId, isPrimary: true, isActive: true },
        { employeeId: empId, companyId: compId, isPrimary: true, isActive: true },
        { employeeId: unprovEmpId, companyId: compId, isPrimary: true, isActive: true },
      ],
    })
  })

  afterAll(async () => {
    const allUserIds = [legacyOwnerId, caUserId, hrUserId, empUserId, unprovUserId, ...createdUserIds]
    await db.auditLog.deleteMany({ where: { userId: { in: allUserIds } } })
    await db.auditLog.deleteMany({ where: { entityId: { in: allUserIds } } })
    await db.loginRateLimit.deleteMany({ where: { key: { contains: suffix } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: { in: [legacyOwnerEmpId, empId, unprovEmpId] } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: compId } })
    await db.user.deleteMany({ where: { id: { in: allUserIds } } })
    await db.company.deleteMany({ where: { id: compId } })
  })

  it('denies unauthenticated and non-SUPER_ADMIN callers from creating independent owners', async () => {
    currentSession = null
    const unauth = await superAdminsPOST(
      new Request('http://localhost/api/users/super-admins', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Blocked',
          email: `blocked1_${suffix}@sa02.test`,
          initialPassword: newOwnerPass,
          currentPassword: actorPass,
        }),
      })
    )
    expect(unauth.status).toBe(401)

    for (const actorId of [caUserId, hrUserId, empUserId]) {
      currentSession = { user: { id: actorId } }
      const res = await superAdminsPOST(
        new Request('http://localhost/api/users/super-admins', {
          method: 'POST',
          body: JSON.stringify({
            name: 'Blocked',
            email: `blocked_${actorId}@sa02.test`,
            initialPassword: newOwnerPass,
            currentPassword: actorPass,
          }),
        })
      )
      expect(res.status).toBe(403)
    }
  })

  it('requires current Super Admin password reconfirmation and strong initial password', async () => {
    currentSession = { user: { id: legacyOwnerId } }

    const weakPw = await superAdminsPOST(
      new Request('http://localhost/api/users/super-admins', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Weak Pw Owner',
          email: `weak_${suffix}@sa02.test`,
          initialPassword: 'short1',
          currentPassword: actorPass,
        }),
      })
    )
    expect(weakPw.status).toBe(400)

    const wrongActorPw = await superAdminsPOST(
      new Request('http://localhost/api/users/super-admins', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Wrong Reconfirm',
          email: `wrong_${suffix}@sa02.test`,
          initialPassword: newOwnerPass,
          currentPassword: 'NotTheRealPassword1!',
        }),
      })
    )
    expect(wrongActorPw.status).toBe(401)
  })

  it('creates multiple independent User-only Super Admin accounts without Employee records and rejects duplicates', async () => {
    currentSession = { user: { id: legacyOwnerId } }
    const owner1Email = `owner1_${suffix}@sa02.test`
    const owner2Email = `owner2_${suffix}@sa02.test`

    const res1 = await superAdminsPOST(
      new Request('http://localhost/api/users/super-admins', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Independent Owner One',
          email: `  ${owner1Email.toUpperCase()}  `,
          initialPassword: newOwnerPass,
          currentPassword: actorPass,
        }),
      })
    )
    expect(res1.status).toBe(201)
    const body1 = await res1.json()
    expect(body1.ok).toBe(true)
    expect(body1.data.email).toBe(owner1Email)
    expect(body1.data.role).toBe(ROLES.SUPER_ADMIN)
    expect(body1.data.mustChangePassword).toBe(true)
    expect(body1.data.passwordHash).toBeUndefined()
    createdUserIds.push(body1.data.id)

    const owner1Db = await db.user.findUniqueOrThrow({
      where: { id: body1.data.id },
      include: { employee: true, companyScopes: true },
    })
    expect(owner1Db.employee).toBeNull()
    expect(owner1Db.companyScopes).toHaveLength(0)
    expect(verifyPassword(newOwnerPass, owner1Db.passwordHash)).toBe(true)

    // Duplicate email rejected (case-insensitive)
    const dup = await superAdminsPOST(
      new Request('http://localhost/api/users/super-admins', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Duplicate Owner',
          email: owner1Email.toUpperCase(),
          initialPassword: newOwnerPass,
          currentPassword: actorPass,
        }),
      })
    )
    expect(dup.status).toBe(409)

    // Independent owner 1 can create independent owner 2 (no employeeId needed)
    currentSession = { user: { id: owner1Db.id } }
    const res2 = await superAdminsPOST(
      new Request('http://localhost/api/users/super-admins', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Independent Owner Two',
          email: owner2Email,
          initialPassword: newOwnerPass,
          currentPassword: newOwnerPass,
        }),
      })
    )
    // mustChangePassword is true on owner1 until password is changed
    expect(res2.status).toBe(403)
    const mcpBody = await res2.json()
    expect(mcpBody.code).toBe('PASSWORD_CHANGE_REQUIRED')

    // Simulate owner1 completed initial password change
    await db.user.update({ where: { id: owner1Db.id }, data: { mustChangePassword: false } })

    const res2After = await superAdminsPOST(
      new Request('http://localhost/api/users/super-admins', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Independent Owner Two',
          email: owner2Email,
          initialPassword: newOwnerPass,
          currentPassword: newOwnerPass,
        }),
      })
    )
    expect(res2After.status).toBe(201)
    const body2 = await res2After.json()
    createdUserIds.push(body2.data.id)

    // Verify sanitized audit record has no passwords/tokens
    const createAudit = await db.auditLog.findFirst({
      where: {
        action: AUDIT_ACTIONS.USER_CREATE,
        entity: 'User',
        entityId: body1.data.id,
      },
    })
    expect(createAudit).not.toBeNull()
    const metaJson = createAudit?.meta ?? ''
    expect(metaJson).not.toContain(newOwnerPass)
    expect(metaJson).not.toContain(actorPass)
    expect(metaJson).not.toContain(owner1Db.passwordHash)
    expect(metaJson).not.toContain(owner1Email)
    const parsedMeta = JSON.parse(metaJson) as Record<string, unknown>
    expect(parsedMeta).not.toHaveProperty('email')
    expect(parsedMeta).toMatchObject({
      role: ROLES.SUPER_ADMIN,
      independentOwner: true,
      mustChangePassword: true,
    })
  })

  it('blocks role escalation to SUPER_ADMIN via employee and provisioning routes', async () => {
    currentSession = { user: { id: legacyOwnerId } }

    const provRes = await usersPOST(
      new Request('http://localhost/api/users', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: unprovEmpId,
          password: 'ValidUserPass123!',
          role: ROLES.SUPER_ADMIN,
        }),
      })
    )
    expect(provRes.status).toBe(403)

    const empCreateRes = await employeesPOST(
      new Request('http://localhost/api/employees', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Escalated',
          email: `esc_${suffix}@sa02.test`,
          companyId: compId,
          employeeCode: `ESC-${suffix.slice(-5)}`,
          designation: 'Director',
          role: ROLES.SUPER_ADMIN,
        }),
      })
    )
    expect(empCreateRes.status).toBe(403)

    const empPatchRes = await employeesPATCH(
      new Request(`http://localhost/api/employees?id=${empId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: ROLES.SUPER_ADMIN,
        }),
      })
    )
    expect(empPatchRes.status).toBe(403)
  })

  it('never substitutes an arbitrary employee on POST /api/leaves for an independent owner', async () => {
    const owner1Id = createdUserIds[0]
    currentSession = { user: { id: owner1Id } }

    const res = await leavesPOST(
      new Request('http://localhost/api/leaves', {
        method: 'POST',
        body: JSON.stringify({
          leaveTypeId: 'nonexistent',
          startDate: '2026-12-28',
          endDate: '2026-12-28',
          reason: 'Should never pick a random employee',
        }),
      })
    )
    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.error).toMatch(/explicit employee selection/i)
  })

  it('supports disabling and re-enabling independent owners, invalidates sessions, and audits actions', async () => {
    const owner1Id = createdUserIds[0]
    const owner2Id = createdUserIds[1]
    currentSession = { user: { id: owner1Id } }

    // Self-disable forbidden
    const selfRes = await userStatusPATCH(
      new Request(`http://localhost/api/users/${owner1Id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false, currentPassword: newOwnerPass }),
      }),
      { params: Promise.resolve({ id: owner1Id }) }
    )
    expect(selfRes.status).toBe(403)

    const beforeDisable = await db.user.findUniqueOrThrow({ where: { id: owner2Id } })

    const disableRes = await userStatusPATCH(
      new Request(`http://localhost/api/users/${owner2Id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false, currentPassword: newOwnerPass, reason: 'Transition test' }),
      }),
      { params: Promise.resolve({ id: owner2Id }) }
    )
    expect(disableRes.status).toBe(200)

    const afterDisable = await db.user.findUniqueOrThrow({ where: { id: owner2Id } })
    expect(afterDisable.isActive).toBe(false)
    expect(afterDisable.tokenVersion).toBe(beforeDisable.tokenVersion + 1)

    const enableRes = await userStatusPATCH(
      new Request(`http://localhost/api/users/${owner2Id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: true, currentPassword: newOwnerPass }),
      }),
      { params: Promise.resolve({ id: owner2Id }) }
    )
    expect(enableRes.status).toBe(200)

    const afterEnable = await db.user.findUniqueOrThrow({ where: { id: owner2Id } })
    expect(afterEnable.isActive).toBe(true)

    const audits = await db.auditLog.findMany({
      where: {
        entity: 'User',
        entityId: owner2Id,
        action: { in: [AUDIT_ACTIONS.USER_DEACTIVATE, AUDIT_ACTIONS.USER_ACTIVATE] },
      },
    })
    expect(audits.map((a) => a.action).sort()).toEqual(
      [AUDIT_ACTIONS.USER_ACTIVATE, AUDIT_ACTIONS.USER_DEACTIVATE].sort()
    )
    for (const a of audits) {
      expect(JSON.stringify(a.meta ?? {})).not.toContain(newOwnerPass)
    }
  })

  it('handles concurrent disable operations cleanly with exactly one 200, one 409, one tokenVersion bump, and one audit', async () => {
    const owner1Id = createdUserIds[0]
    const owner2Id = createdUserIds[1]
    await db.user.update({ where: { id: owner2Id }, data: { isActive: true, mustChangePassword: false } })
    const beforeOwner2 = await db.user.findUniqueOrThrow({ where: { id: owner2Id } })
    const beforeDeactivateCount = await db.auditLog.count({
      where: { entity: 'User', entityId: owner2Id, action: AUDIT_ACTIONS.USER_DEACTIVATE },
    })

    const [resA, resB] = await Promise.all([
      (async () => {
        currentSession = { user: { id: owner1Id } }
        return userStatusPATCH(
          new Request(`http://localhost/api/users/${owner2Id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive: false, currentPassword: newOwnerPass }),
          }),
          { params: Promise.resolve({ id: owner2Id }) }
        )
      })(),
      (async () => {
        currentSession = { user: { id: legacyOwnerId } }
        return userStatusPATCH(
          new Request(`http://localhost/api/users/${owner2Id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ isActive: false, currentPassword: actorPass }),
          }),
          { params: Promise.resolve({ id: owner2Id }) }
        )
      })(),
    ])

    const statuses = [resA.status, resB.status].sort()
    expect(statuses).toEqual([200, 409])

    const owner2After = await db.user.findUniqueOrThrow({ where: { id: owner2Id } })
    expect(owner2After.isActive).toBe(false)
    expect(owner2After.tokenVersion).toBe(beforeOwner2.tokenVersion + 1)

    const afterDeactivateCount = await db.auditLog.count({
      where: { entity: 'User', entityId: owner2Id, action: AUDIT_ACTIONS.USER_DEACTIVATE },
    })
    expect(afterDeactivateCount).toBe(beforeDeactivateCount + 1)

    // Verify at least one active Super Admin remains (our actor accounts)
    const remainingActive = await db.user.count({
      where: { id: { in: [legacyOwnerId, owner1Id, owner2Id] }, isActive: true },
    })
    expect(remainingActive).toBeGreaterThanOrEqual(2)
  })
})
