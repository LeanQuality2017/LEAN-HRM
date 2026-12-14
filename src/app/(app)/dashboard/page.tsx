import Link from 'next/link'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth, getAdministeredCompanyIds, getEmployedCompanyIds } from '@/lib/api-auth'
import { isPayrollEnabled, isInstituteEnabled } from '@/lib/feature-gates'
import { AttendanceWidget } from '@/components/attendance-widget'
import { NotificationsCard } from '@/components/notifications-card'
import { PageHeader } from '@/components/page-header'
import { fmtDate, fmtMoney, FULL_AND_FINAL_STATUS, ROLE_LABELS, ROLES } from '@/lib/constants'
import { resolveAttendanceCompanyId, startOfZonedDay } from '@/lib/attendance'
import { getLatestPaidPayslipForEmployee } from '@/lib/payroll/employee-payslips'
import { KpiStrip, type KpiItem } from './kpi-strip'
import { QuickActions, type QuickActionItem } from './quick-actions'
import { DashboardChartsRow, type CompanyHeadcountPoint } from './dashboard-charts'
import type { AttendanceSeriesPoint } from './attendance-sparkline'

function startOfToday() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function istDateKey(instant: Date): string {
  return istDateFormatter.format(instant)
}

function buildAttendanceSeries(
  grouped: { date: Date; _count: { _all: number } }[]
): AttendanceSeriesPoint[] {
  const countsByKey = new Map<string, number>()
  for (const row of grouped) {
    const key = istDateKey(row.date)
    countsByKey.set(key, (countsByKey.get(key) ?? 0) + row._count._all)
  }

  const todayKey = istDateKey(new Date())
  const [y, m, d] = todayKey.split('-').map(Number)
  const todayUtc = Date.UTC(y, m - 1, d)

  const points: AttendanceSeriesPoint[] = []
  for (let offset = 13; offset >= 0; offset--) {
    const dayDate = new Date(todayUtc - offset * 86_400_000)
    const key = dayDate.toISOString().slice(0, 10)
    const label = dayDate.toLocaleDateString('en-IN', {
      timeZone: 'UTC',
      day: '2-digit',
      month: 'short',
    })
    points.push({
      label,
      checkIns: countsByKey.get(key) ?? 0,
    })
  }
  return points
}

interface ActionRow {
  label: string
  count: number
  href: string
}

function ActionTile({ row }: { row: ActionRow }) {
  return (
    <Link
      href={row.href}
      className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card p-4 min-h-16 shadow-xs transition-colors hover:bg-muted/40 hover:border-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <div className="min-w-0">
        <div className="text-sm font-semibold text-foreground">{row.label}</div>
        <div className="text-xs text-muted-foreground mt-0.5 tabular-nums">
          {row.count > 0 ? 'Requires review' : 'None pending'}
        </div>
      </div>
      {row.count > 0 ? (
        <span className="inline-flex min-w-9 items-center justify-center rounded-full bg-warning/10 px-3 py-1 text-sm font-bold tabular-nums text-warning shrink-0">
          {row.count}
        </span>
      ) : (
        <span className="inline-flex items-center rounded-full bg-success/10 px-2.5 py-1 text-xs font-semibold text-success shrink-0">
          All clear
        </span>
      )}
    </Link>
  )
}

function PendingRow({ row }: { row: ActionRow }) {
  return (
    <Link
      href={row.href}
      className="flex items-center justify-between gap-4 px-4 py-3 min-h-11 text-sm hover:bg-muted/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="font-medium text-foreground">{row.label}</span>
      {row.count > 0 ? (
        <span className="inline-flex items-center rounded-full bg-warning/10 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-warning">
          {row.count}
        </span>
      ) : (
        <span className="inline-flex items-center gap-2 shrink-0">
          <span className="inline-flex items-center rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
            All clear
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">None pending</span>
        </span>
      )}
    </Link>
  )
}

function RegisterRow({
  label,
  value,
  sub,
  href,
}: {
  label: string
  value: string | number
  sub?: string
  href?: string
}) {
  const inner = (
    <div className="flex items-center justify-between gap-4 px-4 py-3 min-h-11 text-sm">
      <div className="min-w-0">
        <div className="font-medium text-foreground">{label}</div>
        {sub && <div className="text-xs text-muted-foreground tabular-nums">{sub}</div>}
      </div>
      <div className="font-semibold tabular-nums text-foreground shrink-0">{value}</div>
    </div>
  )

  if (href) {
    return (
      <Link
        href={href}
        className="block hover:bg-muted/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {inner}
      </Link>
    )
  }

  return inner
}

