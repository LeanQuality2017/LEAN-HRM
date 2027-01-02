import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db = {
    user: { findUnique: vi.fn(), update: vi.fn() },
    employee: { findUnique: vi.fn(), findMany: vi.fn() },
    company: { findUnique: vi.fn() },
    companyPayRule: { findUnique: vi.fn() },
    payroll: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    payrollRun: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    payrollLine: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    fullAndFinalCase: { findFirst: vi.fn().mockResolvedValue(null) },
    notification: { create: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_test_id' }) },
    userCompanyScope: { findMany: vi.fn() },
    employeeCompanyAssignment: { findMany: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(1),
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
  }
})

describe('FIX 1.1: PAID payroll immutability and separation of duties', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
  })

  it('rejects any edit on a PAID payroll record with 400 even if body.status is omitted', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    mockDb.payroll.findUnique.mockResolvedValueOnce({
      id: 'pay_paid_1',
      employeeId: 'emp_1',
      basic: '50000.00',
      allowances: '10000.00',
      deductions: '5000.00',
      netPay: '55000.00',
      status: PAYROLL_STATUS.PAID,
      paidAt: new Date(),
      employee: { assignments: [{ companyId: 'comp_1' }] },
    })

    const req = new Request('http://localhost:3001/api/payroll?id=pay_paid_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@unihr.local',
        password: 'Password123!',
        basic: '60000.00', // Modifying basic on a PAID record without sending status
      }),
    })

    const res = await PATCH(req)
    const json = await res.json()

    expect(res.status).toBe(400)
    expect(json.error).toContain('Paid payroll records are immutable')
  })

  it('rejects finalizing a payroll run when the approver has their own employee row in the run (separation of duties)', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    // Approver is Super Admin AND has employeeId 'emp_super_1'
    setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: 'emp_super_1', name: 'Super Admin' })

    mockDb.payrollRun.findUnique.mockResolvedValueOnce({ companyId: 'comp_1' }) // Step-up scope only
    mockDb.payrollRun.findUnique.mockResolvedValueOnce({
      id: 'run_processed_1',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
      lines: [
        { id: 'line_1', employeeId: 'emp_other_2', net: '50000.00' },
        { id: 'line_2', employeeId: 'emp_super_1', net: '80000.00' }, // Includes own row!
      ],
    })

    const req = new Request('http://localhost:3001/api/payroll?runId=run_processed_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@unihr.local',
        password: 'Password123!',
        status: PAYROLL_STATUS.PAID, // Transition to PAID
        paymentMode: 'BANK_TRANSFER',
        paymentReference: 'UTR-FIX11-001',
      }),
    })

    const res = await PATCH(req)
    const json = await res.json()

    expect(res.status).toBe(403)
    expect(json.error).toContain('approver cannot finalize a payroll run that includes their own employee record')
  })

  it('rejects editing a PROCESSED payroll record (400) and allows DRAFT edit with redacted audit log', async () => {
    const { PATCH } = await import('@/app/api/payroll/route')
    setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    // PROCESSED edit must be denied per 2026-12-30 Owner-Approved Decision
    mockDb.payroll.findUnique.mockResolvedValueOnce({
      id: 'pay_proc_1',
      employeeId: 'emp_1',
      month: 6,
      year: 2026,
      basic: '50000.00',
      allowances: '10000.00',
      deductions: '5000.00',
      netPay: '55000.00',
      status: PAYROLL_STATUS.PROCESSED,
      paidAt: null,
      employee: { assignments: [{ companyId: 'comp_1', isActive: true }] },
    })

    const procRes = await PATCH(
      new Request('http://localhost:3001/api/payroll?id=pay_proc_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          basic: '55000.00',
        }),
      })
    )
    expect(procRes.status).toBe(400)
    expect(mockDb.payroll.updateMany).not.toHaveBeenCalled()
    expect(mockDb.auditLog.create).not.toHaveBeenCalled()

    // DRAFT edit succeeds and records a redacted audit log entry with companyId
    mockDb.company.findUnique.mockResolvedValueOnce({ id: 'comp_1' })
    mockDb.payroll.findUniqueOrThrow.mockResolvedValueOnce({
      id: 'pay_draft_1',
      employeeId: 'emp_1',
      month: 6,
      year: 2026,
      basic: '55000.00',
      allowances: '10000.00',
      deductions: '5000.00',
      netPay: '60000.00',
      status: PAYROLL_STATUS.DRAFT,
    })
    mockDb.payroll.findUnique.mockResolvedValueOnce({
      id: 'pay_draft_1',
      employeeId: 'emp_1',
      month: 6,
      year: 2026,
      basic: '50000.00',
      allowances: '10000.00',
      deductions: '5000.00',
      netPay: '55000.00',
      status: PAYROLL_STATUS.DRAFT,
      paidAt: null,
      employee: { assignments: [{ companyId: 'comp_1', isActive: true }] },
    })
    mockDb.employee.findUnique.mockResolvedValueOnce({
      id: 'emp_1',
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      exitDate: null,
      status: 'ACTIVE',
      assignments: [{ companyId: 'comp_1', isActive: true, isPrimary: true, joinedAt: new Date('2025-01-01T00:00:00.000Z'), endedAt: null }],
    })
    mockDb.$queryRaw
      .mockResolvedValueOnce([{ lockTimeout: '5000ms' }])
      .mockResolvedValueOnce([{ id: 'assign_1' }])
      .mockResolvedValueOnce([]) // No matching company run for this legacy-only edit
      .mockResolvedValueOnce([
        {
          id: 'pay_draft_1',
          employeeId: 'emp_1',
          month: 6,
          year: 2026,
          basic: '50000.00',
          allowances: '10000.00',
          deductions: '5000.00',
          netPay: '55000.00',
          status: PAYROLL_STATUS.DRAFT,
          paidAt: null,
        },
      ])

    const draftRes = await PATCH(
      new Request('http://localhost:3001/api/payroll?id=pay_draft_1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          basic: '55000.00',
        }),
      })
    )
    expect(draftRes.status).toBe(200)
    const locks = mockDb.$queryRaw.mock.calls.map(([sql]) => sql.join(' '))
    expect(locks[1]).toMatch(/EmployeeCompanyAssignment[\s\S]*FOR SHARE/)
    expect(locks[2]).toMatch(/FROM "PayrollRun"[\s\S]*FOR UPDATE/)
    expect(locks[3]).toMatch(/FROM "Payroll"[\s\S]*FOR UPDATE/)

    expect(mockDb.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'usr_super',
          action: 'PAYROLL_MANUAL_EDIT',
          entity: 'Payroll',
          entityId: 'pay_draft_1',
          companyId: 'comp_1',
        }),
      })
    )
    const callArgs = mockDb.auditLog.create.mock.calls[0][0]
    const parsedMeta = JSON.parse(callArgs.data.meta)
    expect(parsedMeta.actorId).toBe('usr_super')
    expect(parsedMeta.before).not.toHaveProperty('basic')
    expect(parsedMeta.after).not.toHaveProperty('basic')
    expect(callArgs.data.meta).not.toContain('50000.00')
    expect(callArgs.data.meta).not.toContain('55000.00')
  })
})

