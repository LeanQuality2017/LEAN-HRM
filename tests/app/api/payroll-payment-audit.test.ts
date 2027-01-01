import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { ROLES, PAYROLL_STATUS, AUDIT_ACTIONS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db = {
    company: { findUnique: vi.fn() },
    companyPayRule: { findUnique: vi.fn() },
    companyPayRuleVersion: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findUnique: vi.fn(), count: vi.fn() },
    employee: { findMany: vi.fn(), findUnique: vi.fn() },
    payroll: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    payrollRun: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    payrollLine: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), aggregate: vi.fn() },
    payrollAdjustment: { findMany: vi.fn().mockResolvedValue([]) },
    attendanceSummary: { findMany: vi.fn().mockResolvedValue([]) },
    fullAndFinalCase: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
    notification: { create: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_pay_1' }), findFirst: vi.fn().mockResolvedValue(null) },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings)
      if (sql.includes('"PayrollRun"') && values[0]) {
        const run = await db.payrollRun.findUnique({ where: { id: String(values[0]) } })
        return run ? [run] : []
      }
      return []
    }),
    $executeRaw: vi.fn().mockResolvedValue(0),
    $transaction: vi.fn(async (cb: (tx: typeof db) => Promise<unknown>) => cb(db)),
  }
  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (val: AuthContext | null) => {
      currentAuth = val
    },
  }
})

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (roles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (roles && roles.length > 0 && !roles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return auth
    }),
    getScopedCompanyIds: vi.fn().mockResolvedValue(['comp_1']),
    assertCompanyInScope: vi.fn(),
    verifySuperadminStepUp: vi.fn().mockResolvedValue(true),
  }
})
vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: vi.fn().mockReturnValue(true),
}))
vi.mock('@/lib/payroll/exceptions', () => ({
  getUnresolvedAttendanceExceptions: vi.fn().mockResolvedValue([]),
}))

