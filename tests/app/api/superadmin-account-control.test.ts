import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { hashPassword, verifyPassword } from '@/lib/password'
import { getVisibleNavItems } from '@/lib/nav'
import { checkPageAccess } from '@/lib/page-guard'

let currentAuth: {
  userId: string
  role: string
  employeeId: string | null
  name: string
} | null = null

let currentAdminIds: string[] | null = null

const mockLogAudit = vi.fn(async (..._args: unknown[]) => {})

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    getAuth: vi.fn(async () => currentAuth),
    requireAuth: vi.fn(async (roles?: string[]) => {
      if (!currentAuth) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && roles.length > 0 && !roles.includes(currentAuth.role)) {
        throw new actual.ApiError(403, 'Forbidden: insufficient permissions')
      }
      return currentAuth
    }),
    getAdministeredCompanyIds: vi.fn(async () => currentAdminIds),
  }
})

vi.mock('@/lib/audit', () => ({
  logAudit: (...args: unknown[]) => mockLogAudit(...args),
}))

const { mockDb } = vi.hoisted(() => {
  const db = {
    user: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    userSession: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    employee: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    company: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    userCompanyScope: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    employeeCompanyAssignment: {
      createMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(db)),
  }
  return { mockDb: db }
})

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

import { POST as provisionUser } from '@/app/api/users/route'
import { POST as resetUserPassword } from '@/app/api/users/reset-password/route'
import { POST as changePassword } from '@/app/api/auth/change-password/route'
import { POST as createEmployee } from '@/app/api/employees/route'
import { authOptions } from '@/lib/auth'

