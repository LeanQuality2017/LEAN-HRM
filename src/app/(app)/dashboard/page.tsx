import Link from 'next/link'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth, getAdministeredCompanyIds, getEmployedCompanyIds } from '@/lib/api-auth'
import { isPayrollEnabled, isInstituteEnabled } from '@/lib/feature-gates'
import { AttendanceWidget } from '@/components/attendance-widget'
import { NotificationsCard } from '@/components/notifications-card'
import { Card, CardContent } from '@/components/ui/card'
import { fmtDate, fmtMoney, ROLE_LABELS } from '@/lib/constants'
import { netConfirmedFromRows } from '@/lib/institute/fee-ledger'
import { serializeMoney } from '@/lib/payroll/money'
import { resolveAttendanceCompanyId } from '@/lib/attendance'
import { getLatestPaidPayslipForEmployee } from '@/lib/payroll/employee-payslips'

function startOfToday() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

interface ActionRow {
  label: string
  count: number
  href: string
}

function PendingRow({ row }: { row: ActionRow }) {
  return (
    <Link
      href={row.href}
      className="flex items-center justify-between gap-4 px-4 py-3 min-h-11 text-sm hover:bg-muted/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="font-medium text-teal-700">{row.label}</span>
      {row.count > 0 ? (
        <span className="font-semibold tabular-nums text-amber-700">{row.count}</span>
      ) : (
        <span className="text-muted-foreground tabular-nums">None pending</span>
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
        <div className={href ? 'font-medium text-teal-700' : 'font-medium text-foreground'}>{label}</div>
        {sub && <div className="text-xs text-muted-foreground tabular-nums">{sub}</div>}
      </div>
      <div className="font-semibold tabular-nums text-foreground shrink-0">{value}</div>
    </div>
  )

  if (href) {
    return (
      <Link
        href={href}
        className="block hover:bg-muted/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
  } else if (role === 'STUDENT') {
    const instCompanies = await db.company.findMany({ where: { type: 'INSTITUTE' }, select: { id: true } })
    const instCids = instCompanies.map((c) => c.id)
    announcementWhere = { OR: [{ companyId: null }, { companyId: { in: instCids } }] }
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
      where: announcementWhere,
      orderBy: { createdAt: 'desc' },
      take: 4,
      include: { company: { select: { code: true } } },
    }),
  ])

  // ============ STUDENT DASHBOARD ============
  if (role === 'STUDENT') {
    const student = await db.student.findUnique({
      where: { userId },
      include: {
        enrollments: { include: { batch: { include: { course: true } } } },
        payments: { orderBy: { paidAt: 'desc' } },
        results: { include: { assessment: { include: { batch: { include: { course: true } } } } }, orderBy: { assessment: { date: 'desc' } } },
        placements: true,
      },
    })
    const totalPaid = student ? serializeMoney(netConfirmedFromRows(student.payments)) : serializeMoney(0)
    const courseFeeRaw = student?.enrollments[0]?.batch.course.fee
    const courseFee = courseFeeRaw ? serializeMoney(courseFeeRaw) : '0.00'
    const payments = student?.payments ?? []
    const results = student?.results ?? []

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Good day, {firstName}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {ROLE_LABELS[role]} · Institute portal · {todayLabel}
          </p>
        </div>

        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">My course</h2>
          <div className="rounded-lg border border-border bg-card divide-y divide-border">
            <RegisterRow label="My Status" value={student?.status ?? 'None'} />
            <RegisterRow label="Enrolled Batches" value={student?.enrollments.length ?? 0} />
            <RegisterRow
              label="Fees Paid"
              value={fmtMoney(totalPaid)}
              sub={courseFee !== '0.00' ? `of ${fmtMoney(courseFee)}` : undefined}
            />
            <RegisterRow label="Placements" value={student?.placements.length ?? 0} />
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">My Payments</h2>
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 border-b border-border">
                    <tr>
                      <th scope="col" className="text-left font-medium text-muted-foreground px-3 py-2">Invoice</th>
                      <th scope="col" className="text-left font-medium text-muted-foreground px-3 py-2">Method</th>
                      <th scope="col" className="text-left font-medium text-muted-foreground px-3 py-2">Date</th>
                      <th scope="col" className="text-right font-medium text-muted-foreground px-3 py-2">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-mono text-xs">{p.invoiceNo}</td>
                        <td className="px-3 py-2">{p.method}</td>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">{fmtDate(p.paidAt)}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {fmtMoney(serializeMoney(p.amount))}
                        </td>
                      </tr>
                    ))}
                    {payments.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-sm text-muted-foreground">
                          No payments recorded.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground tabular-nums">
                Showing {payments.length === 0 ? 0 : 1} to {payments.length} of {payments.length} records
              </div>
            </CardContent>
          </Card>
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">My Assessments</h2>
            <div className="rounded-lg border border-border bg-card divide-y divide-border max-h-72 overflow-y-auto">
              {results.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{r.assessment.title}</div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {r.assessment.batch.course.name} · {fmtDate(r.assessment.date)}
                    </div>
                  </div>
                  <div className="font-semibold tabular-nums shrink-0">
                    {r.score}/{r.assessment.maxScore}
                  </div>
                </div>
              ))}
              {results.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">No assessments yet.</p>
              )}
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Notifications</h2>
            <NotificationsCard items={notifs} />
          </section>
        </div>
      </div>
    )
  }

  // ============ SHARED / ADMIN / MANAGER DATA ============
  const today = startOfToday()
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdminOrHr = role === 'COMPANY_ADMIN' || role === 'HR'
  const isManager = role === 'MANAGER'
  const payrollAllowed = isPayrollEnabled()
  const instituteAllowed = isInstituteEnabled()

  if (isSuperAdmin || isCompanyAdminOrHr || isManager) {
    let empCount = 0
    let todayPresent = 0
    let pendingLeaves = 0
    let reportsToReview = 0
    let openJobs = 0
    let pendingApps = 0
    let students = 0
    let placed = 0
    let hasInstituteScope = false

    if (isSuperAdmin) {
      // Group access across all companies
      hasInstituteScope = instituteAllowed
      const [eCount, tPresent, pLeaves, rReview, oJobs, pApps, sCount, plCount] = await Promise.all([
        db.employee.count({ where: { status: 'ACTIVE' } }),
        db.attendance.count({ where: { date: today, checkIn: { not: null } } }),
        db.leaveRequest.count({ where: { status: 'PENDING' } }),
        db.dailyWorkReport.count({ where: { status: 'SUBMITTED', date: { lt: today } } }),
        db.jobOpening.count({ where: { status: 'OPEN' } }),
        db.jobApplication.count({ where: { status: { in: ['NEW', 'SCREENING'] } } }),
        instituteAllowed ? db.student.count() : 0,
        instituteAllowed ? db.student.count({ where: { status: 'PLACED' } }) : 0,
      ])
      empCount = eCount
      todayPresent = tPresent
      pendingLeaves = pLeaves
      reportsToReview = rReview
      openJobs = oJobs
      pendingApps = pApps
      students = sCount
      placed = plCount
    } else if (isCompanyAdminOrHr) {
      // Company access strictly scoped to administered company IDs
      const administeredCids = (await getAdministeredCompanyIds(auth)) || []
      if (administeredCids.length > 0) {
        const instCount = await db.company.count({ where: { id: { in: administeredCids }, type: 'INSTITUTE' } })
        hasInstituteScope = instituteAllowed && instCount > 0

        const [eCount, tPresent, pLeaves, rReview, oJobs, pApps, sCount, plCount] = await Promise.all([
          db.employee.count({ where: { status: 'ACTIVE', assignments: { some: { companyId: { in: administeredCids } } } } }),
          db.attendance.count({ where: { date: today, checkIn: { not: null }, companyId: { in: administeredCids } } }),
          db.leaveRequest.count({ where: { status: 'PENDING', employee: { assignments: { some: { companyId: { in: administeredCids } } } } } }),
          db.dailyWorkReport.count({ where: { status: 'SUBMITTED', date: { lt: today }, companyId: { in: administeredCids } } }),
          db.jobOpening.count({ where: { status: 'OPEN', companyId: { in: administeredCids } } }),
          db.jobApplication.count({ where: { status: { in: ['NEW', 'SCREENING'] }, jobOpening: { companyId: { in: administeredCids } } } }),
          hasInstituteScope ? db.student.count({ where: { companyId: { in: administeredCids } } }) : 0,
          hasInstituteScope ? db.student.count({ where: { companyId: { in: administeredCids }, status: 'PLACED' } }) : 0,
        ])
        empCount = eCount
        todayPresent = tPresent
        pendingLeaves = pLeaves
        reportsToReview = rReview
        openJobs = oJobs
        pendingApps = pApps
        students = sCount
        placed = plCount
      }
      // If administeredCids.length === 0: missing scope denies access; counts remain 0.
    } else if (isManager) {
      // Manager access strictly scoped to direct reports
      if (employeeId) {
        const [eCount, tPresent, pLeaves, rReview] = await Promise.all([
          db.employee.count({ where: { status: 'ACTIVE', managerId: employeeId } }),
          db.attendance.count({ where: { date: today, checkIn: { not: null }, employee: { managerId: employeeId } } }),
          db.leaveRequest.count({ where: { status: 'PENDING', employee: { managerId: employeeId } } }),
          db.dailyWorkReport.count({ where: { status: 'SUBMITTED', date: { lt: today }, employee: { managerId: employeeId } } }),
        ])
        empCount = eCount
        todayPresent = tPresent
        pendingLeaves = pLeaves
        reportsToReview = rReview
      }
    }

    const scopeSubtitle = isSuperAdmin
      ? 'Group overview across all companies'
      : isCompanyAdminOrHr
        ? 'Your company at a glance'
        : 'Your team at a glance'

    const actionRows: ActionRow[] = [
      { label: 'Leave approvals', count: pendingLeaves, href: '/leaves/approvals' },
      { label: 'Work reports to review', count: reportsToReview, href: '/work-reports' },
      ...(!isManager ? [{ label: 'Candidates to screen', count: pendingApps, href: '/recruitment' }] : []),
    ].sort((a, b) => b.count - a.count)

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Good day, {firstName}</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {ROLE_LABELS[role]} · {scopeSubtitle} · {todayLabel}
          </p>
        </div>

        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">Needs your action</h2>
          <div className="rounded-lg border border-border bg-card divide-y divide-border">
            {actionRows.map((row) => (
              <PendingRow key={row.href} row={row} />
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">Today</h2>
          <div className="rounded-lg border border-border bg-card divide-y divide-border">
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

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Latest Announcements</h2>
            <div className="rounded-lg border border-border bg-card divide-y divide-border">
              {announcements.map((a) => (
                <div key={a.id} className="px-4 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{a.title}</span>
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

          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Notifications</h2>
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
          return await db.attendance.findUnique({
            where: { employeeId_companyId_date: { employeeId, companyId, date: today } },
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Good day, {firstName}</h1>
        <p className="text-sm text-muted-foreground tabular-nums">
          {ROLE_LABELS[role]} · Personal register · {todayLabel}
        </p>
      </div>

      {employeeId && (
        <AttendanceWidget
          checkIn={todayAtt?.checkIn?.toISOString() ?? null}
          checkOut={todayAtt?.checkOut?.toISOString() ?? null}
          canPunch={role !== 'EMPLOYEE'}
        />
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">My requests</h2>
        <div className="rounded-lg border border-border bg-card divide-y divide-border">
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

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">My Recent Work Reports</h2>
          <div className="rounded-lg border border-border bg-card divide-y divide-border">
            {recentReports.map((r) => (
              <div key={r.id} className="px-4 py-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium tabular-nums">{fmtDate(r.date)}</span>
                  <span
                    className={
                      r.status === 'REVIEWED'
                        ? 'text-xs font-medium text-teal-700'
                        : 'text-xs text-muted-foreground'
                    }
                  >
                    {r.status}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{r.tasks}</p>
                {r.comments[0] && (
                  <p className="text-xs text-teal-800 mt-1">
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

        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">Notifications</h2>
          <NotificationsCard items={notifs} />
        </section>
      </div>
    </div>
  )
}