describe('Payroll payment audit trail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
    mockDb.payrollLine.aggregate.mockResolvedValue({
      _sum: {
        gross: new Prisma.Decimal('50000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('50000.00'),
      },
    })
    mockDb.company.findUnique.mockResolvedValue({
      id: 'comp_1',
      timezone: 'Asia/Kolkata',
      payRule: {
        workingDaysBasis: 'CALENDAR',
        lopDivisor: null,
        otMultiplier: new Prisma.Decimal('1.50'),
        payrollCutoffDay: 25,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        lopDeductionMode: 'GROSS',
      },
    })
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      workingDaysBasis: 'CALENDAR',
      lopDivisor: null,
      otMultiplier: new Prisma.Decimal('1.50'),
      payrollCutoffDay: 25,
      regularisationWindowDays: 7,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      lopDeductionMode: 'GROSS',
    })
    mockDb.companyPayRuleVersion.findMany.mockResolvedValue([])
  })

  it('rejects PAID without paymentMode with 400 and exact message', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    const req = new Request('http://localhost:3001/api/payroll?runId=run_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PAID,
        paymentReference: 'UTR123456',
        email: 'sa@unihr.test',
        password: 'pass',
      }),
    })
    const res = await PATCH(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toContain('Payment mode is required when marking payroll as PAID')
  })

  it('rejects PAID without paymentReference with 400 and exact message', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    const req = new Request('http://localhost:3001/api/payroll?runId=run_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PAID,
        paymentMode: 'BANK_TRANSFER',
        email: 'sa@unihr.test',
        password: 'pass',
      }),
    })
    const res = await PATCH(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toContain('Payment reference (UTR / cheque / voucher) is required when marking payroll as PAID')
  })

  it('persists paymentMode, paymentReference, paidByUserId on PayrollRun + synced Payroll while redacting them from PAYROLL_PAY audit metadata', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    const existingRun = {
      id: 'run_1',
      companyId: 'comp_1',
      month: 10,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
      preparedById: 'cadmin_1',
      totalGross: new Prisma.Decimal('100000.00'),
      totalDeductions: new Prisma.Decimal('5000.00'),
      totalStatutory: new Prisma.Decimal('2000.00'),
      totalNet: new Prisma.Decimal('93000.00'),
      lockedAt: new Date('2026-11-01T00:00:00Z'),
      processedAt: new Date('2026-11-02T00:00:00Z'),
      paidAt: null,
      lines: [{ employeeId: 'emp_1' }],
    }
    mockDb.payrollRun.findUnique.mockResolvedValue(existingRun)
    mockDb.payrollLine.findMany
      .mockResolvedValueOnce(existingRun.lines)
      .mockResolvedValueOnce([])
    mockDb.payrollRun.update.mockResolvedValueOnce({
      ...existingRun,
      status: PAYROLL_STATUS.PAID,
      paidAt: new Date(),
      paymentMode: 'UPI',
      paymentReference: '432198765432',
      paidByUserId: 'sa_1',
    })
    mockDb.payroll.updateMany.mockResolvedValueOnce({ count: 1 })
    mockDb.employee.findMany
      .mockResolvedValueOnce([
        {
          id: 'emp_1',
          employeeCode: 'EMP001',
          joinedAt: new Date('2025-01-01T00:00:00Z'),
          exitDate: null,
          status: 'ACTIVE',
          assignments: [
            {
              companyId: 'comp_1',
              isActive: true,
              joinedAt: new Date('2025-01-01T00:00:00Z'),
              endedAt: null,
            },
          ],
        },
      ])
      .mockResolvedValueOnce([])

    const req = new Request('http://localhost:3001/api/payroll?runId=run_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PAID,
        paymentMode: 'UPI',
        paymentReference: '432198765432',
        email: 'sa@unihr.test',
        password: 'pass',
      }),
    })
    const res = await PATCH(req)
    expect(res.status).toBe(200)

    expect(mockDb.payrollRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run_1' },
        data: expect.objectContaining({
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'UPI',
          paymentReference: '432198765432',
          paidByUserId: 'sa_1',
        }),
      })
    )
    expect(mockDb.payroll.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'UPI',
          paymentReference: '432198765432',
          paidByUserId: 'sa_1',
        }),
      })
    )

    const payAuditCall = mockDb.auditLog.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { data?: { action?: string } })?.data?.action === AUDIT_ACTIONS.PAYROLL_PAY
    )
    expect(payAuditCall).toBeDefined()
    const meta = JSON.parse((payAuditCall![0] as { data: { meta: string } }).data.meta)
    expect(meta).not.toHaveProperty('paymentMode')
    expect(meta).not.toHaveProperty('paymentReference')
    expect(meta).not.toHaveProperty('paidByUserId')
    expect(meta).not.toHaveProperty('totalNet')
    expect(meta.actorId).toBe('sa_1')
    expect(meta.month).toBe(10)
    expect(meta.year).toBe(2026)
  })

  it('persists paymentMode, paymentReference, paidByUserId on legacy Payroll while redacting payment and netPay values from PAYROLL_PAY audit metadata', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'sa_1', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    // Step-up resolves the period owner before the transition reads the legacy amounts.
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.payroll.findUnique.mockResolvedValueOnce({
      year: 2026, month: 10,
      employee: { status: 'ACTIVE', joinedAt: new Date('2025-01-01'), exitDate: null,
        assignments: [{ companyId: 'comp_1', isActive: true, endedAt: null }] },
    })
    mockDb.payroll.findUnique.mockResolvedValueOnce({
      id: 'pay_legacy_1',
      employeeId: 'emp_1',
      month: 10,
      year: 2026,
      basic: new Prisma.Decimal('40000.00'),
      allowances: new Prisma.Decimal('10000.00'),
      deductions: new Prisma.Decimal('2000.00'),
      netPay: new Prisma.Decimal('48000.00'),
      status: PAYROLL_STATUS.PROCESSED,
      paidAt: null,
      employee: {
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        exitDate: null,
        status: 'ACTIVE',
        assignments: [{ companyId: 'comp_1', isActive: true, joinedAt: new Date('2025-01-01T00:00:00.000Z'), endedAt: null }],
      },
    })
    mockDb.$queryRaw
      .mockResolvedValueOnce([{ lockTimeout: '5000ms' }])
      .mockResolvedValueOnce([{ id: 'assign_1' }])
      .mockResolvedValueOnce([
        {
          id: 'pay_legacy_1',
          employeeId: 'emp_1',
          month: 10,
          year: 2026,
          basic: new Prisma.Decimal('40000.00'),
          allowances: new Prisma.Decimal('10000.00'),
          deductions: new Prisma.Decimal('2000.00'),
          netPay: new Prisma.Decimal('48000.00'),
          status: PAYROLL_STATUS.PROCESSED,
          paidAt: null,
        },
      ])
    mockDb.payroll.updateMany.mockResolvedValueOnce({ count: 1 })
    mockDb.payroll.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'pay_legacy_1',
      employeeId: 'emp_1',
      month: 10,
      year: 2026,
      basic: new Prisma.Decimal('40000.00'),
      allowances: new Prisma.Decimal('10000.00'),
      deductions: new Prisma.Decimal('2000.00'),
      netPay: new Prisma.Decimal('48000.00'),
      status: PAYROLL_STATUS.PAID,
      paidAt: new Date(),
      paymentMode: 'CASH',
      paymentReference: 'CV-2026-0099',
      paidByUserId: 'sa_1',
    })
    mockDb.employee.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'emp_1',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        exitDate: null,
        status: 'ACTIVE',
        assignments: [{ companyId: 'comp_1', isActive: true, isPrimary: true, joinedAt: new Date('2025-01-01T00:00:00.000Z'), endedAt: null }],
      })
      .mockResolvedValueOnce({
        userId: 'usr_emp_1',
        user: { email: 'emp@unihr.test', name: 'Emp' },
      })

    const req = new Request('http://localhost:3001/api/payroll?id=pay_legacy_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: PAYROLL_STATUS.PAID,
        paymentMode: 'CASH',
        paymentReference: 'CV-2026-0099',
        email: 'sa@unihr.test',
        password: 'pass',
      }),
    })
    const res = await PATCH(req)
    expect(res.status).toBe(200)

    expect(mockDb.payroll.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pay_legacy_1', status: PAYROLL_STATUS.PROCESSED },
        data: expect.objectContaining({
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'CASH',
          paymentReference: 'CV-2026-0099',
          paidByUserId: 'sa_1',
        }),
      })
    )

    const payAuditCall = mockDb.auditLog.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { data?: { action?: string } })?.data?.action === AUDIT_ACTIONS.PAYROLL_PAY
    )
    expect(payAuditCall).toBeDefined()
    const meta = JSON.parse((payAuditCall![0] as { data: { meta: string } }).data.meta)
    expect(meta).not.toHaveProperty('paymentMode')
    expect(meta).not.toHaveProperty('paymentReference')
    expect(meta).not.toHaveProperty('paidByUserId')
    expect(meta).not.toHaveProperty('netPay')
    expect(meta.actorId).toBe('sa_1')
    expect(meta.month).toBe(10)
    expect(meta.year).toBe(2026)
  })

  it('does NOT require paymentMode or paymentReference for LOCKED or PROCESSED transitions', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'ca_1', role: ROLES.COMPANY_ADMIN, employeeId: null, name: 'Company Admin' })

    const existingRun = {
      id: 'run_2',
      companyId: 'comp_1',
      month: 1,
      year: 2026,
      status: PAYROLL_STATUS.LOCKED,
      totalGross: new Prisma.Decimal('50000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('50000.00'),
      lockedAt: new Date('2026-02-01T00:00:00Z'),
      processedAt: null,
      paidAt: null,
      lines: [],
    }
    mockDb.payrollRun.findUnique.mockResolvedValue(existingRun)
    mockDb.payrollLine.findMany
      .mockResolvedValueOnce(existingRun.lines)
      .mockResolvedValueOnce([])
    mockDb.payrollRun.update.mockResolvedValueOnce({
      ...existingRun,
      status: PAYROLL_STATUS.PROCESSED,
      processedAt: new Date(),
    })
    mockDb.payroll.updateMany.mockResolvedValueOnce({ count: 1 })

    const req = new Request('http://localhost:3001/api/payroll?runId=run_2', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: PAYROLL_STATUS.PROCESSED }),
    })
    const res = await PATCH(req)
    expect(res.status).toBe(200)
  })

  it('still enforces SUPER_ADMIN-only for PAID: HR and COMPANY_ADMIN receive 403', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')

    setAuthContext({ userId: 'hr_1', role: ROLES.HR, employeeId: null, name: 'HR' })
    const hrRes = await PATCH(
      new Request('http://localhost:3001/api/payroll?runId=run_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-1',
          email: 'hr@unihr.test',
          password: 'pass',
        }),
      })
    )
    expect(hrRes.status).toBe(403)

    setAuthContext({ userId: 'ca_1', role: ROLES.COMPANY_ADMIN, employeeId: null, name: 'Company Admin' })
    const caRes = await PATCH(
      new Request('http://localhost:3001/api/payroll?runId=run_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: PAYROLL_STATUS.PAID,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: 'UTR-2',
          email: 'ca@unihr.test',
          password: 'pass',
        }),
      })
    )
    expect(caRes.status).toBe(403)
  })
})