describe('Super-Admin-Only Account & Password Control', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentAuth = { userId: 'u_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' }
    currentAdminIds = null
  })

  describe('Navigation & Page Guard for /accounts', () => {
    it('shows /accounts in nav and allows page access ONLY for SUPER_ADMIN', () => {
      const superItems = getVisibleNavItems(ROLES.SUPER_ADMIN, { payroll: true, institute: true })
      expect(superItems.some((i) => i.href === '/accounts')).toBe(true)
      expect(checkPageAccess(ROLES.SUPER_ADMIN, '/accounts')).toBeNull()

      for (const role of [ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.EMPLOYEE]) {
        const items = getVisibleNavItems(role, { payroll: true, institute: true })
        expect(items.some((i) => i.href === '/accounts')).toBe(false)
        expect(checkPageAccess(role, '/accounts')).toBe('/dashboard')
      }
      expect(checkPageAccess('STUDENT', '/accounts')).toBe('/login')
    })
  })

  describe('POST /api/users (Account Provisioning)', () => {
    it('rejects all non-SUPER_ADMIN roles with 403', async () => {
      for (const role of [ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.COMPANY_ADMIN, ROLES.EMPLOYEE, 'STUDENT']) {
        currentAuth = { userId: `u_${role}`, role, employeeId: 'e1', name: role }
        const req = new Request('http://localhost:3001/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ employeeId: 'emp_1', password: 'StrongPassword123!' }),
        })
        const res = await provisionUser(req)
        expect(res.status).toBe(403)
      }
    })

    it('rejects provisioning a STUDENT role', async () => {
      const req = new Request('http://localhost:3001/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: 'emp_1', password: 'StrongPassword123!', role: 'STUDENT' }),
      })
      const res = await provisionUser(req)
      expect([400, 403]).toContain(res.status)
      expect(mockDb.user.update).not.toHaveBeenCalled()
    })

    it('rejects provisioning when employee already has a provisioned login', async () => {
      mockDb.employee.findUnique.mockResolvedValueOnce({
        id: 'emp_1',
        userId: 'u_emp_1',
        employeeCode: 'EMP-01',
        user: { id: 'u_emp_1', email: 'emp1@test.com', role: ROLES.EMPLOYEE, passwordHash: 'salt:hash' },
        assignments: [{ companyId: 'comp_1' }],
      })

      const req = new Request('http://localhost:3001/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: 'emp_1', password: 'StrongPassword123!' }),
      })
      const res = await provisionUser(req)
      expect(res.status).toBe(409)
      expect(mockDb.user.update).not.toHaveBeenCalled()
    })

    it('allows SUPER_ADMIN to provision an unprovisioned employee without leaking secrets', async () => {
      const secretPass = 'ProvisionedPass99!'
      mockDb.employee.findUnique.mockResolvedValueOnce({
        id: 'emp_1',
        userId: 'u_emp_1',
        employeeCode: 'EMP-01',
        user: { id: 'u_emp_1', email: 'emp1@test.com', role: ROLES.EMPLOYEE, passwordHash: '' },
        assignments: [{ companyId: 'comp_1' }],
      })
      mockDb.company.findUnique.mockResolvedValueOnce({ id: 'comp_1' })
      mockDb.user.updateMany.mockResolvedValueOnce({ count: 1 })
      mockDb.user.findUniqueOrThrow.mockResolvedValueOnce({
        id: 'u_emp_1',
        role: ROLES.HR,
        isActive: true,
        passwordHash: 'salt:hashed',
      })

      const req = new Request('http://localhost:3001/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: 'emp_1',
          password: secretPass,
          role: ROLES.HR,
          administeredCompanyIds: ['comp_1'],
        }),
      })

      const res = await provisionUser(req)
      expect(res.status).toBe(201)
      const body = await res.json()
      expect(body.ok).toBe(true)
      expect(body.data).toEqual({
        employeeId: 'emp_1',
        user: {
          id: 'u_emp_1',
          role: ROLES.HR,
          isActive: true,
        },
      })
      expect(JSON.stringify(body)).not.toContain(secretPass)
      expect(JSON.stringify(body)).not.toContain('passwordHash')

      const updateCall = mockDb.user.updateMany.mock.calls[0][0]
      expect(updateCall.where).toEqual({ id: 'u_emp_1', passwordHash: '' })
      expect(verifyPassword(secretPass, updateCall.data.passwordHash)).toBe(true)
      expect(updateCall.data.isActive).toBe(true)

      expect(mockDb.userCompanyScope.createMany).toHaveBeenCalledWith({
        data: [{ userId: 'u_emp_1', companyId: 'comp_1' }],
      })

      expect(mockLogAudit).toHaveBeenCalledTimes(1)
      const auditPayload = JSON.stringify(mockLogAudit.mock.calls[0])
      expect(auditPayload).toContain(AUDIT_ACTIONS.USER_CREATE)
      expect(auditPayload).not.toContain(secretPass)
      expect(auditPayload).not.toContain(updateCall.data.passwordHash)
    })
  })

  describe('POST /api/users/reset-password & POST /api/auth/change-password', () => {
    it('blocks all non-SUPER_ADMIN roles from /api/users/reset-password and restricts /api/auth/change-password to active staff self-service', async () => {
      for (const role of [ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.EMPLOYEE, 'STUDENT']) {
        currentAuth = { userId: `u_${role}`, role, employeeId: 'e1', name: role }

        const resetReq = new Request('http://localhost:3001/api/users/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: `u_${role}`, newPassword: 'NewPassword123!' }),
        })
        const resetRes = await resetUserPassword(resetReq)
        expect(resetRes.status).toBe(403)
      }

      // STUDENT is blocked from self-service password change (403)
      currentAuth = { userId: 'u_STUDENT', role: 'STUDENT', employeeId: 'e1', name: 'STUDENT' }
      const stuChangeRes = await changePassword(
        new Request('http://localhost:3001/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' }),
        }),
      )
      expect(stuChangeRes.status).toBe(403)

      // Missing/inactive staff session is rejected (401)
      currentAuth = { userId: 'u_missing', role: ROLES.EMPLOYEE, employeeId: 'e1', name: 'Missing' }
      mockDb.user.findUnique.mockResolvedValueOnce(null)
      const missingRes = await changePassword(
        new Request('http://localhost:3001/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' }),
        }),
      )
      expect(missingRes.status).toBe(401)

      // Active staff can change ONLY their own password (client userId ignored) with atomic tokenVersion guard
      const oldStaffHash = hashPassword('OldPassword123!')
      currentAuth = { userId: 'u_emp_self', role: ROLES.EMPLOYEE, employeeId: 'e_self', name: 'Employee' }
      mockDb.user.findUnique.mockResolvedValueOnce({
        id: 'u_emp_self',
        email: 'self@test.com',
        role: ROLES.EMPLOYEE,
        isActive: true,
        tokenVersion: 3,
        passwordHash: oldStaffHash,
      })
      mockDb.user.updateMany.mockResolvedValueOnce({ count: 1 })
      const selfRes = await changePassword(
        new Request('http://localhost:3001/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: 'u_other_ignored',
            currentPassword: 'OldPassword123!',
            newPassword: 'NewPassword456!',
          }),
        }),
      )
      expect(selfRes.status).toBe(200)
      const selfUpdateCall = mockDb.user.updateMany.mock.calls[0][0]
      expect(selfUpdateCall.where).toEqual({
        id: 'u_emp_self',
        isActive: true,
        tokenVersion: 3,
        passwordHash: oldStaffHash,
      })
      expect(selfUpdateCall.data.mustChangePassword).toBe(false)
      expect(selfUpdateCall.data.tokenVersion).toEqual({ increment: 1 })
      expect(verifyPassword('NewPassword456!', selfUpdateCall.data.passwordHash)).toBe(true)

      expect(mockDb.user.update).not.toHaveBeenCalled()
    })

    it('requires currentPassword when SUPER_ADMIN resets own password, and updates hash cleanly', async () => {
      const oldHash = hashPassword('OldSuperPass1!')
      mockDb.user.findUnique.mockResolvedValue({
        id: 'u_super',
        email: 'super@test.com',
        role: ROLES.SUPER_ADMIN,
        isActive: true,
        passwordHash: oldHash,
      })

      const missingCurrReq = new Request('http://localhost:3001/api/users/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'u_super', newPassword: 'NewSuperPass2!' }),
      })
      const missingRes = await resetUserPassword(missingCurrReq)
      expect(missingRes.status).toBe(400)
      expect(mockDb.user.updateMany).not.toHaveBeenCalled()

      mockDb.user.updateMany.mockResolvedValueOnce({ count: 1 })
      const validReq = new Request('http://localhost:3001/api/users/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: 'u_super',
          currentPassword: 'OldSuperPass1!',
          newPassword: 'NewSuperPass2!',
        }),
      })
      const okRes = await resetUserPassword(validReq)
      expect(okRes.status).toBe(200)
      const okBody = await okRes.json()
      expect(okBody.ok).toBe(true)
      expect(JSON.stringify(okBody)).not.toContain('NewSuperPass2!')

      const updateCall = mockDb.user.updateMany.mock.calls[0][0]
      expect(updateCall.where).toEqual({ id: 'u_super', passwordHash: oldHash })
      expect(updateCall.data.tokenVersion).toEqual({ increment: 1 })
      const updatedHash = updateCall.data.passwordHash
      expect(verifyPassword('NewSuperPass2!', updatedHash)).toBe(true)
      expect(verifyPassword('OldSuperPass1!', updatedHash)).toBe(false)
      expect(JSON.stringify(mockLogAudit.mock.calls[0])).toContain(AUDIT_ACTIONS.PASSWORD_CHANGE)
      expect(JSON.stringify(mockLogAudit.mock.calls[0])).not.toContain('NewSuperPass2!')

      // Concurrent update conflict (count: 0) -> 409 without second audit log
      mockDb.user.updateMany.mockResolvedValueOnce({ count: 0 })
      const conflictRes = await resetUserPassword(
        new Request('http://localhost:3001/api/users/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: 'u_super',
            currentPassword: 'OldSuperPass1!',
            newPassword: 'NewSuperPass3!',
          }),
        }),
      )
      expect(conflictRes.status).toBe(409)
      expect(mockLogAudit).toHaveBeenCalledTimes(1)
    })

    it('allows SUPER_ADMIN to reset another provisioned staff user password and rejects STUDENT/unprovisioned', async () => {
      mockDb.user.findUnique.mockResolvedValueOnce({
        id: 'u_stu',
        email: 'stu@test.com',
        role: 'STUDENT',
        isActive: false,
        passwordHash: '',
      })
      const stuRes = await resetUserPassword(
        new Request('http://localhost:3001/api/users/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: 'u_stu', newPassword: 'ValidPassword123!' }),
        }),
      )
      expect(stuRes.status).toBe(403)
      expect(mockDb.user.updateMany).not.toHaveBeenCalled()

      mockDb.user.findUnique.mockResolvedValueOnce({
        id: 'u_unprov',
        email: 'unprov@test.com',
        role: ROLES.EMPLOYEE,
        isActive: false,
        passwordHash: '',
      })
      const unprovRes = await resetUserPassword(
        new Request('http://localhost:3001/api/users/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: 'u_unprov', newPassword: 'ValidPassword123!' }),
        }),
      )
      expect(unprovRes.status).toBe(409)
      expect(mockDb.user.updateMany).not.toHaveBeenCalled()

      const oldEmpHash = hashPassword('OldPass123!')
      mockDb.user.findUnique.mockResolvedValueOnce({
        id: 'u_emp',
        email: 'emp@test.com',
        role: ROLES.EMPLOYEE,
        isActive: true,
        passwordHash: oldEmpHash,
      })
      mockDb.user.updateMany.mockResolvedValueOnce({ count: 1 })
      const okRes = await resetUserPassword(
        new Request('http://localhost:3001/api/users/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: 'u_emp', newPassword: 'ResetPass456!' }),
        }),
      )
      expect(okRes.status).toBe(200)
      const updateCall = mockDb.user.updateMany.mock.calls[0][0]
      expect(updateCall.where).toEqual({ id: 'u_emp', passwordHash: oldEmpHash })
      const updateCallData = updateCall.data
      const updatedHash = updateCallData.passwordHash
      expect(updateCallData.tokenVersion).toEqual({ increment: 1 })
      expect(verifyPassword('ResetPass456!', updatedHash)).toBe(true)
      expect(verifyPassword('OldPass123!', updatedHash)).toBe(false)
      expect(JSON.stringify(mockLogAudit.mock.calls[0])).toContain(AUDIT_ACTIONS.PASSWORD_RESET)
    })

    it('session callback revokes mismatched/missing tokenVersion and never exposes tokenVersion on client session', async () => {
      const sessionCb = authOptions.callbacks?.session
      expect(sessionCb).toBeDefined()
      if (!sessionCb) return

      const baseSession = {
        expires: '2099-01-01T00:00:00.000Z',
        user: { id: '', name: 'Target User', email: 'emp@test.com', role: ROLES.EMPLOYEE, employeeId: 'e1', employeeCode: 'EMP-1' },
      }

      const baseUser = {
        id: 'u_emp',
        email: 'emp@test.com',
        emailVerified: null,
        name: 'Target User',
        role: ROLES.EMPLOYEE,
        employeeId: 'e1',
        employeeCode: 'EMP-1',
      }

      // Matching tokenVersion + active UserSession succeeds without exposing tokenVersion
      mockDb.user.findUnique.mockResolvedValueOnce({ isActive: true, tokenVersion: 2 })
      mockDb.userSession.findUnique.mockResolvedValueOnce({
        id: 'sess_emp_1',
        userId: 'u_emp',
        createdAt: new Date(Date.now() - 60_000),
        lastActivityAt: new Date(Date.now() - 30_000),
        absoluteExpiresAt: new Date(Date.now() + 11 * 60 * 60 * 1000),
        revokedAt: null,
      })
      const validSession = await sessionCb({
        session: { ...baseSession, user: { ...baseSession.user } },
        token: { sub: 'u_emp', role: ROLES.EMPLOYEE, tokenVersion: 2, sid: 'sid_emp_1' },
        user: baseUser,
        newSession: undefined,
        trigger: 'update',
      })
      expect((validSession as { user?: { id?: string } }).user?.id).toBe('u_emp')
      expect(JSON.stringify(validSession)).not.toContain('tokenVersion')

      // Revoked (stale) tokenVersion clears user
      mockDb.user.findUnique.mockResolvedValueOnce({ isActive: true, tokenVersion: 3 })
      const revokedSession = await sessionCb({
        session: { ...baseSession, user: { ...baseSession.user } },
        token: { sub: 'u_emp', role: ROLES.EMPLOYEE, tokenVersion: 2, sid: 'sid_emp_1' },
        user: baseUser,
        newSession: undefined,
        trigger: 'update',
      })
      expect((revokedSession as { user?: unknown }).user).toBeUndefined()
      expect(JSON.stringify(revokedSession)).not.toContain('tokenVersion')

      // Missing tokenVersion clears user
      const missingVersionSession = await sessionCb({
        session: { ...baseSession, user: { ...baseSession.user } },
        token: { sub: 'u_emp', role: ROLES.EMPLOYEE },
        user: baseUser,
        newSession: undefined,
        trigger: 'update',
      })
      expect((missingVersionSession as { user?: unknown }).user).toBeUndefined()
    })
  })

  describe('POST /api/employees (Employee Profile Creation without Login)', () => {
    it('allows HR to create an employee profile without password and leaves login unprovisioned', async () => {
      currentAuth = { userId: 'u_hr', role: ROLES.HR, employeeId: 'e_hr', name: 'HR User' }
      currentAdminIds = ['comp_1']
      mockDb.user.findUnique.mockResolvedValueOnce(null)
      mockDb.employee.findUnique.mockResolvedValueOnce(null)
      mockDb.company.findUnique.mockResolvedValueOnce({ id: 'comp_1' })
      mockDb.user.create.mockResolvedValueOnce({ id: 'u_new_emp' })
      mockDb.employee.create.mockResolvedValueOnce({ id: 'emp_new' })

      const res = await createEmployee(
        new Request('http://localhost:3001/api/employees', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Profile Only',
            email: 'profile.only@test.com',
            employeeCode: 'LQS-999',
            companyId: 'comp_1',
            designation: 'Analyst',
          }),
        }),
      )
      expect(res.status).toBe(201)
      expect(mockDb.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          email: 'profile.only@test.com',
          passwordHash: '',
          isActive: false,
          role: ROLES.EMPLOYEE,
        }),
      })
    })

    it('preserves Phase 12 role rules (HR cannot set role; COMPANY_ADMIN cannot assign SUPER_ADMIN)', async () => {
      currentAuth = { userId: 'u_hr', role: ROLES.HR, employeeId: 'e_hr', name: 'HR User' }
      currentAdminIds = ['comp_1']
      const hrRes = await createEmployee(
        new Request('http://localhost:3001/api/employees', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Blocked Role',
            email: 'blocked@test.com',
            employeeCode: 'LQS-998',
            companyId: 'comp_1',
            designation: 'Analyst',
            role: ROLES.COMPANY_ADMIN,
          }),
        }),
      )
      expect(hrRes.status).toBe(403)

      currentAuth = { userId: 'u_ca', role: ROLES.COMPANY_ADMIN, employeeId: 'e_ca', name: 'Company Admin' }
      const caRes = await createEmployee(
        new Request('http://localhost:3001/api/employees', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Blocked Super',
            email: 'blocked.super@test.com',
            employeeCode: 'LQS-997',
            companyId: 'comp_1',
            designation: 'Analyst',
            role: ROLES.SUPER_ADMIN,
          }),
        }),
      )
      expect(caRes.status).toBe(403)
    })
  })
})