export default async function DashboardPage() {
  const auth = await getAuth()
  if (!auth) redirect('/login')
  const { role, userId, employeeId, name } = auth
  const firstName = name.split(' ')[0] || 'User'
  const todayLabel = fmtDate(new Date())

  // Build announcement query where clause based on explicit scope
  let announcementWhere: Record<string, unknown> = {}
  if (role === 'SUPER_ADMIN') {
    announcementWhere = {} // Group scope sees all announcements
  } else if (role === 'COMPANY_ADMIN' || role === 'HR') {
    const adminCids = await getAdministeredCompanyIds(auth)
    if (adminCids && adminCids.length > 0) {
      announcementWhere = { OR: [{ companyId: null }, { companyId: { in: adminCids } }] }
    } else {
      announcementWhere = { companyId: null }
    }
  } else {
    // MANAGER, EMPLOYEE
    const employedCids = await getEmployedCompanyIds(auth)
    if (employedCids.length > 0) {
      announcementWhere = { OR: [{ companyId: null }, { companyId: { in: employedCids } }] }
    } else {
      announcementWhere = { companyId: null }
    }
  }

  const [notifs, announcements] = await Promise.all([
    db.notification.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 10 }),
    db.announcement.findMany({
      where: { ...announcementWhere, archivedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 4,
      include: { company: { select: { code: true } } },
    }),
  ])

  // ============ SHARED / ADMIN / MANAGER DATA ============
  const today = startOfToday()
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdminOrHr = role === 'COMPANY_ADMIN' || role === 'HR'
  const isManager = role === 'MANAGER'
  const payrollAllowed = isPayrollEnabled()
  const instituteAllowed = isInstituteEnabled()
  const canViewSettlement = payrollAllowed && (isSuperAdmin || role === ROLES.HR)

  if (isSuperAdmin || isCompanyAdminOrHr || isManager) {
    const start14 = new Date(today.getTime() - 13 * 86_400_000)
    const end14 = new Date(today.getTime() + 86_400_000)

    let empCount = 0
    let todayPresent = 0
    let pendingLeaves = 0
    let reportsToReview = 0
    let openJobs = 0
    let pendingApps = 0
    let openExitCases = 0
    let students = 0
    let placed = 0
    let hasInstituteScope = false
    let attendanceSeries: AttendanceSeriesPoint[] = buildAttendanceSeries([])
    let headcountByCompany: CompanyHeadcountPoint[] = []

    if (isSuperAdmin) {
      // Group access across all companies
      hasInstituteScope = instituteAllowed
      const [eCount, tPresent, pLeaves, rReview, oJobs, pApps, oExit, sCount, plCount, att14, compCounts] = await Promise.all([
        db.employee.count({ where: { status: 'ACTIVE' } }),
        db.attendance.count({ where: { date: today, checkIn: { not: null } } }),
        db.leaveRequest.count({ where: { status: 'PENDING', employee: { user: { role: { in: ['HR', 'COMPANY_ADMIN'] } } } } }),
        db.dailyWorkReport.count({ where: { status: 'SUBMITTED', date: { lt: today } } }),
        db.jobOpening.count({ where: { status: 'OPEN' } }),
        db.jobApplication.count({ where: { status: { in: ['NEW', 'SCREENING'] } } }),
        canViewSettlement ? db.fullAndFinalCase.count({ where: { status: { not: FULL_AND_FINAL_STATUS.PAID } } }) : 0,
        instituteAllowed ? db.student.count() : 0,
        instituteAllowed ? db.student.count({ where: { status: 'PLACED' } }) : 0,
        db.attendance.groupBy({
          by: ['date'],
          where: { date: { gte: start14, lt: end14 }, checkIn: { not: null } },
          _count: { _all: true },
        }),
        db.company.findMany({
          where: { isActive: true },
          select: {
            code: true,
            name: true,
            _count: { select: { assignments: { where: { employee: { status: 'ACTIVE' } } } } },
          },
          orderBy: { code: 'asc' },
        }),
      ])
      empCount = eCount
      todayPresent = tPresent
      pendingLeaves = pLeaves
      reportsToReview = rReview
      openJobs = oJobs
      pendingApps = pApps
      openExitCases = oExit
      students = sCount
      placed = plCount
      attendanceSeries = buildAttendanceSeries(att14)
      headcountByCompany = compCounts.map((c) => ({ code: c.code, name: c.name, count: c._count.assignments }))
    } else if (isCompanyAdminOrHr) {
      // Company access strictly scoped to administered company IDs
      const administeredCids = (await getAdministeredCompanyIds(auth)) || []
      if (administeredCids.length > 0) {
        const instCount = await db.company.count({ where: { id: { in: administeredCids }, type: 'INSTITUTE' } })
        hasInstituteScope = instituteAllowed && instCount > 0

        const [eCount, tPresent, pLeaves, rReview, oJobs, pApps, oExit, sCount, plCount, att14, compCounts] = await Promise.all([
          db.employee.count({ where: { status: 'ACTIVE', assignments: { some: { companyId: { in: administeredCids } } } } }),
          db.attendance.count({ where: { date: today, checkIn: { not: null }, companyId: { in: administeredCids } } }),
          db.leaveRequest.count({ where: { status: 'PENDING', employee: { user: { role: { in: ['EMPLOYEE', 'MANAGER'] } }, assignments: { some: { companyId: { in: administeredCids } } } } } }),
          db.dailyWorkReport.count({ where: { status: 'SUBMITTED', date: { lt: today }, companyId: { in: administeredCids } } }),
          db.jobOpening.count({ where: { status: 'OPEN', companyId: { in: administeredCids } } }),
          db.jobApplication.count({ where: { status: { in: ['NEW', 'SCREENING'] }, jobOpening: { companyId: { in: administeredCids } } } }),
          canViewSettlement
            ? db.fullAndFinalCase.count({ where: { status: { not: FULL_AND_FINAL_STATUS.PAID }, companyId: { in: administeredCids } } })
            : 0,
          hasInstituteScope ? db.student.count({ where: { companyId: { in: administeredCids } } }) : 0,
          hasInstituteScope ? db.student.count({ where: { companyId: { in: administeredCids }, status: 'PLACED' } }) : 0,
          db.attendance.groupBy({
            by: ['date'],
            where: { date: { gte: start14, lt: end14 }, checkIn: { not: null }, companyId: { in: administeredCids } },
            _count: { _all: true },
          }),
          db.company.findMany({
            where: { id: { in: administeredCids }, isActive: true },
            select: {
              code: true,
              name: true,
              _count: { select: { assignments: { where: { employee: { status: 'ACTIVE' } } } } },
            },
            orderBy: { code: 'asc' },
          }),
        ])
        empCount = eCount
        todayPresent = tPresent
        pendingLeaves = pLeaves
        reportsToReview = rReview
        openJobs = oJobs
        pendingApps = pApps
        openExitCases = oExit
        students = sCount
        placed = plCount
        attendanceSeries = buildAttendanceSeries(att14)
        headcountByCompany = compCounts.map((c) => ({ code: c.code, name: c.name, count: c._count.assignments }))
      }
      // If administeredCids.length === 0: missing scope denies access; counts remain 0.
    } else if (isManager) {
      // Manager access strictly scoped to direct reports
      if (employeeId) {
        const [eCount, tPresent, pLeaves, rReview, att14, compCounts] = await Promise.all([
          db.employee.count({ where: { status: 'ACTIVE', managerId: employeeId } }),
          db.attendance.count({ where: { date: today, checkIn: { not: null }, employee: { managerId: employeeId } } }),
          db.leaveRequest.count({ where: { status: 'PENDING', employee: { managerId: employeeId } } }),
          db.dailyWorkReport.count({ where: { status: 'SUBMITTED', date: { lt: today }, employee: { managerId: employeeId } } }),
          db.attendance.groupBy({
            by: ['date'],
            where: { date: { gte: start14, lt: end14 }, checkIn: { not: null }, employee: { managerId: employeeId } },
            _count: { _all: true },
          }),
          db.company.findMany({
            where: {
              isActive: true,
              assignments: { some: { employee: { status: 'ACTIVE', managerId: employeeId } } },
            },
            select: {
              code: true,
              name: true,
              _count: { select: { assignments: { where: { employee: { status: 'ACTIVE', managerId: employeeId } } } } },
            },
            orderBy: { code: 'asc' },
          }),
        ])
        empCount = eCount
        todayPresent = tPresent
        pendingLeaves = pLeaves
        reportsToReview = rReview
        attendanceSeries = buildAttendanceSeries(att14)
        headcountByCompany = compCounts.map((c) => ({ code: c.code, name: c.name, count: c._count.assignments }))
      }
    }

    const scopeSubtitle = isSuperAdmin
      ? 'Group overview across all companies'
      : isCompanyAdminOrHr
        ? 'Your company at a glance'
        : 'Your team at a glance'

    const actionRows: ActionRow[] = [
      ...(!isManager ? [{ label: 'Leave approvals', count: pendingLeaves, href: '/leaves/approvals' }] : []),
      { label: 'Work reports to review', count: reportsToReview, href: '/work-reports' },
      ...(!isManager ? [{ label: 'Candidates to screen', count: pendingApps, href: '/recruitment' }] : []),
      ...(canViewSettlement ? [{ label: 'Open exit / F&F cases', count: openExitCases, href: '/payroll/settlement' }] : []),
    ].sort((a, b) => b.count - a.count)

    const kpiItems: KpiItem[] = isManager
      ? [
          {
            label: 'Direct Reports',
            value: empCount,
            emptyLabel: 'No direct reports',
            icon: 'users',
            href: '/employees',
          },
          {
            label: 'Team Check-ins',
            value: todayPresent,
            emptyLabel: 'No check-ins yet today',
            sparkline: attendanceSeries,
            icon: 'user-check',
            hint: empCount > 0 ? `${todayPresent} of ${empCount} checked in` : undefined,
            href: '/attendance',
          },
          {
            label: 'Team Leave Queue',
            value: pendingLeaves,
            emptyLabel: 'All clear',
            icon: 'calendar-clock',
            tone: pendingLeaves > 0 ? 'warn' : 'default',
          },
          {
            label: 'Team EOD Queue',
            value: reportsToReview,
            emptyLabel: 'All clear',
            icon: 'file-text',
            tone: reportsToReview > 0 ? 'warn' : 'default',
          },
        ]
      : [
          {
            label: 'Active Headcount',
            value: empCount,
            emptyLabel: 'No active staff',
            icon: 'users',
            href: '/employees',
          },
          {
            label: 'Today Check-ins',
            value: todayPresent,
            emptyLabel: 'No check-ins yet today',
            sparkline: attendanceSeries,
            icon: 'user-check',
            hint: empCount > 0 ? `${todayPresent} of ${empCount} active` : undefined,
            href: '/attendance',
          },
          {
            label: 'Leave Queue',
            value: pendingLeaves,
            emptyLabel: 'All clear',
            icon: 'calendar-clock',
            tone: pendingLeaves > 0 ? 'warn' : 'default',
          },
          {
            label: 'Open Positions',
            value: openJobs,
            emptyLabel: 'No open roles',
            icon: 'briefcase',
            hint: `${pendingApps} candidates to screen`,
            href: '/recruitment',
          },
        ]

    const quickActions: QuickActionItem[] = [
      { label: 'Staff Directory', href: '/employees', icon: 'users' },
      { label: 'Check-in Register', href: '/attendance', icon: 'calendar-check' },
      ...(!isManager ? [{ label: 'Company Directory', href: '/companies', icon: 'building' as const }] : []),
      ...(isSuperAdmin ? [{ label: 'Login Provisioning', href: '/accounts', icon: 'key-round' as const }] : []),
      ...(!isManager ? [{ label: 'Asset Register', href: '/assets', icon: 'package' as const }] : []),
      ...(isManager ? [{ label: 'Leave Requests', href: '/leaves', icon: 'calendar-x' as const }] : []),
      ...(payrollAllowed
        ? [{ label: isManager ? 'My Payslips' : 'Salary Runs', href: '/payroll', icon: 'wallet' as const }]
        : []),
      ...(hasInstituteScope ? [{ label: 'Student Directory', href: '/institute/students', icon: 'graduation-cap' as const }] : []),
      { label: 'Notice Board', href: '/announcements', icon: 'megaphone' },
    ]

    return (
      <div className="space-y-6">
        <PageHeader
          title={`Good day, ${firstName}`}
          description={`${ROLE_LABELS[role]} · ${scopeSubtitle} · ${todayLabel}`}
        />

        <KpiStrip items={kpiItems} />

        <section aria-labelledby="needs-action-heading" className="space-y-2">
          <h2 id="needs-action-heading" className="text-sm font-semibold text-foreground">
            Needs your action
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {actionRows.map((row) => (
              <ActionTile key={row.href} row={row} />
            ))}
          </div>
        </section>

        <DashboardChartsRow
          attendanceSeries={attendanceSeries}
          headcountByCompany={headcountByCompany}
        />

        <section aria-labelledby="today-heading" className="space-y-2">
          <h2 id="today-heading" className="text-sm font-semibold text-foreground">
            Today
          </h2>
          <div className="rounded-xl border border-border bg-card shadow-xs divide-y divide-border overflow-hidden">
            <RegisterRow label="Present today" value={todayPresent} href="/attendance" />
            <RegisterRow label="Active employees" value={empCount} href="/employees" />
            {!isManager && <RegisterRow label="Open jobs" value={openJobs} href="/recruitment" />}
            {hasInstituteScope && (
              <>
                <RegisterRow label="Institute students" value={students} href="/institute/students" />
                <RegisterRow label="Placed students" value={placed} href="/institute/students" />
              </>
            )}
          </div>
        </section>

        <QuickActions items={quickActions} />

        <div className="grid gap-6 lg:grid-cols-2">
          <section aria-labelledby="announcements-heading" className="space-y-2">
            <h2 id="announcements-heading" className="text-sm font-semibold text-foreground">
              Latest Announcements
            </h2>
            <div className="rounded-xl border border-border bg-card shadow-xs divide-y divide-border overflow-hidden">
              {announcements.map((a) => (
                <div key={a.id} className="px-4 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{a.title}</span>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {a.company ? a.company.code : 'ALL'}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{a.content}</p>
                  <div className="text-[11px] text-muted-foreground tabular-nums mt-1">{fmtDate(a.createdAt)}</div>
                </div>
              ))}
              {announcements.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">No announcements.</p>
              )}
            </div>
          </section>

          <section aria-labelledby="notifications-heading" className="space-y-2">
            <h2 id="notifications-heading" className="text-sm font-semibold text-foreground">
              Notifications
            </h2>
            <NotificationsCard items={notifs} />
          </section>
        </div>
      </div>
    )
  }

  // ============ EMPLOYEE DASHBOARD ============
  const todayAtt = employeeId
    ? await (async () => {
        try {
          const companyId = await resolveAttendanceCompanyId(employeeId)
          const comp = await db.company.findUnique({ where: { id: companyId }, select: { timezone: true } })
          const zonedToday = startOfZonedDay(new Date(), comp?.timezone || 'Asia/Kolkata')
          return await db.attendance.findUnique({
            where: { employeeId_companyId_date: { employeeId, companyId, date: zonedToday } },
          })
        } catch (err) {
          console.error('[attendance-scope]', err)
          return null
        }
      })()
    : null
  const [myLeaves, myReports, latestPayslip, myKpis] = await Promise.all([
    employeeId ? db.leaveRequest.count({ where: { employeeId, status: 'PENDING' } }) : Promise.resolve(0),
    employeeId ? db.dailyWorkReport.count({ where: { employeeId, status: 'SUBMITTED' } }) : Promise.resolve(0),
    employeeId && payrollAllowed ? getLatestPaidPayslipForEmployee(employeeId) : Promise.resolve(null),
    employeeId ? db.kPI.findMany({ where: { employeeId }, take: 4 }) : Promise.resolve([]),
  ])
  const recentReports = employeeId
    ? await db.dailyWorkReport.findMany({
        where: { employeeId },
        orderBy: { date: 'desc' },
        take: 3,
        include: { comments: { include: { user: { select: { name: true } } } } },
      })
    : []

  const myRequestRows: ActionRow[] = [
    { label: 'Pending leave requests', count: myLeaves, href: '/leaves' },
    { label: 'Work reports awaiting review', count: myReports, href: '/work-reports' },
  ].sort((a, b) => b.count - a.count)

  const employeeKpiItems: KpiItem[] = employeeId
    ? [
        {
          label: 'Pending Leaves',
          value: myLeaves,
          emptyLabel: 'All clear',
          icon: 'calendar-clock',
          tone: myLeaves > 0 ? 'warn' : 'default',
        },
        {
          label: 'Reports in Review',
          value: myReports,
          emptyLabel: 'All clear',
          icon: 'file-text',
          tone: myReports > 0 ? 'warn' : 'default',
        },
        {
          label: 'Assigned KPIs',
          value: myKpis.length,
          emptyLabel: 'None assigned',
          icon: 'target',
          href: '/performance',
        },
        ...(payrollAllowed
          ? [
              {
                label: 'Latest Net Pay',
                value: latestPayslip ? fmtMoney(latestPayslip.netPay) : 'None issued',
                hint: latestPayslip ? `${latestPayslip.month}/${latestPayslip.year}` : undefined,
                icon: 'wallet' as const,
                tone: latestPayslip ? ('good' as const) : ('default' as const),
                href: '/payroll',
              },
            ]
          : [
              {
                label: 'Recent Reports',
                value: recentReports.length,
                emptyLabel: 'None yet',
                icon: 'file-text' as const,
              },
            ]),
      ]
    : []

  const isStudent = role === ROLES.STUDENT
  const employeeQuickActions: QuickActionItem[] = isStudent
    ? [
        { label: 'Notice Board', href: '/announcements', icon: 'megaphone' },
        { label: 'Account & Docs', href: '/profile', icon: 'user-circle' },
      ]
    : [
        { label: 'Check-in Register', href: '/attendance', icon: 'calendar-check' },
        ...(payrollAllowed ? [{ label: 'My Payslips', href: '/payroll', icon: 'wallet' as const }] : []),
        { label: 'KPI & Goals', href: '/performance', icon: 'target' },
        { label: 'Notice Board', href: '/announcements', icon: 'megaphone' },
        { label: 'Account & Docs', href: '/profile', icon: 'user-circle' },
      ]

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Good day, ${firstName}`}
        description={`${ROLE_LABELS[role]} · Personal register · ${todayLabel}`}
      />

      {role !== 'SUPER_ADMIN' && employeeId && (
        <AttendanceWidget
          checkIn={todayAtt?.checkIn?.toISOString() ?? null}
          checkOut={todayAtt?.checkOut?.toISOString() ?? null}
          canPunch={true}
        />
      )}

      <KpiStrip items={employeeKpiItems} />

      <section aria-labelledby="my-requests-heading" className="space-y-2">
        <h2 id="my-requests-heading" className="text-sm font-semibold text-foreground">
          My requests
        </h2>
        <div className="rounded-xl border border-border bg-card shadow-xs divide-y divide-border overflow-hidden">
          {myRequestRows.map((row) => (
            <PendingRow key={row.href} row={row} />
          ))}
          {payrollAllowed && (
            <RegisterRow
              label="Latest payslip"
              value={latestPayslip ? fmtMoney(latestPayslip.netPay) : 'None issued'}
              sub={latestPayslip ? `${latestPayslip.month}/${latestPayslip.year} · ${latestPayslip.status}` : undefined}
              href="/payroll"
            />
          )}
          <RegisterRow label="My KPIs" value={myKpis.length} href="/performance" />
        </div>
      </section>

      <QuickActions items={employeeQuickActions} />

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="recent-reports-heading" className="space-y-2">
          <h2 id="recent-reports-heading" className="text-sm font-semibold text-foreground">
            My Recent Work Reports
          </h2>
          <div className="rounded-xl border border-border bg-card shadow-xs divide-y divide-border overflow-hidden">
            {recentReports.map((r) => (
              <div key={r.id} className="px-4 py-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium tabular-nums text-foreground">{fmtDate(r.date)}</span>
                  <span
                    className={
                      r.status === 'REVIEWED'
                        ? 'text-xs font-medium text-success'
                        : 'text-xs text-muted-foreground'
                    }
                  >
                    {r.status}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{r.tasks}</p>
                {r.comments[0] && (
                  <p className="text-xs text-secondary mt-1">
                    {r.comments[0].user.name}: {r.comments[0].comment}
                  </p>
                )}
              </div>
            ))}
            {recentReports.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-6">
                No reports yet: submit your first EOD report from Work Reports.
              </p>
            )}
          </div>
        </section>

        <section aria-labelledby="emp-notifications-heading" className="space-y-2">
          <h2 id="emp-notifications-heading" className="text-sm font-semibold text-foreground">
            Notifications
          </h2>
          <NotificationsCard items={notifs} />
        </section>
      </div>
    </div>
  )
}
