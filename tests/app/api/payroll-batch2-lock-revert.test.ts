import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  const db = {
    company: { findUnique: vi.fn().mockResolvedValue({ id: 'comp_1', timezone: 'Asia/Kolkata' }) },
    payrollRun: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    payrollLine: { findMany: vi.fn().mockResolvedValue([]) },
    payroll: { updateMany: vi.fn() },
    payrollAdjustment: { updateMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    latePunchQueue: { updateMany: vi.fn(), update: vi.fn() },
    attendance: { findUnique: vi.fn(), update: vi.fn() },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit_id' }) },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(async (cb: any) => cb(db)),
  }
  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (val: AuthContext | null) => { currentAuth = val },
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
  }
})

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
}))

describe('2.4 Attendance Lock at PROCESSED + Super Admin Revert (Spec 4.e)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAuthContext(null)
  })

  it('rejects attendance edit with 409 when payroll for that month is PROCESSED', async () => {
    const { PATCH } = await import('@/app/api/attendance/route')
    setAuthContext({ userId: 'usr_admin', role: ROLES.COMPANY_ADMIN, employeeId: null, name: 'Admin' })

    mockDb.attendance.findUnique.mockResolvedValue({
      id: 'att_1',
      companyId: 'comp_1',
      employeeId: 'emp_1',
      date: new Date('2026-11-10T00:00:00.000Z'),
      status: 'PRESENT',
    })

    // PayrollRun for Nov 2026 is PROCESSED
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_nov',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
    })

    const req = new Request('http://localhost:3001/api/attendance?id=att_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'HALF_DAY' }),
    })

    const res = await PATCH(req)
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/Attendance locked: payroll for 11\/2026 is PROCESSED/i)
  })

  it('rejects attendance edit with 409 when payroll for that month is PAID', async () => {
    const { PATCH } = await import('@/app/api/attendance/route')
    setAuthContext({ userId: 'usr_admin', role: ROLES.COMPANY_ADMIN, employeeId: null, name: 'Admin' })

    mockDb.attendance.findUnique.mockResolvedValue({
      id: 'att_1',
      companyId: 'comp_1',
      employeeId: 'emp_1',
      date: new Date('2026-11-10T00:00:00.000Z'),
      status: 'PRESENT',
    })

    // PayrollRun for Nov 2026 is PAID
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_nov',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PAID,
    })

    const req = new Request('http://localhost:3001/api/attendance?id=att_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'HALF_DAY' }),
    })

    const res = await PATCH(req)
    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/Attendance locked: payroll for 11\/2026 is PAID/i)
  })

  it('allows SUPER_ADMIN to revert PROCESSED run to DRAFT with valid reason (and writes audit log)', async () => {
    const { POST } = await import('@/app/api/payroll/[id]/revert/route')
    setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    const existingRun = {
      id: 'run_nov',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
    }
    mockDb.payrollRun.findUnique
      .mockResolvedValueOnce(existingRun)
      .mockResolvedValueOnce({
        ...existingRun,
        status: PAYROLL_STATUS.DRAFT,
        processedAt: null,
      })
    mockDb.payrollRun.updateMany.mockResolvedValueOnce({ count: 1 })
    mockDb.payrollLine.findMany.mockResolvedValueOnce([])

    const req = new Request('http://localhost:3001/api/payroll/run_nov/revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Overtime adjustment required for support team' }),
    })

    const res = await POST(req, { params: Promise.resolve({ id: 'run_nov' }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.data.status).toBe(PAYROLL_STATUS.DRAFT)

    expect(mockDb.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'PAYROLL_REVERT',
          userId: 'usr_super',
          entityId: 'run_nov',
        }),
      })
    )
  })

  it('rejects revert of a PAID payroll run with 400', async () => {
    const { POST } = await import('@/app/api/payroll/[id]/revert/route')
    setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_paid',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PAID,
    })

    const req = new Request('http://localhost:3001/api/payroll/run_paid/revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Attempting to revert a paid run' }),
    })

    const res = await POST(req, { params: Promise.resolve({ id: 'run_paid' }) })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/Paid payroll records are immutable/i)
  })

  it('rejects revert when reason is shorter than 5 characters', async () => {
    const { POST } = await import('@/app/api/payroll/[id]/revert/route')
    setAuthContext({ userId: 'usr_super', role: ROLES.SUPER_ADMIN, employeeId: null, name: 'Super Admin' })

    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_proc',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
    })

    const req = new Request('http://localhost:3001/api/payroll/run_proc/revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'fix' }),
    })

    const res = await POST(req, { params: Promise.resolve({ id: 'run_proc' }) })
    expect(res.status).toBe(400)
  })

  it('allows COMPANY_ADMIN in scope to revert PROCESSED run before PAID, and rejects HR with 403', async () => {
    const { POST } = await import('@/app/api/payroll/[id]/revert/route')
    setAuthContext({ userId: 'usr_hr', role: ROLES.HR, employeeId: null, name: 'HR' })

    const reqHr = new Request('http://localhost:3001/api/payroll/run_proc/revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Attempted revert by HR' }),
    })
    const resHr = await POST(reqHr, { params: Promise.resolve({ id: 'run_proc' }) })
    expect(resHr.status).toBe(403)

    setAuthContext({ userId: 'usr_cadmin', role: ROLES.COMPANY_ADMIN, employeeId: null, name: 'Admin' })
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_proc',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.PROCESSED,
    })
    mockDb.payrollRun.update.mockResolvedValue({
      id: 'run_proc',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.DRAFT,
      processedAt: null,
    })
    mockDb.payrollAdjustment.findMany.mockResolvedValue([])

    const reqAdmin = new Request('http://localhost:3001/api/payroll/run_proc/revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Company Admin pre-paid revert' }),
    })
    const resAdmin = await POST(reqAdmin, { params: Promise.resolve({ id: 'run_proc' }) })
    expect(resAdmin.status).toBe(200)
  })

  it('unlocks attendance mutation once reverted to DRAFT', async () => {
    const { PATCH } = await import('@/app/api/attendance/route')
    setAuthContext({ userId: 'usr_admin', role: ROLES.COMPANY_ADMIN, employeeId: null, name: 'Admin' })

    mockDb.attendance.findUnique.mockResolvedValue({
      id: 'att_1',
      companyId: 'comp_1',
      employeeId: 'emp_1',
      date: new Date('2026-11-10T00:00:00.000Z'),
      status: 'PRESENT',
    })

    // PayrollRun is now in DRAFT status after revert
    mockDb.payrollRun.findUnique.mockResolvedValue({
      id: 'run_nov',
      companyId: 'comp_1',
      month: 11,
      year: 2026,
      status: PAYROLL_STATUS.DRAFT,
    })

    mockDb.attendance.update.mockResolvedValue({
      id: 'att_1',
      status: 'HALF_DAY',
    })

    const req = new Request('http://localhost:3001/api/attendance?id=att_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'HALF_DAY' }),
    })

    const res = await PATCH(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
  })
})
