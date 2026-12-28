export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/page-header'
import { AttendanceWidget } from '@/components/attendance-widget'
import { AttendanceRecordsTable, type AttendanceRowViewModel } from './edit-button'
import { LatePunchesTable, type LatePunchRowViewModel } from './late-punch-actions'
import { RegularisationPanel } from './regularisation-panel'
import { fmtDate, fmtTime, HR_ROLES } from '@/lib/constants'
import { Download, Search } from 'lucide-react'
import { PaginationControls } from '@/components/pagination-controls'
import { computeMonthlyLateMarkSummary, resolveAttendanceCompanyId, startOfZonedDay } from '@/lib/attendance'
import { computeEligibleRegularisationWindow } from '@/lib/payroll/policy'

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ date?: string; companyId?: string; page?: string; tab?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'])
  const { role, employeeId, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdminOrHr = role === 'COMPANY_ADMIN' || role === 'HR'
  const isAdmin = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)
  const canManageLatePunches = isSuperAdmin || isCompanyAdminOrHr
  const sp = await searchParams

  // Resolve employee's active attendance company once (used for both regularisation window & today punch status)
  let resolvedEmployeeCompanyId: string | null = null
  if (employeeId) {
    try {
      resolvedEmployeeCompanyId = await resolveAttendanceCompanyId(employeeId)
    } catch {
      resolvedEmployeeCompanyId = null
    }
  }
  const regCompanyId: string | null = sp.companyId || resolvedEmployeeCompanyId
  const regNow = new Date()
  const isLatePunchTab = canManageLatePunches && sp.tab === 'late-punches'
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  const dateFilter = sp.date ? { gte: new Date(sp.date), lt: new Date(new Date(sp.date).getTime() + 86400000) } : undefined

  const where: Record<string, unknown> = {}

  if (isSuperAdmin) {
    if (sp.companyId) where.companyId = sp.companyId
  } else if (isCompanyAdminOrHr) {
    if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
      where.id = '__none__'
    } else {
      if (sp.companyId && administeredCompanyIds.includes(sp.companyId)) {
        where.companyId = sp.companyId
      } else {
        where.companyId = { in: administeredCompanyIds }
      }
    }
  } else if (role === 'EMPLOYEE') {
    if (employeeId) {
      where.employeeId = employeeId
    } else {
      where.id = '__none__'
    }
  } else {
    where.id = '__none__'
  }

  if (dateFilter) {
    where.date = dateFilter
  }

  let latePunchWhere: Record<string, unknown> = {}
  if (isLatePunchTab) {
    if (isSuperAdmin) {
      if (sp.companyId) latePunchWhere.companyId = sp.companyId
    } else if (isCompanyAdminOrHr) {
      if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
        latePunchWhere.id = '__none__'
      } else {
        if (sp.companyId && administeredCompanyIds.includes(sp.companyId)) {
          latePunchWhere.companyId = sp.companyId
        } else {
          latePunchWhere.companyId = { in: administeredCompanyIds }
        }
      }
    }
  }

  const [
    regCompany,
    regVersions,
    regLegacyRule,
    resolvedEmpCompany,
    pendingLatePunchesCount,
    companies,
    total,
    records,
    latePunchTotal,
    latePunches,
  ] = await Promise.all([
    regCompanyId
      ? db.company.findUnique({ where: { id: regCompanyId }, select: { timezone: true } })
      : Promise.resolve(null),
    regCompanyId
      ? db.companyPayRuleVersion.findMany({
          where: { companyId: regCompanyId },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        })
      : Promise.resolve([]),
    regCompanyId
      ? db.companyPayRule.findUnique({ where: { companyId: regCompanyId } })
      : Promise.resolve(null),
    resolvedEmployeeCompanyId && resolvedEmployeeCompanyId !== regCompanyId
      ? db.company.findUnique({ where: { id: resolvedEmployeeCompanyId }, select: { timezone: true } })
      : Promise.resolve(null),
    canManageLatePunches
      ? db.latePunchQueue.count({
          where: isSuperAdmin
            ? { status: 'PENDING' }
            : administeredCompanyIds && administeredCompanyIds.length > 0
              ? { companyId: { in: administeredCompanyIds }, status: 'PENDING' }
              : { id: '__none__' },
        })
      : Promise.resolve(0),
    isSuperAdmin
      ? db.company.findMany({ select: { id: true, name: true, code: true }, orderBy: { createdAt: 'asc' } })
      : isCompanyAdminOrHr && administeredCompanyIds && administeredCompanyIds.length > 0
        ? db.company.findMany({
            where: { id: { in: administeredCompanyIds } },
            select: { id: true, name: true, code: true },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
    isLatePunchTab ? Promise.resolve(0) : db.attendance.count({ where }),
    isLatePunchTab
      ? Promise.resolve([])
      : db.attendance.findMany({
          where,
          orderBy: { date: 'desc' },
          skip,
          take: pageSize,
          include: { employee: { select: { employeeCode: true, user: { select: { name: true } } } }, company: { select: { code: true } } },
        }),
    isLatePunchTab ? db.latePunchQueue.count({ where: latePunchWhere }) : Promise.resolve(0),
    isLatePunchTab
      ? db.latePunchQueue.findMany({
          where: latePunchWhere,
          orderBy: { createdAt: 'desc' },
          skip,
          take: pageSize,
          include: { employee: { select: { employeeCode: true, user: { select: { name: true } } } }, company: { select: { code: true } } },
        })
      : Promise.resolve([]),
  ])

  const regTz = regCompany?.timezone || 'Asia/Kolkata'
  const regWindow = computeEligibleRegularisationWindow(
    regVersions,
    regLegacyRule,
    regNow,
    regTz
  )
  const regWindowDays = regWindow.currentMonthWindowDays
  const regPrevMonthWindowDays = regWindow.previousMonthWindowDays
  const regTodayDateKey = regWindow.todayDateKey
  const regEarliestDateKey = regWindow.earliestAllowedDateKey

  const myTodayTz =
    resolvedEmployeeCompanyId === regCompanyId
      ? regTz
      : resolvedEmpCompany?.timezone || 'Asia/Kolkata'

  const [myToday, myMonthLateRows] = await Promise.all([
    employeeId && resolvedEmployeeCompanyId
      ? db.attendance.findUnique({
          where: {
            employeeId_companyId_date: {
              employeeId,
              companyId: resolvedEmployeeCompanyId,
              date: startOfZonedDay(regNow, myTodayTz),
            },
          },
        })
      : Promise.resolve(null),
    employeeId && regCompanyId
      ? (() => {
          const [y, m] = regTodayDateKey.split('-').map(Number)
          const monthStart = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0))
          const monthEnd = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999))
          return db.attendance.findMany({
            where: {
              employeeId,
              companyId: regCompanyId,
              date: { gte: monthStart, lte: monthEnd },
            },
            select: { date: true, status: true, lateMinutes: true, isLop: true },
          })
        })()
      : Promise.resolve([]),
  ])

  const lateMarkSummary = employeeId
    ? computeMonthlyLateMarkSummary(myMonthLateRows, regTz)
    : null

  const exportFrom = sp.date || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  const exportTo = sp.date || new Date().toISOString().slice(0, 10)
  const exportUrl = `/api/export/attendance?from=${exportFrom}&to=${exportTo}`
  const canEditAttendance = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role)

  const attendanceRows: AttendanceRowViewModel[] = records.map((r) => ({
    id: r.id,
    dateLabel: fmtDate(r.date),
    employeeName: r.employee.user.name,
    employeeCode: r.employee.employeeCode,
    companyCode: r.company.code,
    checkInLabel: fmtTime(r.checkIn),
    checkOutLabel: fmtTime(r.checkOut),
    displayStatus: r.isLop ? 'LOP' : r.status,
    status: r.status,
    note: r.note,
    source: r.source,
  }))

  const latePunchRows: LatePunchRowViewModel[] = latePunches.map((lp) => ({
    id: lp.id,
    punchTimeLabel: `${fmtDate(lp.punchTime)} ${fmtTime(lp.punchTime)}`,
    employeeName: lp.employee.user.name,
    employeeCode: lp.employee.employeeCode,
    companyCode: lp.company.code,
    targetMonthLabel: `${lp.targetMonth}/${lp.targetYear}`,
    deviceLabel: lp.deviceId || 'BIOMETRIC',
    status: lp.status,
  }))

  return (
    <div className="space-y-4 min-w-0">
      <PageHeader
        title="Attendance"
        breadcrumbs={[{ label: 'Attendance' }]}
        actions={
          HR_ROLES.includes(role) && !isLatePunchTab ? (
            <Button asChild variant="outline" size="sm" className="min-h-11 md:min-h-0">
              <a href={exportUrl} download>
                <Download className="h-4 w-4 mr-1" /> Export CSV
              </a>
            </Button>
          ) : undefined
        }
      />

      {employeeId && lateMarkSummary && !isLatePunchTab && (
        <div
          aria-label="Monthly late mark summary"
          className="rounded-lg border bg-card px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-3"
        >
          <div className="space-y-0.5">
            <p className="font-medium text-foreground">
              Monthly Late Marks ({regTodayDateKey.slice(0, 7)})
            </p>
            <p className="text-xs text-muted-foreground">
              Every 3 eligible late marks triggers 1 half-day (0.50 LOP) deduction. Half-days (worked &lt; 4 hrs) are excluded from late-mark penalties.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 tabular-nums text-xs sm:text-sm">
            <span>
              Late marks: <strong>{lateMarkSummary.eligibleLateCount}</strong>
            </span>
            <span>
              Half-day deductions: <strong>{lateMarkSummary.halfDayDeductionsCount}</strong>{' '}
              ({lateMarkSummary.lateMarkLopDays.toFixed(2)} LOP)
            </span>
            <span className="text-muted-foreground">
              Next deduction in: {lateMarkSummary.remainingToNextDeduction}
            </span>
          </div>
        </div>
      )}

      {canManageLatePunches && (
        <div className="flex flex-wrap border-b text-sm">
          <Link
            href="/attendance"
            className={`px-4 py-2 font-medium border-b-2 -mb-px transition-colors ${
              !isLatePunchTab
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Attendance Records
          </Link>
          <Link
            href="/attendance?tab=late-punches"
            className={`px-4 py-2 font-medium border-b-2 -mb-px transition-colors flex items-center gap-1.5 ${
              isLatePunchTab
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Late Punches Queue
            {pendingLatePunchesCount > 0 && (
              <span className="text-xs font-semibold tabular-nums text-warning">
                {pendingLatePunchesCount}
              </span>
            )}
          </Link>
        </div>
      )}

      {role !== 'SUPER_ADMIN' && employeeId && (
        <AttendanceWidget checkIn={myToday?.checkIn?.toISOString() ?? null} checkOut={myToday?.checkOut?.toISOString() ?? null} canPunch={true} />
      )}

      {isAdmin && !isLatePunchTab && (
        <form className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          <Label htmlFor="attendance-filter-date" className="sr-only">Filter by date</Label>
          <Input id="attendance-filter-date" type="date" name="date" defaultValue={sp.date ?? ''} className="w-40 max-w-full min-h-11" />
          {(isSuperAdmin || isCompanyAdminOrHr) && companies.length > 0 && (
            <>
              <Label htmlFor="attendance-filter-company" className="sr-only">Filter by company</Label>
              <select
                id="attendance-filter-company"
                name="companyId"
                defaultValue={sp.companyId ?? ''}
                className="h-11 w-full sm:w-auto max-w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">{isSuperAdmin ? 'All companies' : 'All assigned companies'}</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </>
          )}
          <Button type="submit" variant="outline" size="sm" className="min-h-11"><Search className="h-4 w-4 mr-1" /> Filter</Button>
          <Button asChild variant="ghost" size="sm" className="min-h-11"><a href="/attendance">Reset</a></Button>
        </form>
      )}

      {isLatePunchTab ? (
        <div className="space-y-2 min-w-0">
          <LatePunchesTable rows={latePunchRows} />
          <PaginationControls
            page={page}
            pageSize={pageSize}
            total={latePunchTotal}
            baseUrl="/attendance"
            searchParams={{ tab: 'late-punches', companyId: sp.companyId }}
          />
        </div>
      ) : (
        <div className="space-y-2 min-w-0">
          <AttendanceRecordsTable
            rows={attendanceRows}
            isAdmin={isAdmin}
            canEdit={canEditAttendance}
          />
          <PaginationControls
            page={page}
            pageSize={pageSize}
            total={total}
            baseUrl="/attendance"
            searchParams={{ date: sp.date, companyId: sp.companyId }}
          />
        </div>
      )}

      {!isLatePunchTab && (
        <RegularisationPanel
          role={role}
          employeeId={employeeId}
          windowDays={regWindowDays}
          previousMonthWindowDays={regPrevMonthWindowDays}
          earliestAllowedDate={regEarliestDateKey}
          latestAllowedDate={regTodayDateKey}
        />
      )}
    </div>
  )
}
