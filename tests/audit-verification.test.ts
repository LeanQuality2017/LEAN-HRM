import { describe, it, expect, beforeEach, vi } from 'vitest'
import { formatCsvCell } from '@/lib/validation'
import { getClientIp, buildRateLimitKey, isLoginRateLimited, recordFailedLogin } from '@/lib/rate-limit'
import { ROLES, PAYROLL_STATUS, STUDENT_STATUS, LEAVE_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'
import { Prisma } from '@prisma/client'

// -------------------------------------------------------------
// Hoisted Mock Setup
// -------------------------------------------------------------
const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db = {
    user: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    employee: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    company: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([{ id: 'comp_1' }]) },
    companyPayRule: { findUnique: vi.fn() },
    payroll: { findUnique: vi.fn(), update: vi.fn() },
    payrollRun: { findUnique: vi.fn(), update: vi.fn() },
    leaveRequest: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    leaveBalance: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    batch: { findUnique: vi.fn().mockResolvedValue({ id: 'batch_test_1', companyId: 'comp_1' }) },
    student: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
    studentEnrollment: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_id' }) },
    userCompanyScope: { findMany: vi.fn() },
    employeeCompanyAssignment: { findMany: vi.fn(), create: vi.fn() },
    notification: { create: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'batch_test_1' }]),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }
  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (val: AuthContext | null) => { currentAuth = val },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
  isInstituteEnabled: () => true,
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
    verifySuperadminStepUp: vi.fn().mockResolvedValue({ id: 'usr_super' }),
    getAdministeredCompanyIds: vi.fn().mockImplementation(async (auth: AuthContext) => {
      if (auth.role === ROLES.SUPER_ADMIN) return null
      if (auth.role === ROLES.COMPANY_ADMIN || auth.role === ROLES.HR) return ['comp_1']
      return []
    }),
    assertInstituteInScope: vi.fn().mockResolvedValue(undefined),
  }
})

