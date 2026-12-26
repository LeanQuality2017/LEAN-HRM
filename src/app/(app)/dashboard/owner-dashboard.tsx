'use client'

import Link from 'next/link'
import {
  ArrowRight,
  Building2,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  GraduationCap,
  KeyRound,
  Lock,
  Settings,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react'
import { PageHeader } from '@/components/page-header'
import { NotificationsCard } from '@/components/notifications-card'
import { TutorialLauncher } from '@/components/tutorial/tutorial-launcher'
import { MissionLauncher } from '@/components/tutorial/mission-launcher'
import { fmtDate } from '@/lib/constants'
import type { OwnerDashboardData } from '@/lib/dashboard/owner-queries'
import { DashboardCompanyFilter } from './company-filter'
import {
  FinancialRevealButton,
  MaskedMoneyValue,
  OwnerFinancialProvider,
  useOwnerFinancials,
} from './owner-financial-context'
import { OwnerDashboardChartsLoader } from './owner-charts-loader'

interface NotificationItem {
  id: string
  title: string
  message: string | null
  isRead: boolean
  createdAt: Date
  link: string | null
}

interface AnnouncementItem {
  id: string
  title: string
  content: string
  createdAt: Date
  company: { code: string } | null
}

function OwnerPayrollKpiCard({
  hasRun,
  monthLabel,
  payrollEnabled,
}: {
  hasRun: boolean
  monthLabel: string
  payrollEnabled: boolean
}) {
  const { data } = useOwnerFinancials()

  return (
    <div className="flex h-full flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">Monthly payroll</span>
        <Wallet className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
      </div>
      <div className="text-2xl font-semibold tracking-tight leading-none">
        {!payrollEnabled ? (
          <span className="text-sm font-medium text-muted-foreground">Module off</span>
        ) : (
          <MaskedMoneyValue
            value={data?.payroll?.monthlyGross}
            hasValue={hasRun}
            emptyLabel="No run yet"
          />
        )}
      </div>
      <div className="text-[11px] text-muted-foreground tabular-nums">
        {payrollEnabled
          ? hasRun
            ? `Gross total · ${monthLabel}`
            : `No payroll run for ${monthLabel}`
          : 'Enable payroll module to track'}
      </div>
    </div>
  )
}

function OwnerCompanyPayrollCell({
  companyId,
  hasRun,
  status,
  payrollEnabled,
}: {
  companyId: string
  hasRun: boolean
  status: string | null
  payrollEnabled: boolean
}) {
  const { data } = useOwnerFinancials()
  if (!payrollEnabled) {
    return <span className="text-xs text-muted-foreground">Disabled</span>
  }
  const entry = data?.payroll?.byCompany[companyId]
  return (
    <div className="flex flex-col items-end gap-0.5">
      <MaskedMoneyValue value={entry?.gross} hasValue={hasRun} emptyLabel="No run" />
      {hasRun && status && (
        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          {status}
        </span>
      )}
    </div>
  )
}

function OwnerInstituteFinancialCells() {
  const { data } = useOwnerFinancials()
  return (
    <>
      <div className="rounded-lg border border-border bg-background px-4 py-3">
        <div className="text-xs text-muted-foreground">Fee collections (month)</div>
        <div className="mt-1 text-lg font-semibold leading-snug">
          <MaskedMoneyValue value={data?.institute?.feeCollectionsThisMonth} />
        </div>
      </div>
      <div className="rounded-lg border border-border bg-background px-4 py-3">
        <div className="text-xs text-muted-foreground">Outstanding fees</div>
        <div className="mt-1 text-lg font-semibold leading-snug">
          <MaskedMoneyValue value={data?.institute?.outstandingFees} />
        </div>
      </div>
    </>
  )
}

export function OwnerDashboard({
  displayName,
  greeting,
  todayLabel,
  dashboard,
  announcements,
  notifications,
}: {
  displayName: string
  greeting: string
  todayLabel: string
  dashboard: OwnerDashboardData
  announcements: AnnouncementItem[]
  notifications: NotificationItem[]
}) {
  const {
    companies,
    selectedCompany,
    payrollEnabled,
    hasInstituteScope,
    currentMonthLabel,
    kpis,
    hasSharedEmployees,
    sumCompanyHeadcount,
    companyComparison,
    monthlyAttendanceTrend,
    pendingActions,
    instituteOverview,
    recentActivity,
  } = dashboard

  const scopeSubtitle = selectedCompany
    ? `${selectedCompany.code} · ${selectedCompany.name}`
    : `All ${companies.length} companies consolidated`

  const companyQuerySuffix = selectedCompany
    ? `?companyId=${encodeURIComponent(selectedCompany.id)}`
    : ''

  const quickActions = [
    { label: 'Add Employee', href: '/employees/register', icon: UserPlus },
    { label: 'Create Account', href: '/accounts', icon: KeyRound },
    { label: 'Review Approvals', href: '/leaves/approvals', icon: ClipboardCheck },
    ...(payrollEnabled
      ? [{ label: 'Payroll', href: '/payroll', icon: Wallet }]
      : []),
    { label: 'Company Settings', href: '/companies', icon: Settings },
    { label: 'Lifecycle Queue', href: '/employees/lifecycle', icon: ShieldCheck },
    ...(hasInstituteScope
      ? [{ label: 'YBW Students', href: '/institute/students', icon: GraduationCap }]
      : []),
    { label: 'Audit Log', href: '/audit', icon: Building2 },
  ]

  return (
    <OwnerFinancialProvider companyId={selectedCompany?.id ?? null}>
      <div className="space-y-6">
        {/* Header & Controls */}
        <div data-tour="dashboard-welcome" className="scroll-mt-24">
          <PageHeader
            title={`Owner Dashboard`}
            description={`${greeting}, ${displayName} · ${scopeSubtitle} · ${todayLabel}`}
            actions={
              <div className="flex flex-wrap items-center gap-2.5">
                <FinancialRevealButton />
                <TutorialLauncher tutorialId="super-admin-dashboard" />
                <MissionLauncher
                  missionId="super-admin-fresh-start"
                  label="Setup Guide"
                />
                {selectedCompany && (
                  <Link
                    href="/dashboard"
                    className="inline-flex min-h-10 items-center px-2 text-xs font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                  >
                    All companies
                  </Link>
                )}
                {companies.length > 1 && (
                  <DashboardCompanyFilter
                    companies={companies}
                    selectedCompanyId={selectedCompany?.id ?? null}
                  />
                )}
              </div>
            }
          />
        </div>

        {/* Essential Owner KPIs */}
        <section
          aria-label="Key business metrics"
          data-tour="dashboard-kpis"
          className="scroll-mt-24 space-y-2"
        >
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {/* Active Employees */}
            <Link
              href={`/employees${companyQuerySuffix}`}
              className="flex h-full flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Active employees</span>
                <Users className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
              </div>
              <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground leading-none">
                {kpis.activeEmployees}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {hasSharedEmployees
                  ? `Deduplicated (${sumCompanyHeadcount} assignments)`
                  : kpis.activeEmployees === 0
                    ? 'No active staff'
                    : 'Excludes owner accounts'}
              </div>
            </Link>

            {/* Attendance Today: Present / Absent / Leave */}
            <Link
              href="/attendance"
              className="flex h-full flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Today attendance</span>
                <CalendarCheck className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-sm tabular-nums">
                <span className="font-semibold text-success" title="Present today">
                  {kpis.presentToday} P
                </span>
                <span className="font-semibold text-warning" title="On leave today">
                  {kpis.onLeaveToday} L
                </span>
                <span className="font-semibold text-destructive" title="Absent today">
                  {kpis.absentToday} A
                </span>
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {kpis.activeEmployees === 0
                  ? 'No active staff today'
                  : kpis.notMarkedToday > 0
                    ? `${kpis.notMarkedToday} not marked yet`
                    : 'All staff accounted for'}
              </div>
            </Link>

            {/* Monthly Payroll Expense (Masked by default) */}
            <OwnerPayrollKpiCard
              hasRun={kpis.hasPayrollRunThisMonth}
              monthLabel={currentMonthLabel}
              payrollEnabled={payrollEnabled}
            />

            {/* Pending Approvals */}
            <a
              href="#pending-action-center"
              className="flex h-full flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Pending approvals</span>
                <CalendarClock
                  className={`h-4 w-4 shrink-0 ${kpis.pendingApprovals > 0 ? 'text-warning' : 'text-muted-foreground'}`}
                  aria-hidden="true"
                />
              </div>
              <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground leading-none">
                {kpis.pendingApprovals}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {kpis.pendingApprovals > 0 ? 'Requires owner review' : 'All queues clear'}
              </div>
            </a>

            {/* New Joiners */}
            <Link
              href="/employees"
              className="flex h-full flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">New joiners</span>
                <UserPlus className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
              </div>
              <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground leading-none">
                {kpis.newJoinersThisMonth}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                Joined in {currentMonthLabel}
              </div>
            </Link>

            {/* Probation Confirmations & Upcoming Exits */}
            <Link
              href="/employees/lifecycle"
              className="flex h-full flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Probation &amp; exits</span>
                <UserMinus className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono tabular-nums">
                <span className="text-xl font-semibold text-foreground leading-none">
                  {kpis.probationConfirmationsDue}
                </span>
                <span className="text-xs text-muted-foreground">due</span>
                <span className="text-xl font-semibold text-foreground leading-none">
                  {kpis.upcomingExits}
                </span>
                <span className="text-xs text-muted-foreground">exits</span>
              </div>
              <div className="text-[11px] text-muted-foreground">
                Next 30 days &amp; scheduled exits
              </div>
            </Link>
          </div>
        </section>

        {/* Pending Action Center + Company Comparison Table */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Pending Action Center */}
          <section
            id="pending-action-center"
            aria-labelledby="pending-center-heading"
            data-tour="dashboard-pending-center"
            className="lg:col-span-5 min-w-0 rounded-xl border border-border bg-card overflow-hidden scroll-mt-24"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
              <div>
                <h2 id="pending-center-heading" className="text-sm font-semibold text-foreground">
                  Pending Action Center
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Authorized owner decisions &amp; approvals
                </p>
              </div>
              {kpis.pendingApprovals > 0 ? (
                <span className="inline-flex items-center rounded-full bg-warning/10 px-2.5 py-0.5 text-xs font-mono font-semibold tabular-nums text-warning shrink-0">
                  {kpis.pendingApprovals}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success shrink-0">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  Clear
                </span>
              )}
            </div>

            <div className="divide-y divide-border">
              {pendingActions.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="flex items-center justify-between gap-3 px-5 py-3 min-h-12 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                      <span className="truncate">{item.label}</span>
                      {item.requiresStepUp && (
                        <Lock
                          className="h-3 w-3 text-muted-foreground shrink-0"
                          aria-label="Password reconfirmation required"
                        />
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {item.description}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.count > 0 ? (
                      <span className="inline-flex min-w-7 items-center justify-center rounded-full bg-warning/10 px-2 py-0.5 text-xs font-mono font-semibold tabular-nums text-warning">
                        {item.count}
                      </span>
                    ) : (
                      <span className="text-xs font-mono text-muted-foreground tabular-nums">0</span>
                    )}
                    <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* Company Comparison Table */}
          <section
            aria-labelledby="company-comparison-heading"
            data-tour="dashboard-company-table"
            className="lg:col-span-7 min-w-0 rounded-xl border border-border bg-card overflow-hidden flex flex-col scroll-mt-24"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
              <div>
                <h2 id="company-comparison-heading" className="text-sm font-semibold text-foreground">
                  Company Comparison
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Headcount, attendance today &amp; {currentMonthLabel} payroll expense
                </p>
              </div>
              <Link
                href="/companies"
                className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors shrink-0"
              >
                All companies
              </Link>
            </div>

            {companyComparison.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
                No active companies in scope.
              </div>
            ) : (
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-left text-xs font-medium text-muted-foreground">
                      <th className="px-5 py-2.5">Company</th>
                      <th className="px-4 py-2.5 text-right">Employees</th>
                      <th className="px-4 py-2.5 text-right">Attendance</th>
                      <th className="px-4 py-2.5 text-right">Payroll ({currentMonthLabel})</th>
                      <th className="px-5 py-2.5 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {companyComparison.map((row) => (
                      <tr key={row.id} className="hover:bg-muted/25 transition-colors">
                        <td className="px-5 py-3 align-middle">
                          <div className="font-medium text-foreground">{row.name}</div>
                          <div className="text-xs text-muted-foreground font-mono">
                            {row.code} · {row.type === 'INSTITUTE' ? 'Institute' : 'Company'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right align-middle font-mono tabular-nums text-foreground">
                          {row.activeEmployees}
                        </td>
                        <td className="px-4 py-3 text-right align-middle font-mono tabular-nums">
                          {row.activeEmployees === 0 ? (
                            <span className="text-xs text-muted-foreground">—</span>
                          ) : (
                            <div className="flex flex-col items-end">
                              <span className="text-foreground">
                                {row.presentToday}/{row.activeEmployees}
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                {row.attendancePercent ?? 0}%
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right align-middle">
                          <OwnerCompanyPayrollCell
                            companyId={row.id}
                            hasRun={row.hasPayrollRunThisMonth}
                            status={row.payrollRunStatus}
                            payrollEnabled={payrollEnabled}
                          />
                        </td>
                        <td className="px-5 py-3 text-right align-middle">
                          <Link
                            href={`/companies/${row.id}`}
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            Open
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {hasSharedEmployees && (
              <div className="border-t border-border bg-muted/20 px-5 py-2.5 text-xs text-muted-foreground">
                Note: Per-company counts total {sumCompanyHeadcount} active assignments, while the consolidated KPI shows {kpis.activeEmployees} unique employees (shared staff deduplicated).
              </div>
            )}
          </section>
        </div>

        {/* 3 Essential Charts */}
        <OwnerDashboardChartsLoader
          monthlyAttendanceTrend={monthlyAttendanceTrend}
          headcountByCompany={companyComparison.map((c) => ({
            code: c.code,
            name: c.name,
            count: c.activeEmployees,
          }))}
          payrollEnabled={payrollEnabled}
          currentMonthLabel={currentMonthLabel}
        />

        {/* YBW Institute Overview (Only in All Companies or authorized Institute view) */}
        {hasInstituteScope && instituteOverview && (
          <section
            aria-labelledby="owner-institute-heading"
            data-tour="dashboard-institute"
            className="rounded-xl border border-border bg-card p-5 space-y-4 scroll-mt-24"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="inline-flex size-8 items-center justify-center rounded-lg bg-muted text-foreground">
                  <GraduationCap className="h-4 w-4" aria-hidden="true" />
                </div>
                <div>
                  <h2 id="owner-institute-heading" className="text-sm font-semibold text-foreground">
                    {instituteOverview.companyCode} Institute Overview
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Students, admissions, fees &amp; placement pipeline
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
                <Link href="/institute/students" className="text-foreground underline underline-offset-4 hover:text-muted-foreground">
                  Students
                </Link>
                <Link href="/institute/fees" className="text-foreground underline underline-offset-4 hover:text-muted-foreground">
                  Fees
                </Link>
                <Link href="/institute/placements" className="text-foreground underline underline-offset-4 hover:text-muted-foreground">
                  Placements
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              <div className="rounded-lg border border-border bg-background px-4 py-3">
                <div className="text-xs text-muted-foreground">Active students</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                  {instituteOverview.activeStudents}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background px-4 py-3">
                <div className="text-xs text-muted-foreground">Admissions (month)</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                  {instituteOverview.admissionsThisMonth}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background px-4 py-3">
                <div className="text-xs text-muted-foreground">Course enrollments</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                  {instituteOverview.activeEnrollments}
                </div>
              </div>
              <OwnerInstituteFinancialCells />
              <div className="rounded-lg border border-border bg-background px-4 py-3">
                <div className="text-xs text-muted-foreground">Placements</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                  {instituteOverview.placedStudents}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background px-4 py-3">
                <div className="text-xs text-muted-foreground">Upcoming interviews</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
                  {instituteOverview.upcomingInterviews}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Quick Actions */}
        <section aria-labelledby="owner-quick-actions-heading" className="space-y-3">
          <h2 id="owner-quick-actions-heading" className="text-sm font-semibold text-foreground">
            Quick Actions
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {quickActions.map((action) => {
              const Icon = action.icon
              return (
                <Link
                  key={action.href}
                  href={action.href}
                  className="group flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 min-h-12 text-sm font-medium text-foreground transition-colors hover:bg-primary hover:text-primary-foreground hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground transition-colors group-hover:bg-primary-foreground/15 group-hover:text-primary-foreground">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="truncate">{action.label}</span>
                </Link>
              )
            })}
          </div>
        </section>

        {/* Recent Admin Activity + Announcements + Notifications */}
        <div className="grid gap-6 lg:grid-cols-3">
          <section
            aria-labelledby="owner-activity-heading"
            className="min-w-0 rounded-xl border border-border bg-card overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
              <h2 id="owner-activity-heading" className="text-sm font-semibold text-foreground">
                Recent Admin Activity
              </h2>
              <Link
                href="/audit"
                className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                Audit log
              </Link>
            </div>
            <div className="divide-y divide-border">
              {recentActivity.map((item) => (
                <div key={item.id} className="px-5 py-3 text-xs">
                  <div className="font-medium text-foreground">{item.summary}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-muted-foreground">
                    <span className="truncate">{item.actorName}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {fmtDate(item.createdAt)}
                    </span>
                  </div>
                </div>
              ))}
              {recentActivity.length === 0 && (
                <p className="px-5 py-8 text-center text-xs text-muted-foreground">
                  No administrative activity recorded yet.
                </p>
              )}
            </div>
          </section>

          <section
            aria-labelledby="owner-announcements-heading"
            className="min-w-0 rounded-xl border border-border bg-card overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
              <h2 id="owner-announcements-heading" className="text-sm font-semibold text-foreground">
                Announcements
              </h2>
              <Link
                href="/announcements"
                className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                View all
              </Link>
            </div>
            <div className="divide-y divide-border">
              {announcements.map((a) => (
                <div key={a.id} className="px-5 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground truncate">{a.title}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground shrink-0">
                      {a.company ? a.company.code : 'ALL'}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-muted-foreground">{a.content}</p>
                </div>
              ))}
              {announcements.length === 0 && (
                <p className="px-5 py-8 text-center text-xs text-muted-foreground">
                  No announcements.
                </p>
              )}
            </div>
          </section>

          <section aria-labelledby="owner-notifications-heading" className="min-w-0">
            <h2 id="owner-notifications-heading" className="sr-only">
              Notifications
            </h2>
            <NotificationsCard items={notifications} />
          </section>
        </div>
      </div>
    </OwnerFinancialProvider>
  )
}
