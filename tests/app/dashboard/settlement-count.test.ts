import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AuthContext } from '@/lib/api-auth'

const {
  mockDb,
  getAuthCtx,
  setAuthCtx,
  getAdminCids,
  setAdminCids,
  getPayrollEnabled,
  setPayrollEnabled,
} = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let adminCids: string[] | null = []
  let payrollEnabled = false

  const db = {
    notification: { findMany: vi.fn() },
    announcement: { findMany: vi.fn() },
    employee: { count: vi.fn() },
    employeeCompanyAssignment: { findMany: vi.fn() },
    employeeExitRecord: { findMany: vi.fn() },
    employeeResignationRequest: { findMany: vi.fn() },
    employeeActivationRequest: { count: vi.fn() },
    probationActionRequest: { count: vi.fn() },
    employeeProfileChangeRequest: { count: vi.fn() },
    salaryStructureProposal: { count: vi.fn() },
    payrollRun: { findMany: vi.fn() },
    auditLog: { findMany: vi.fn() },
    attendance: { count: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    leaveRequest: { count: vi.fn(), findMany: vi.fn() },
    dailyWorkReport: { count: vi.fn(), findMany: vi.fn() },
    jobOpening: { count: vi.fn() },
    jobApplication: { count: vi.fn() },
    fullAndFinalCase: { count: vi.fn() },
    student: { count: vi.fn() },
    studentEnrollment: { count: vi.fn() },
    placementInterview: { count: vi.fn() },
    company: { count: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
    kPI: { findMany: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([]),
  }

  return {
    mockDb: db,
    getAuthCtx: () => currentAuth,
    setAuthCtx: (ctx: AuthContext | null) => {
      currentAuth = ctx
    },
    getAdminCids: () => adminCids,
    setAdminCids: (cids: string[] | null) => {
      adminCids = cids
    },
    getPayrollEnabled: () => payrollEnabled,
    setPayrollEnabled: (enabled: boolean) => {
      payrollEnabled = enabled
    },
  }
})

vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('REDIRECT')
  }),
}))

vi.mock('@/components/tutorial/tutorial-provider', () => ({
  useTutorial: () => ({
    startTutorial: vi.fn(() => false),
    skipTutorial: vi.fn(),
    finishTutorial: vi.fn(),
    replayTutorial: vi.fn(),
    isActive: false,
    activeTutorialId: null,
    isCompleted: () => false,
    startMission: vi.fn(() => false),
    pauseMission: vi.fn(),
    resumeMission: vi.fn(),
    skipMission: vi.fn(),
    restartMission: vi.fn(),
    activeMissionId: null,
    getMissionStatus: () => null,
    openLearningHub: vi.fn(),
    closeLearningHub: vi.fn(),
    learningHubOpen: false,
  }),
}))

vi.mock('@/lib/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/api-auth', () => ({
  getAuth: vi.fn(async () => getAuthCtx()),
  getAdministeredCompanyIds: vi.fn(async () => getAdminCids()),
  getEmployedCompanyIds: vi.fn(async () => ['comp_a']),
}))

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: vi.fn(() => getPayrollEnabled()),
  isInstituteEnabled: vi.fn(() => false),
}))

vi.mock('@/components/attendance-widget', () => ({
  AttendanceWidget: () => null,
}))

vi.mock('@/components/notifications-card', () => ({
  NotificationsCard: () => null,
}))

vi.mock('@/lib/attendance', () => ({
  resolveAttendanceCompanyId: vi.fn(async () => 'comp_a'),
  startOfZonedDay: vi.fn(() => new Date('2026-12-08T00:00:00.000Z')),
}))

vi.mock('@/lib/payroll/employee-payslips', () => ({
  getLatestPaidPayslipForEmployee: vi.fn(async () => null),
}))

import DashboardPage from '@/app/(app)/dashboard/page'

function setupBaseCounts() {
  mockDb.notification.findMany.mockResolvedValue([])
  mockDb.announcement.findMany.mockResolvedValue([])
  mockDb.employee.count.mockResolvedValue(5)
  mockDb.employeeCompanyAssignment.findMany.mockResolvedValue([])
  mockDb.employeeExitRecord.findMany.mockResolvedValue([])
  mockDb.employeeResignationRequest.findMany.mockResolvedValue([])
  mockDb.employeeActivationRequest.count.mockResolvedValue(0)
  mockDb.probationActionRequest.count.mockResolvedValue(0)
  mockDb.employeeProfileChangeRequest.count.mockResolvedValue(0)
  mockDb.salaryStructureProposal.count.mockResolvedValue(0)
  mockDb.payrollRun.findMany.mockResolvedValue([])
  mockDb.auditLog.findMany.mockResolvedValue([])
  mockDb.attendance.count.mockResolvedValue(3)
  mockDb.attendance.findUnique.mockResolvedValue(null)
  mockDb.attendance.findMany.mockResolvedValue([])
  mockDb.attendance.groupBy.mockResolvedValue([])
  mockDb.leaveRequest.count.mockResolvedValue(1)
  mockDb.leaveRequest.findMany.mockResolvedValue([])
  mockDb.dailyWorkReport.count.mockResolvedValue(0)
  mockDb.dailyWorkReport.findMany.mockResolvedValue([])
  mockDb.jobOpening.count.mockResolvedValue(2)
  mockDb.jobApplication.count.mockResolvedValue(4)
  mockDb.company.count.mockResolvedValue(0)
  mockDb.company.findUnique.mockResolvedValue({ timezone: 'Asia/Kolkata' })
  mockDb.company.findMany.mockResolvedValue([
    { id: 'comp_a', code: 'A', name: 'Company A', type: 'NORMAL', timezone: 'Asia/Kolkata', _count: { assignments: 0 } },
  ])
  mockDb.kPI.findMany.mockResolvedValue([])
  mockDb.fullAndFinalCase.count.mockResolvedValue(0)
  mockDb.student.count.mockResolvedValue(0)
  mockDb.studentEnrollment.count.mockResolvedValue(0)
  mockDb.placementInterview.count.mockResolvedValue(0)
}

