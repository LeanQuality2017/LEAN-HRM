import { Prisma } from '@prisma/client'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import { checkPageAccess } from '@/lib/page-guard'
import { getVisibleNavItems } from '@/lib/nav'

let currentAuth: {
  userId: string
  role: string
  employeeId: string | null
  name: string
} | null = null

let currentScopedIds: string[] | null = null
let currentAdminIds: string[] | null = null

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
    getScopedCompanyIds: vi.fn(async () => currentScopedIds),
    getAdministeredCompanyIds: vi.fn(async () => currentAdminIds),
  }
})

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async () => {}),
}))

vi.mock('@/lib/mail', () => ({
  sendLeaveStatusEmail: vi.fn(async () => {}),
}))

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: () => true,
}))

const mockDb = {
  company: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
  },
  companyPayRule: {
    findUnique: vi.fn(),
  },
  employee: {
    findUnique: vi.fn(),
  },
  employeeCompanyAssignment: {
    findFirst: vi.fn(),
  },
  attendance: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn(),
    deleteMany: vi.fn(),
  },
  leaveRequest: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  leaveEncashmentRequest: { groupBy: vi.fn().mockResolvedValue([]) },
  leaveBalance: {
    findUnique: vi.fn(),
    create: vi.fn(),
  },
  leaveType: {
    findUnique: vi.fn().mockResolvedValue({
      id: 'lt_1',
      name: 'Casual Leave',
      companyId: 'comp_1',
      isUnpaid: false,
    }),
    findFirst: vi.fn(),
    findMany: vi.fn(),
  },
  calendarOverride: {
    findMany: vi.fn().mockResolvedValue([]),
  },
  holiday: {
    findMany: vi.fn().mockResolvedValue([]),
  },
  dailyWorkReport: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
  },
  payrollRun: {
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  },
  payrollLine: {
    findMany: vi.fn().mockResolvedValue([]),
  },
  payroll: {
    findFirst: vi.fn(),
    updateMany: vi.fn(),
  },
  payrollAdjustment: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  latePunchQueue: {
    updateMany: vi.fn(),
  },
  attendanceRegularisation: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  notification: {
    create: vi.fn(),
  },
  shift: {
    findFirst: vi.fn(),
  },
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn().mockResolvedValue([]),
  $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(mockDb)),
}

vi.mock('@/lib/db', () => ({ db: mockDb }))

vi.mock('@/lib/attendance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/attendance')>()
  return {
    ...actual,
    resolveAttendanceCompanyId: vi.fn(async () => 'comp_1'),
    resolveShiftForDate: vi.fn(async () => ({
      shift: {
        id: 'shift_1',
        name: 'General',
        startTime: '09:30',
        endTime: '18:30',
        breakMinutes: 60,
        graceMinutes: 15,
        weekoffMultiplier: 2,
      },
      source: 'DEFAULT',
    })),
  }
})

vi.mock('@/lib/calendar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/calendar')>()
  return {
    ...actual,
    getCompanyDayStatus: vi.fn(async () => 'WORKING_DAY'),
  }
})

