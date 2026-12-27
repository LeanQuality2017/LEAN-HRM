import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AuthContext } from '@/lib/api-auth'

const {
  mockDb,
  getAuthCtx,
  setAuthCtx,
  getAdminCids,
  setAdminCids,
  getEmployedCids,
  setEmployedCids,
  getInstituteEnabled,
  setInstituteEnabled,
} = vi.hoisted(() => {
  let currentAuth: AuthContext | null = null
  let adminCids: string[] | null = []
  let employedCids: string[] = ['comp_lqs']
  let instituteEnabled = false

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
    getEmployedCids: () => employedCids,
    setEmployedCids: (cids: string[]) => {
      employedCids = cids
    },
    getInstituteEnabled: () => instituteEnabled,
    setInstituteEnabled: (enabled: boolean) => {
      instituteEnabled = enabled
    },
  }
})

vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('REDIRECT')
  }),
  useRouter: vi.fn(() => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  })),
}))

vi.mock('@/lib/db', () => ({
  db: mockDb,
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

vi.mock('@/lib/api-auth', () => ({
  getAuth: vi.fn(async () => getAuthCtx()),
  getAdministeredCompanyIds: vi.fn(async () => getAdminCids()),
  getEmployedCompanyIds: vi.fn(async () => getEmployedCids()),
}))

vi.mock('@/lib/feature-gates', () => ({
  isPayrollEnabled: vi.fn(() => false),
  isInstituteEnabled: vi.fn(() => getInstituteEnabled()),
}))

vi.mock('@/components/attendance-widget', () => ({
  AttendanceWidget: () => null,
}))

vi.mock('@/components/notifications-card', () => ({
  NotificationsCard: () => null,
}))

vi.mock('@/lib/attendance', () => ({
  resolveAttendanceCompanyId: vi.fn(async () => 'comp_lqs'),
  startOfZonedDay: vi.fn(() => new Date('2026-12-16T00:00:00.000Z')),
}))

vi.mock('@/lib/payroll/employee-payslips', () => ({
  getLatestPaidPayslipForEmployee: vi.fn(async () => null),
}))

import DashboardPage from '@/app/(app)/dashboard/page'
import { DashboardCompanyFilter } from '@/app/(app)/dashboard/company-filter'

const COMPANIES = [
  { id: 'comp_lke', code: 'LKE', name: 'Lean K Services', type: 'NORMAL' },
  { id: 'comp_lqs', code: 'LQS', name: 'LeanQuality Solutions', type: 'NORMAL' },
  { id: 'comp_ybw', code: 'YBW', name: 'Ybroworlld Institute', type: 'INSTITUTE' },
]

function setupMocks(availableCompanies = COMPANIES) {
  mockDb.notification.findMany.mockResolvedValue([])
  mockDb.announcement.findMany.mockResolvedValue([])
  mockDb.employee.count.mockResolvedValue(12)
  mockDb.employeeCompanyAssignment.findMany.mockResolvedValue([])
  mockDb.employeeExitRecord.findMany.mockResolvedValue([])
  mockDb.employeeResignationRequest.findMany.mockResolvedValue([])
  mockDb.employeeActivationRequest.count.mockResolvedValue(0)
  mockDb.probationActionRequest.count.mockResolvedValue(0)
  mockDb.employeeProfileChangeRequest.count.mockResolvedValue(0)
  mockDb.salaryStructureProposal.count.mockResolvedValue(0)
  mockDb.payrollRun.findMany.mockResolvedValue([])
  mockDb.auditLog.findMany.mockResolvedValue([])
  mockDb.attendance.count.mockResolvedValue(8)
  mockDb.attendance.findUnique.mockResolvedValue(null)
  mockDb.attendance.findMany.mockResolvedValue([])
  mockDb.attendance.groupBy.mockResolvedValue([])
  mockDb.leaveRequest.count.mockResolvedValue(2)
  mockDb.leaveRequest.findMany.mockResolvedValue([])
  mockDb.dailyWorkReport.count.mockResolvedValue(1)
  mockDb.dailyWorkReport.findMany.mockResolvedValue([])
  mockDb.jobOpening.count.mockResolvedValue(3)
  mockDb.jobApplication.count.mockResolvedValue(5)
  mockDb.fullAndFinalCase.count.mockResolvedValue(0)
  mockDb.student.count.mockResolvedValue(18)
  mockDb.studentEnrollment.count.mockResolvedValue(0)
  mockDb.placementInterview.count.mockResolvedValue(0)
  mockDb.company.count.mockResolvedValue(0)
  mockDb.company.findUnique.mockResolvedValue({ timezone: 'Asia/Kolkata' })
  mockDb.company.findMany.mockImplementation(async (args?: { where?: { id?: { in?: string[] } } }) => {
    const allowedIds = args?.where?.id?.in
    const list = allowedIds
      ? availableCompanies.filter((c) => allowedIds.includes(c.id))
      : availableCompanies
    return list.map((c) => ({
      ...c,
      _count: { assignments: 4 },
    }))
  })
  mockDb.kPI.findMany.mockResolvedValue([])
}

describe('DashboardCompanyFilter component', () => {
  it('renders nothing for single-company or empty company lists', () => {
    expect(
      renderToStaticMarkup(
        DashboardCompanyFilter({ companies: [], selectedCompanyId: null })
      )
    ).toBe('')

    expect(
      renderToStaticMarkup(
        DashboardCompanyFilter({
          companies: [{ id: 'comp_lqs', code: 'LQS', name: 'LeanQuality Solutions' }],
          selectedCompanyId: null,
        })
      )
    ).toBe('')
  })

  it('renders selector with All companies option when multiple companies are provided', () => {
    const html = renderToStaticMarkup(
      DashboardCompanyFilter({ companies: COMPANIES, selectedCompanyId: null })
    )
    expect(html).toContain('id="dashboard-company-filter"')
    expect(html).toContain('Filter dashboard by company')
    expect(html).toContain('role="combobox"')
  })
})

describe('DashboardPage — company filter scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setupMocks()
    setAdminCids(['comp_lqs', 'comp_lke'])
    setEmployedCids(['comp_lqs'])
    setInstituteEnabled(false)
  })

  it('defaults to All companies for SUPER_ADMIN when companyId is omitted', async () => {
    setAuthCtx({
      userId: 'u_sa',
      employeeId: null,
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
    })

    const html = renderToStaticMarkup(await DashboardPage())

    expect(html).toContain('id="dashboard-company-filter"')
    expect(html).toContain('All 3 companies consolidated')
    expect(html).not.toContain('href="/dashboard"')

    expect(mockDb.employeeCompanyAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: { in: ['comp_lke', 'comp_lqs', 'comp_ybw'] },
          isActive: true,
          employee: { status: 'ACTIVE', user: { role: { not: 'SUPER_ADMIN' } } },
        }),
      })
    )
    expect(mockDb.announcement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { archivedAt: null },
      })
    )
  })

  it('scopes all dashboard panels to selected companyId for SUPER_ADMIN', async () => {
    setInstituteEnabled(true)
    mockDb.company.count.mockResolvedValue(1)
    setAuthCtx({
      userId: 'u_sa',
      employeeId: null,
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
    })

    const html = renderToStaticMarkup(
      await DashboardPage({ searchParams: Promise.resolve({ companyId: 'comp_ybw' }) })
    )

    expect(html).toContain('YBW · Ybroworlld Institute')
    expect(html).toContain('href="/dashboard"')

    expect(mockDb.employeeCompanyAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: { in: ['comp_ybw'] },
          isActive: true,
          employee: { status: 'ACTIVE', user: { role: { not: 'SUPER_ADMIN' } } },
        }),
      })
    )
    expect(mockDb.attendance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: { in: ['comp_ybw'] } }),
      })
    )
    expect(mockDb.leaveRequest.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'PENDING',
          employee: expect.objectContaining({
            assignments: { some: { companyId: { in: ['comp_ybw'] }, isActive: true } },
          }),
        }),
      })
    )
    expect(mockDb.announcement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [{ companyId: null }, { companyId: 'comp_ybw' }],
          archivedAt: null,
        },
      })
    )
    expect(mockDb.student.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'comp_ybw', archivedAt: null }),
      })
    )
  })

  it('restricts COMPANY_ADMIN and HR to their administered companies and allows filtering within them', async () => {
    setAdminCids(['comp_lke', 'comp_lqs'])
    setAuthCtx({
      userId: 'u_hr',
      employeeId: 'e_hr',
      role: 'HR',
      name: 'HR Lead',
    })

    const allAdminHtml = renderToStaticMarkup(await DashboardPage())
    expect(allAdminHtml).toContain('id="dashboard-company-filter"')
    expect(allAdminHtml).toContain('All 2 administered companies')
    expect(mockDb.employee.count).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        user: { role: { not: 'SUPER_ADMIN' } },
        assignments: { some: { companyId: { in: ['comp_lke', 'comp_lqs'] } } },
      },
    })

    vi.clearAllMocks()
    setupMocks()

    const filteredHtml = renderToStaticMarkup(
      await DashboardPage({ searchParams: Promise.resolve({ companyId: 'comp_lqs' }) })
    )
    expect(filteredHtml).toContain('LQS · LeanQuality Solutions')
    expect(filteredHtml).toContain('View all companies')
    expect(mockDb.employee.count).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        user: { role: { not: 'SUPER_ADMIN' } },
        assignments: { some: { companyId: { in: ['comp_lqs'] } } },
      },
    })
  })

  it('ignores invalid or unauthorized companyId without exposing unauthorized data', async () => {
    setAdminCids(['comp_lke', 'comp_lqs'])
    setAuthCtx({
      userId: 'u_ca',
      employeeId: 'e_ca',
      role: 'COMPANY_ADMIN',
      name: 'Company Admin',
    })

    const html = renderToStaticMarkup(
      await DashboardPage({ searchParams: Promise.resolve({ companyId: 'comp_ybw' }) })
    )

    expect(html).not.toContain('YBW · Ybroworlld Institute')
    expect(html).not.toContain('View all companies')
    expect(html).toContain('All 2 administered companies')
    expect(mockDb.employee.count).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        user: { role: { not: 'SUPER_ADMIN' } },
        assignments: { some: { companyId: { in: ['comp_lke', 'comp_lqs'] } } },
      },
    })
    expect(mockDb.announcement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [{ companyId: null }, { companyId: { in: ['comp_lke', 'comp_lqs'] } }],
          archivedAt: null,
        },
      })
    )

    vi.clearAllMocks()
    setupMocks()
    setAuthCtx({
      userId: 'u_sa',
      employeeId: null,
      role: 'SUPER_ADMIN',
      name: 'Super Admin',
    })

    const saHtml = renderToStaticMarkup(
      await DashboardPage({ searchParams: Promise.resolve({ companyId: 'nonexistent_id' }) })
    )
    expect(saHtml).toContain('All 3 companies consolidated')
    expect(mockDb.employeeCompanyAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: { in: ['comp_lke', 'comp_lqs', 'comp_ybw'] },
        }),
      })
    )
  })

  it('hides the company selector for single-company HR/COMPANY_ADMIN and for MANAGER/EMPLOYEE', async () => {
    setAdminCids(['comp_lqs'])
    setAuthCtx({
      userId: 'u_hr_single',
      employeeId: 'e_hr_single',
      role: 'HR',
      name: 'Single HR',
    })

    const singleHrHtml = renderToStaticMarkup(await DashboardPage())
    expect(singleHrHtml).not.toContain('id="dashboard-company-filter"')
    expect(singleHrHtml).toContain('LQS · LeanQuality Solutions')

    for (const role of ['MANAGER', 'EMPLOYEE'] as const) {
      vi.clearAllMocks()
      setupMocks()
      setAuthCtx({
        userId: `u_${role}`,
        employeeId: `e_${role}`,
        role,
        name: `${role} User`,
      })
      const roleHtml = renderToStaticMarkup(
        await DashboardPage({ searchParams: Promise.resolve({ companyId: 'comp_ybw' }) })
      )
      expect(roleHtml).not.toContain('id="dashboard-company-filter"')
      expect(roleHtml).not.toContain('YBW · Ybroworlld Institute')
    }
  })
})