describe('DashboardPage — Open exit / F&F cases count', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupBaseCounts()
    setPayrollEnabled(false)
    setAdminCids(['comp_a'])
  })

  it('hides the count and skips querying when payroll gate is OFF (SUPER_ADMIN & HR)', async () => {
    setPayrollEnabled(false)

    setAuthCtx({
      userId: 'u_sa',
      employeeId: 'e_sa',
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
    })
    const saHtml = renderToStaticMarkup(await DashboardPage())
    expect(saHtml).not.toContain('Open exit / F&amp;F cases')
    expect(saHtml).not.toContain('/payroll/settlement')

    setAuthCtx({
      userId: 'u_hr',
      employeeId: 'e_hr',
      role: 'HR',
      name: 'HR User',
    })
    const hrHtml = renderToStaticMarkup(await DashboardPage())
    expect(hrHtml).not.toContain('Open exit / F&amp;F cases')
    expect(hrHtml).not.toContain('/payroll/settlement')

    expect(mockDb.fullAndFinalCase.count).not.toHaveBeenCalled()
  })

  it('shows global open F&F count for SUPER_ADMIN when gate is ON without monetary amounts', async () => {
    setPayrollEnabled(true)
    setAuthCtx({
      userId: 'u_sa',
      employeeId: 'e_sa',
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
    })
    mockDb.fullAndFinalCase.count.mockResolvedValue(7)

    const html = renderToStaticMarkup(await DashboardPage())

    expect(mockDb.fullAndFinalCase.count).toHaveBeenCalledTimes(1)
    expect(mockDb.fullAndFinalCase.count).toHaveBeenCalledWith({
      where: { status: { not: 'PAID' }, companyId: { in: ['comp_a'] } },
    })
    expect(html).toContain('Full &amp; Final cases')
    expect(html).toContain('href="/payroll/settlement"')
    expect(html).toContain('>7<')
    expect(html).not.toContain('₹')
  })

  it('scopes open F&F count to administered companies for HR when gate is ON', async () => {
    setPayrollEnabled(true)
    setAdminCids(['comp_a', 'comp_b'])
    setAuthCtx({
      userId: 'u_hr',
      employeeId: 'e_hr',
      role: 'HR',
      name: 'HR User',
    })
    mockDb.fullAndFinalCase.count.mockResolvedValue(3)

    const html = renderToStaticMarkup(await DashboardPage())

    expect(mockDb.fullAndFinalCase.count).toHaveBeenCalledTimes(1)
    expect(mockDb.fullAndFinalCase.count).toHaveBeenCalledWith({
      where: {
        status: { not: 'PAID' },
        companyId: { in: ['comp_a', 'comp_b'] },
      },
    })
    expect(html).toContain('Open exit / F&amp;F cases')
    expect(html).toContain('href="/payroll/settlement"')
    expect(html).toContain('>3<')
    expect(html).not.toContain('₹')
  })

  it('does not query F&F cases for HR when administeredCompanyIds is empty', async () => {
    setPayrollEnabled(true)
    setAdminCids([])
    setAuthCtx({
      userId: 'u_hr_empty',
      employeeId: 'e_hr_empty',
      role: 'HR',
      name: 'HR Empty',
    })

    const html = renderToStaticMarkup(await DashboardPage())

    expect(mockDb.fullAndFinalCase.count).not.toHaveBeenCalled()
    expect(html).toContain('Open exit / F&amp;F cases')
    expect(html).toContain('All clear')
    expect(html).toContain('No items waiting')
  })

  it('hides open F&F count for COMPANY_ADMIN, MANAGER, and EMPLOYEE even when gate is ON', async () => {
    setPayrollEnabled(true)

    for (const role of ['COMPANY_ADMIN', 'MANAGER', 'EMPLOYEE'] as const) {
      vi.clearAllMocks()
      setupBaseCounts()
      setAuthCtx({
        userId: `u_${role}`,
        employeeId: `e_${role}`,
        role,
        name: `${role} User`,
      })

      const html = renderToStaticMarkup(await DashboardPage())

      expect(mockDb.fullAndFinalCase.count).not.toHaveBeenCalled()
      expect(html).not.toContain('Open exit / F&amp;F cases')
      expect(html).not.toContain('/payroll/settlement')
    }
  })
})