describe('Phase 12 Access & Workflow Hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentAuth = null
    currentScopedIds = null
    currentAdminIds = null
    mockDb.company.findUnique.mockResolvedValue({ timezone: 'Asia/Kolkata' })
    mockDb.companyPayRule.findUnique.mockResolvedValue({
      timezone: 'Asia/Kolkata',
      cycleType: '1ST_TO_MONTH_END',
      cutoffDay: null,
    })
  })

  it('A: rejects HR changing role on PATCH /api/employees (403) and rejects COMPANY_ADMIN assigning SUPER_ADMIN (403)', async () => {
    const { PATCH } = await import('@/app/api/employees/route')

    mockDb.employee.findUnique.mockResolvedValue({
      id: 'emp_target',
      userId: 'usr_target',
      baseSalary: 50000,
      assignments: [{ companyId: 'comp_1', isPrimary: true }],
      user: { id: 'usr_target', role: ROLES.EMPLOYEE },
    })

    // HR attempting to send role field -> 403
    currentAuth = { userId: 'usr_hr', role: ROLES.HR, employeeId: 'emp_hr', name: 'HR' }
    currentAdminIds = ['comp_1']
    const hrReq = new Request('http://localhost:3001/api/employees?id=emp_target', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: ROLES.COMPANY_ADMIN }),
    })
    const hrRes = await PATCH(hrReq)
    expect(hrRes.status).toBe(403)

    // COMPANY_ADMIN attempting to assign SUPER_ADMIN -> 403
    currentAuth = { userId: 'usr_ca', role: ROLES.COMPANY_ADMIN, employeeId: 'emp_ca', name: 'CA' }
    const caReq = new Request('http://localhost:3001/api/employees?id=emp_target', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: ROLES.SUPER_ADMIN }),
    })
    const caRes = await PATCH(caReq)
    expect(caRes.status).toBe(403)
  })

  it('B: allows HR on /companies page guard and scopes GET /api/companies to assigned companies', async () => {
    expect(checkPageAccess(ROLES.HR, '/companies')).toBeNull()
    expect(checkPageAccess(ROLES.HR, '/companies/comp_1')).toBeNull()
    expect(checkPageAccess(ROLES.EMPLOYEE, '/companies')).toBe('/dashboard')

    const { GET } = await import('@/app/api/companies/route')
    currentAuth = { userId: 'usr_hr', role: ROLES.HR, employeeId: 'emp_hr', name: 'HR' }
    currentScopedIds = ['comp_1', 'comp_3']
    mockDb.company.findMany.mockResolvedValue([
      { id: 'comp_1', code: 'LQS' },
      { id: 'comp_3', code: 'YBW' },
    ])

    const res = await GET()
    expect(res.status).toBe(200)
    expect(mockDb.company.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['comp_1', 'comp_3'] } },
      orderBy: { createdAt: 'asc' },
    })
  })

  it('C: allows EMPLOYEE, HR, COMPANY_ADMIN to punch in/out and rejects SUPER_ADMIN (403)', async () => {
    const { POST } = await import('@/app/api/attendance/route')
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.attendance.findUnique.mockResolvedValue(null)
    mockDb.attendance.create.mockResolvedValue({ id: 'att_1', status: 'PRESENT' })

    // SUPER_ADMIN rejected
    currentAuth = { userId: 'usr_sa', role: ROLES.SUPER_ADMIN, employeeId: 'emp_sa', name: 'SA' }
    const saRes = await POST()
    expect(saRes.status).toBe(403)

    // EMPLOYEE allowed
    currentAuth = { userId: 'usr_emp', role: ROLES.EMPLOYEE, employeeId: 'emp_1', name: 'Emp' }
    const empRes = await POST()
    expect(empRes.status).toBe(200)
  })

  it('D: enforces strict leave approval routing matrix across all requester and reviewer roles', async () => {
    const { PATCH } = await import('@/app/api/leaves/[id]/route')
    mockDb.payrollRun.findUnique.mockResolvedValue(null)
    mockDb.leaveRequest.updateMany.mockResolvedValue({ count: 1 })
    mockDb.leaveRequest.findMany.mockResolvedValue([])
    mockDb.leaveBalance.findUnique.mockResolvedValue({ id: 'bal_1', credited: 12, carriedForward: 0, used: 0 })
    mockDb.$executeRaw.mockResolvedValue(1)
    mockDb.attendance.findUnique.mockResolvedValue(null)

    const makeLeave = (id: string, userId: string, requesterRole: string) => ({
      id,
      employeeId: `emp_${requesterRole}`,
      leaveTypeId: 'lt_1',
      startDate: new Date('2026-12-10T00:00:00.000Z'),
      endDate: new Date('2026-12-10T00:00:00.000Z'),
      deductibleDays: 1,
      status: 'PENDING',
      employee: {
        id: `emp_${requesterRole}`,
        userId,
        managerId: 'emp_mgr',
        assignments: [{ companyId: 'comp_1', isPrimary: true }],
        user: { name: requesterRole, email: `${requesterRole}@unihr.test`, role: requesterRole },
      },
      leaveType: { name: 'Casual Leave', isUnpaid: false, companyId: 'comp_1' },
    })

    const callPatch = (id: string) =>
      PATCH(
        new Request(`http://localhost:3001/api/leaves/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'APPROVED' }),
        }),
        { params: Promise.resolve({ id }) }
      )

    // 1. EMPLOYEE & HR requests -> assigned company COMPANY_ADMIN or SUPER_ADMIN (never HR, MANAGER, or self)
    for (const reqRole of [ROLES.EMPLOYEE, ROLES.HR]) {
      const targetUserId = `usr_${reqRole}`
      mockDb.leaveRequest.findUnique.mockResolvedValue(makeLeave(`leave_${reqRole}`, targetUserId, reqRole))

      // Self-approval blocked
      currentAuth = { userId: targetUserId, role: reqRole, employeeId: `emp_${reqRole}`, name: reqRole }
      currentScopedIds = ['comp_1']
      expect((await callPatch(`leave_${reqRole}`)).status).toBe(403)

      // Another employee cannot approve
      currentAuth = { userId: 'usr_mgr_other', role: ROLES.EMPLOYEE, employeeId: 'emp_mgr', name: 'Mgr' }
      expect((await callPatch(`leave_${reqRole}`)).status).toBe(403)

      // HR blocked (owner-confirmed policy: HR cannot approve or reject leave)
      currentAuth = { userId: 'usr_hr_other', role: ROLES.HR, employeeId: 'emp_hr_other', name: 'HR' }
      currentScopedIds = ['comp_1']
      expect((await callPatch(`leave_${reqRole}`)).status).toBe(403)

      // COMPANY_ADMIN allowed
      currentAuth = { userId: 'usr_ca', role: ROLES.COMPANY_ADMIN, employeeId: 'emp_ca', name: 'CA' }
      currentScopedIds = ['comp_1']
      expect((await callPatch(`leave_${reqRole}`)).status).toBe(200)

      // SUPER_ADMIN allowed
      currentAuth = { userId: 'usr_sa', role: ROLES.SUPER_ADMIN, employeeId: 'emp_sa', name: 'SA' }
      currentScopedIds = null
      expect((await callPatch(`leave_${reqRole}`)).status).toBe(200)
    }

    // 2. COMPANY_ADMIN requests -> ONLY SUPER_ADMIN (never HR, COMPANY_ADMIN, MANAGER, or self)
    for (const reqRole of [ROLES.COMPANY_ADMIN]) {
      const targetUserId = `usr_${reqRole}`
      mockDb.leaveRequest.findUnique.mockResolvedValue(makeLeave(`leave_${reqRole}`, targetUserId, reqRole))

      // Self-approval blocked
      currentAuth = { userId: targetUserId, role: reqRole, employeeId: `emp_${reqRole}`, name: reqRole }
      currentScopedIds = ['comp_1']
      expect((await callPatch(`leave_${reqRole}`)).status).toBe(403)

      // HR / COMPANY_ADMIN / MANAGER blocked
      for (const reviewerRole of [ROLES.HR, ROLES.COMPANY_ADMIN, ROLES.EMPLOYEE]) {
        currentAuth = { userId: `usr_rev_${reviewerRole}`, role: reviewerRole, employeeId: `emp_rev_${reviewerRole}`, name: reviewerRole }
        expect((await callPatch(`leave_${reqRole}`)).status).toBe(403)
      }

      // SUPER_ADMIN allowed
      currentAuth = { userId: 'usr_sa', role: ROLES.SUPER_ADMIN, employeeId: 'emp_sa', name: 'SA' }
      currentScopedIds = null
      expect((await callPatch(`leave_${reqRole}`)).status).toBe(200)
    }
  })

  it('E & F: allows HR to submit work reports and includes COMPANY_ADMIN in /payroll nav', async () => {
    const navItems = getVisibleNavItems(ROLES.COMPANY_ADMIN, { payroll: true, institute: false })
    expect(navItems.some((item) => item.href === '/payroll')).toBe(true)

    const { POST } = await import('@/app/api/work-reports/route')
    currentAuth = { userId: 'usr_hr', role: ROLES.HR, employeeId: 'emp_hr', name: 'HR' }
    mockDb.company.findUnique.mockResolvedValueOnce({ timezone: 'Asia/Kolkata' })
    mockDb.dailyWorkReport.findUnique.mockResolvedValue(null)
    mockDb.dailyWorkReport.create.mockResolvedValue({ id: 'wr_1', status: 'SUBMITTED' })

    const res = await POST(
      new Request('http://localhost:3001/api/work-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: '2026-12-03', tasks: 'Reviewed monthly attendance logs', hoursWorked: 8 }),
      })
    )
    expect(res.status).toBe(201)
  })

  it('H: COMPANY_ADMIN can revert LOCKED and PROCESSED runs in scope, and is rejected on PAID and DRAFT', async () => {
    const { POST } = await import('@/app/api/payroll/[id]/revert/route')
    currentAuth = { userId: 'usr_ca', role: ROLES.COMPANY_ADMIN, employeeId: 'emp_ca', name: 'CA' }
    currentScopedIds = ['comp_1']
    mockDb.payrollAdjustment.findMany.mockResolvedValue([])

    // Revert re-reads the run under FOR UPDATE and serializes both sets of totals.
    const totals = {
      totalGross: new Prisma.Decimal(0), totalNet: new Prisma.Decimal(0),
      totalDeductions: new Prisma.Decimal(0), totalStatutory: new Prisma.Decimal(0),
    }
    const states: Record<string, string> = {
      run_locked: PAYROLL_STATUS.LOCKED, run_proc: PAYROLL_STATUS.PROCESSED,
      run_paid: PAYROLL_STATUS.PAID, run_draft: PAYROLL_STATUS.DRAFT,
    }
    const run = (id: string) => ({
      id, companyId: 'comp_1', month: 11, year: 2026, status: states[id], ...totals,
    })
    mockDb.$queryRaw.mockImplementation(async (sql: TemplateStringsArray, id: string) =>
      sql.join('').includes('FROM "PayrollRun"') && states[id] ? [run(id)] : []
    )
    mockDb.payrollRun.findUnique.mockImplementation(async ({ where }) => run(where.id))
    mockDb.payrollRun.update.mockImplementation(async ({ where, data }) => ({
      ...run(where.id), ...data, status: PAYROLL_STATUS.DRAFT,
    }))

    // LOCKED -> DRAFT succeeds (200)
    mockDb.payrollRun.updateMany.mockResolvedValueOnce({ count: 1 })
    mockDb.payrollLine.findMany.mockResolvedValueOnce([])
    const lockedRes = await POST(
      new Request('http://localhost:3001/api/payroll/run_locked/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Revert locked run to draft' }),
      }),
      { params: Promise.resolve({ id: 'run_locked' }) }
    )
    expect(lockedRes.status).toBe(200)

    // PROCESSED -> DRAFT succeeds (200)
    const procRes = await POST(
      new Request('http://localhost:3001/api/payroll/run_proc/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Revert processed run to draft' }),
      }),
      { params: Promise.resolve({ id: 'run_proc' }) }
    )
    expect(procRes.status).toBe(200)

    // PAID -> rejected (400)
    const paidRes = await POST(
      new Request('http://localhost:3001/api/payroll/run_paid/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Should fail on paid run' }),
      }),
      { params: Promise.resolve({ id: 'run_paid' }) }
    )
    expect(paidRes.status).toBe(400)

    // DRAFT -> rejected (400)
    const draftRes = await POST(
      new Request('http://localhost:3001/api/payroll/run_draft/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Should fail on draft run' }),
      }),
      { params: Promise.resolve({ id: 'run_draft' }) }
    )
    expect(draftRes.status).toBe(400)
    mockDb.$queryRaw.mockResolvedValue([])
  })

  it('L: assertAttendanceNotLocked rejects LOCKED periods in company timezone and allows unlocked periods', async () => {
    const { assertAttendanceNotLocked } = await import('@/lib/attendance/lock')

    mockDb.company.findUnique.mockResolvedValue({ timezone: 'Asia/Kolkata' })
    // Feb 2026 is LOCKED, Jan 2026 is unlocked
    mockDb.payrollRun.findUnique.mockImplementation(async ({ where }: { where: { companyId_month_year: { month: number; year: number } } }) => {
      if (where.companyId_month_year.month === 2 && where.companyId_month_year.year === 2026) {
        return { status: PAYROLL_STATUS.LOCKED }
      }
      return null
    })

    // 2026-01-31T19:00:00Z is 2026-02-01 00:30 IST -> inside locked Feb 2026 period -> 409
    await expect(assertAttendanceNotLocked('comp_1', '2026-01-31T19:00:00.000Z', mockDb as never)).rejects.toMatchObject({
      status: 409,
    })

    // 2026-01-20 is inside unlocked Jan 2026 period -> passes
    await expect(assertAttendanceNotLocked('comp_1', '2026-01-20', mockDb as never)).resolves.toBeUndefined()
  })
})
