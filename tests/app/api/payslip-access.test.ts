import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET as getPayslipPdf } from '@/app/api/payroll/[id]/pdf/route'
import { GET as listPayroll } from '@/app/api/payroll/route'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import type { AuthContext } from '@/lib/api-auth'

const { mockDb, getAuthContext, setAuthContext } = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null

  const db = {
    payroll: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    payrollLine: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    userCompanyScope: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    employeeCompanyAssignment: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  }

  return {
    mockDb: db,
    getAuthContext: () => currentAuth,
    setAuthContext: (ctx: Partial<AuthContext> | null) => {
      currentAuth = ctx
        ? ({
            userId: ctx.userId || 'u_emp_1',
            role: ctx.role || ROLES.EMPLOYEE,
            employeeId: ctx.employeeId !== undefined ? ctx.employeeId : 'emp_1',
            name: ctx.name || 'Test User',
          } as AuthContext)
        : null
    },
  }
})

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
}))

vi.mock('@/lib/api-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-auth')>()
  return {
    ...actual,
    requireAuth: vi.fn(async (allowedRoles?: string[]) => {
      const auth = getAuthContext()
      if (!auth) throw new actual.ApiError(401, 'Unauthorized')
      if (allowedRoles && !allowedRoles.includes(auth.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return auth
    }),
  }
})

describe('FIX 1.3: Payslip Access Control & Visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('a) allows an EMPLOYEE who owns the PAID payslip to download their own PDF and hides PROCESSED payslips with 404', async () => {
    setAuthContext({
      userId: 'u_mgr_1',
      role: ROLES.EMPLOYEE,
      employeeId: 'emp_mgr_1',
    })

    const processedPayslip = {
      id: 'pay_mgr_proc',
      employeeId: 'emp_mgr_1',
      month: 11,
      year: 2026,
      gross: 80000,
      basic: 50000,
      allowances: 30000,
      deductions: 5000,
      netPay: 75000,
      status: PAYROLL_STATUS.PROCESSED,
      employee: {
        id: 'emp_mgr_1',
        userId: 'u_mgr_1',
        employeeCode: 'EMP-MGR',
        user: { id: 'u_mgr_1', name: 'Manager Bob', email: 'mgr@test.com' },
        assignments: [{ isPrimary: true, company: { name: 'Alpha Corp', code: 'ALP' } }],
      },
    }

    mockDb.payroll.findUnique.mockResolvedValueOnce(processedPayslip)

    const procReq = new Request('http://localhost:3000/api/payroll/pay_mgr_proc/pdf')
    const procRes = await getPayslipPdf(procReq, { params: Promise.resolve({ id: 'pay_mgr_proc' }) })
    expect(procRes.status).toBe(404)

    const paidPayslip = {
      ...processedPayslip,
      id: 'pay_mgr_1',
      status: PAYROLL_STATUS.PAID,
    }

    mockDb.payroll.findUnique.mockResolvedValueOnce(paidPayslip)

    const req = new Request('http://localhost:3000/api/payroll/pay_mgr_1/pdf')
    const res = await getPayslipPdf(req, { params: Promise.resolve({ id: 'pay_mgr_1' }) })

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/pdf')
  })

  it('b) returns 404 for an employee owner attempting to access a DRAFT payslip PDF (not 403 or 200)', async () => {
    setAuthContext({
      userId: 'u_emp_1',
      role: ROLES.EMPLOYEE,
      employeeId: 'emp_1',
    })

    const draftPayslip = {
      id: 'pay_draft_1',
      employeeId: 'emp_1',
      month: 11,
      year: 2026,
      gross: 50000,
      basic: 30000,
      allowances: 20000,
      deductions: 2000,
      netPay: 48000,
      status: PAYROLL_STATUS.DRAFT,
      employee: {
        id: 'emp_1',
        userId: 'u_emp_1',
        employeeCode: 'EMP-001',
        user: { id: 'u_emp_1', name: 'John Doe', email: 'emp@test.com' },
        assignments: [{ isPrimary: true, company: { name: 'Alpha Corp', code: 'ALP' } }],
      },
    }

    mockDb.payroll.findUnique.mockResolvedValue(draftPayslip)

    const req = new Request('http://localhost:3000/api/payroll/pay_draft_1/pdf')
    const res = await getPayslipPdf(req, { params: Promise.resolve({ id: 'pay_draft_1' }) })

    expect(res.status).toBe(404)
    const data = await res.json()
    expect(data.error).toBe('Payslip not found')
  })

  it('b-2) GET /api/payroll list filters out DRAFT records for non-HR/Admin employees', async () => {
    setAuthContext({
      userId: 'u_emp_1',
      role: ROLES.EMPLOYEE,
      employeeId: 'emp_1',
    })

    mockDb.payrollLine.count.mockResolvedValue(0)
    mockDb.payroll.count.mockResolvedValue(0)
    mockDb.payroll.findMany.mockResolvedValue([])

    const req = new Request('http://localhost:3000/api/payroll')
    await listPayroll(req)

    // Check whereLine filter on payrollLine.count
    expect(mockDb.payrollLine.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        employeeId: 'emp_1',
        run: expect.objectContaining({
          status: PAYROLL_STATUS.PAID,
        }),
      }),
    })

    // Check fallback whereLegacy filter
    expect(mockDb.payroll.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        employeeId: 'emp_1',
        status: PAYROLL_STATUS.PAID,
      }),
    })
  })

  it("c) returns 404 when an employee attempts to access another employee's payslip PDF (non-disclosure)", async () => {
    setAuthContext({
      userId: 'u_emp_1',
      role: ROLES.EMPLOYEE,
      employeeId: 'emp_1',
    })

    const otherPayslip = {
      id: 'pay_other_1',
      employeeId: 'emp_2',
      month: 11,
      year: 2026,
      gross: 60000,
      basic: 40000,
      allowances: 20000,
      deductions: 3000,
      netPay: 57000,
      status: PAYROLL_STATUS.PAID,
      employee: {
        id: 'emp_2',
        userId: 'u_other_2',
        employeeCode: 'EMP-002',
        user: { id: 'u_other_2', name: 'Other User', email: 'other@test.com' },
        assignments: [{ isPrimary: true, company: { name: 'Alpha Corp', code: 'ALP' } }],
      },
    }

    mockDb.payroll.findUnique.mockResolvedValue(otherPayslip)

    const req = new Request('http://localhost:3000/api/payroll/pay_other_1/pdf')
    const res = await getPayslipPdf(req, { params: Promise.resolve({ id: 'pay_other_1' }) })

    expect(res.status).toBe(404)
  })
})