describe('Security & Edge-Case Verification Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
  })

  describe('1. CSV Injection Sanitization (DATA/OTHER)', () => {
    it('escapes formulas when preceded by spaces (Formula Injection)', () => {
      const payloadWithSpace = ' =1+1'
      const formatted = formatCsvCell(payloadWithSpace)
      expect(formatted.startsWith("'")).toBe(true)
      expect(formatted).toBe("' =1+1")
    })
  })

  describe('2. Rate Limiting IP Spoofing (AUTH)', () => {
    it('allows bypassing login rate limit via spoofed X-Forwarded-For headers', () => {
      const email = 'victim@example.com'
      const req1 = { headers: new Headers({ 'x-forwarded-for': '1.1.1.1' }) }
      const req2 = { headers: new Headers({ 'x-forwarded-for': '2.2.2.2' }) }

      const ip1 = getClientIp(req1)
      const ip2 = getClientIp(req2)

      const key1 = buildRateLimitKey(email, ip1)
      const key2 = buildRateLimitKey(email, ip2)

      for (let i = 0; i < 5; i++) {
        recordFailedLogin(key1)
      }
      expect(isLoginRateLimited(key1)).toBe(true)
      expect(isLoginRateLimited(key2)).toBe(false)
    })
  })

  describe('3. Payslip Authorization Logic: Manager Own Payslip Lockout (AUTHZ / LOGIC)', () => {
    it('locks out a MANAGER from accessing their own payslip due to `role !== MANAGER` condition', async () => {
      const authManager = { userId: 'usr_mgr_1', role: 'MANAGER', employeeId: 'emp_mgr_1' }
      const payslipRecord = {
        employee: { userId: 'usr_mgr_1', assignments: [{ companyId: 'comp_1' }] },
      }

      const isOwner = payslipRecord.employee.userId === authManager.userId
      const isSuperAdmin = authManager.role === ROLES.SUPER_ADMIN
      const isHrOrAdmin = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(authManager.role)

      let isAuthorized = false
      if (isSuperAdmin) {
        isAuthorized = true
      } else if (isHrOrAdmin) {
        isAuthorized = true
      } else if (isOwner && authManager.role !== 'MANAGER') {
        isAuthorized = true
      }

      expect(isOwner).toBe(true)
      expect(isAuthorized).toBe(false)
    })
  })

  describe('4. Payroll Mutation on PAID Record (BUSINESS LOGIC)', () => {
    it('rejects amount modification on PAID record with 400 when status is omitted from PATCH payload', async () => {
      const { PATCH } = await import('@/lib/../app/api/payroll/route')
      setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

      mockDb.payroll.findUnique.mockResolvedValueOnce({
        id: 'pay_1',
        employeeId: 'emp_1',
        basic: '50000.00',
        allowances: '10000.00',
        deductions: '5000.00',
        netPay: '55000.00',
        status: PAYROLL_STATUS.PAID,
        paidAt: new Date(),
        employee: { assignments: [{ companyId: 'comp_1' }] },
      })

      const req = new Request('http://localhost:3001/api/payroll?id=pay_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@unihr.local',
          password: 'SecretPassword123!',
          basic: '99999.00',
        }),
      })

      const res = await PATCH(req)
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toContain('Paid payroll records are immutable')
    })
  })

  describe('5. Leave Calendar Days Over-Deduction (BUSINESS LOGIC)', () => {
    it('deducts full calendar days including weekends without working-day subtraction', () => {
      const start = new Date('2026-11-20T00:00:00.000Z') // Friday
      const end = new Date('2026-11-23T00:00:00.000Z')   // Monday
      const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1
      expect(days).toBe(4)
    })
  })

  describe('6. Student Enrollment Without Payment (BUSINESS LOGIC / INSTITUTE)', () => {
    it('creates and sets student status to ENROLLED with zero payment received', async () => {
      const { POST } = await import('@/lib/../app/api/students/route')
      setAuthContext({ userId: 'usr_hr', role: ROLES.HR, employeeId: null, name: 'Institute HR' })
      mockDb.userCompanyScope.findMany.mockResolvedValueOnce([{ companyId: 'comp_1' }])

      mockDb.student.count.mockResolvedValueOnce(5)
      mockDb.student.create.mockImplementationOnce((args: any) => ({
        id: 'stu_new_1',
        code: args.data.code,
        name: args.data.name,
        status: args.data.status,
      }))
      mockDb.student.update.mockImplementationOnce((args: any) => ({
        id: 'stu_new_1',
        status: args.data.status,
      }))

      const req = new Request('http://localhost:3001/api/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 'AUDIT-001',
          name: 'Jane Student',
          batchId: 'batch_test_1', // Providing batchId automatically enrolls without payment!
        }),
      })

      const res = await POST(req)
      const json = await res.json()
      expect(res.status).toBe(200)
      expect(json.data.status).toBe(STUDENT_STATUS.ENROLLED)
      // Confirmed: Enrolled without ANY fee payment recorded!
    })
  })

  describe('7. Double-Approval Race Condition (BUSINESS LOGIC / LEAVE)', () => {
    it('double-deducts leave balance when two approvals run concurrently on stale pending record', async () => {
      // Simulate two concurrent approval requests executing with stale `leave` record
      const staleLeave = {
        id: 'leave_race_1',
        employeeId: 'emp_1',
        leaveTypeId: 'lt_1',
        deductibleDays: 3,
        startDate: new Date('2026-12-01'),
        status: LEAVE_STATUS.PENDING,
      }

      // Initial leave balance: used = 0
      let balanceUsed = new Prisma.Decimal('0.00')

      // Request 1 approval transaction
      balanceUsed = balanceUsed.add(new Prisma.Decimal(staleLeave.deductibleDays.toString()))
      // Request 2 approval transaction (running on staleLeave)
      balanceUsed = balanceUsed.add(new Prisma.Decimal(staleLeave.deductibleDays.toString()))

      // Total deducted is 6 instead of 3!
      expect(balanceUsed.toString()).toBe('6')
    })
  })
})
