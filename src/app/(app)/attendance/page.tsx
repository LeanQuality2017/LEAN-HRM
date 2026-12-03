export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { AttendanceWidget } from '@/components/attendance-widget'
import { AttendanceEditButton } from './edit-button'
import { LatePunchActions } from './late-punch-actions'
import { RegularisationPanel } from './regularisation-panel'
import { fmtDate, fmtTime, HR_ROLES } from '@/lib/constants'
import { CalendarCheck, Download, Search } from 'lucide-react'
import { PaginationControls } from '@/components/pagination-controls'
import { resolveAttendanceCompanyId, startOfZonedDay } from '@/lib/attendance'

function statusText(s: string) {
  const cls =
    s === 'PRESENT'
      ? 'text-emerald-700'
      : s === 'LATE' || s === 'HALF_DAY'
        ? 'text-amber-700'
        : s === 'ABSENT' || s === 'LOP'
          ? 'text-destructive'
          : 'text-muted-foreground'
  return <span className={`font-medium text-xs ${cls}`}>{s.replaceAll('_', ' ')}</span>
}

function latePunchStatusText(s: string) {
  const cls =
    s === 'APPLIED'
      ? 'text-emerald-700'
      : s === 'PENDING'
        ? 'text-amber-700'
        : 'text-destructive'
  return <span className={`font-medium text-xs ${cls}`}>{s}</span>
}

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ date?: string; companyId?: string; page?: string; tab?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'])
  const { role, employeeId, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdminOrHr = role === 'COMPANY_ADMIN' || role === 'HR'
  const isAdmin = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER'].includes(role)
  const canManageLatePunches = isSuperAdmin || isCompanyAdminOrHr
  const sp = await searchParams
  const isLatePunchTab = canManageLatePunches && sp.tab === 'late-punches'
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  const pendingLatePunchesCount = canManageLatePunches
    ? await db.latePunchQueue.count({
        where: isSuperAdmin
          ? { status: 'PENDING' }
          : administeredCompanyIds && administeredCompanyIds.length > 0
            ? { companyId: { in: administeredCompanyIds }, status: 'PENDING' }
            : { id: '__none__' },
      })
    : 0

  const companies = isSuperAdmin
    ? await db.company.findMany({ select: { id: true, name: true, code: true }, orderBy: { createdAt: 'asc' } })
    : isCompanyAdminOrHr && administeredCompanyIds && administeredCompanyIds.length > 0
      ? await db.company.findMany({
          where: { id: { in: administeredCompanyIds } },
          select: { id: true, name: true, code: true },
          orderBy: { createdAt: 'asc' },
        })
      : []

  const today = startOfToday()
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
  } else if (role === 'MANAGER') {
    // C5_ATTENDANCE = KEEP: existing manager reporting line filter
    if (employeeId) {
      where.employee = { managerId: employeeId }
    } else {
      where.id = '__none__'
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

  const [total, records, latePunchTotal, latePunches] = await Promise.all([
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

  const myToday = employeeId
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

  const exportFrom = sp.date || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  const exportTo = sp.date || new Date().toISOString().slice(0, 10)
  const exportUrl = `/api/export/attendance?from=${exportFrom}&to=${exportTo}`

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-bold">Attendance</h1>
        {HR_ROLES.includes(role) && !isLatePunchTab && (
          <Button asChild variant="outline" size="sm">
            <a href={exportUrl} download>
              <Download className="h-4 w-4 mr-1" /> Export CSV
            </a>
          </Button>
        )}
      </div>

      {canManageLatePunches && (
        <div className="flex flex-wrap border-b text-sm">
          <Link
            href="/attendance"
            className={`px-4 py-2 font-medium border-b-2 -mb-px transition-colors ${
              !isLatePunchTab
                ? 'border-teal-600 text-teal-700'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Attendance Records
          </Link>
          <Link
            href="/attendance?tab=late-punches"
            className={`px-4 py-2 font-medium border-b-2 -mb-px transition-colors flex items-center gap-1.5 ${
              isLatePunchTab
                ? 'border-teal-600 text-teal-700'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            Late Punches Queue
            {pendingLatePunchesCount > 0 && (
              <span className="text-xs font-semibold tabular-nums text-amber-700">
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
        <Card className="min-w-0">
          <CardContent className="p-0 min-w-0">
            <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/80 backdrop-blur text-left">
                  <tr>
                    <th className="p-3 font-medium">Punch Time</th>
                    <th className="p-3 font-medium">Employee</th>
                    <th className="p-3 font-medium">Co.</th>
                    <th className="p-3 font-medium">Target Month</th>
                    <th className="p-3 font-medium">Device / Source</th>
                    <th className="p-3 font-medium">Status</th>
                    <th className="p-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {latePunches.map((lp) => (
                    <tr key={lp.id} className="border-t hover:bg-muted/40">
                      <td className="p-3 whitespace-nowrap tabular-nums">{fmtDate(lp.punchTime)} {fmtTime(lp.punchTime)}</td>
                      <td className="p-3">
                        <div className="font-medium">{lp.employee.user.name}</div>
                        <div className="text-xs font-mono text-muted-foreground">{lp.employee.employeeCode}</div>
                      </td>
                      <td className="p-3">
                        <span className="font-mono text-xs">{lp.company.code}</span>
                      </td>
                      <td className="p-3 whitespace-nowrap tabular-nums">{lp.targetMonth}/{lp.targetYear}</td>
                      <td className="p-3 text-xs text-muted-foreground">{lp.deviceId || 'BIOMETRIC'}</td>
                      <td className="p-3">
                        {latePunchStatusText(lp.status)}
                      </td>
                      <td className="p-3 text-right">
                        <LatePunchActions id={lp.id} status={lp.status} />
                      </td>
                    </tr>
                  ))}
                  {!latePunches.length && (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-muted-foreground">
                        <CalendarCheck className="h-8 w-8 mx-auto mb-2 opacity-40" />
                        No late punches queued.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <PaginationControls
              page={page}
              pageSize={pageSize}
              total={latePunchTotal}
              baseUrl="/attendance"
              searchParams={{ tab: 'late-punches', companyId: sp.companyId }}
            />
          </CardContent>
        </Card>
      ) : (
        <Card className="min-w-0">
          <CardContent className="p-0 min-w-0">
            <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/80 backdrop-blur text-left">
                  <tr>
                    <th className="p-3 font-medium">Date</th>
                    {isAdmin && <th className="p-3 font-medium">Employee</th>}
                    {isAdmin && <th className="p-3 font-medium">Co.</th>}
                    <th className="p-3 font-medium">In</th>
                    <th className="p-3 font-medium">Out</th>
                    <th className="p-3 font-medium">Status</th>
                    <th className="p-3 font-medium">Source</th>
                    {['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role) && <th className="p-3 font-medium"></th>}
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r.id} className="border-t hover:bg-muted/40">
                      <td className="p-3 whitespace-nowrap tabular-nums">{fmtDate(r.date)}</td>
                      {isAdmin && <td className="p-3"><div className="font-medium">{r.employee.user.name}</div><div className="text-xs font-mono text-muted-foreground">{r.employee.employeeCode}</div></td>}
                      {isAdmin && <td className="p-3"><span className="font-mono text-xs">{r.company.code}</span></td>}
                      <td className="p-3 whitespace-nowrap tabular-nums">{fmtTime(r.checkIn)}</td>
                      <td className="p-3 whitespace-nowrap tabular-nums">{fmtTime(r.checkOut)}</td>
                      <td className="p-3">{statusText(r.isLop ? 'LOP' : r.status)}</td>
                      <td className="p-3 text-xs text-muted-foreground">{r.source}</td>
                      {['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR'].includes(role) && (
                        <td className="p-3"><AttendanceEditButton id={r.id} status={r.status} note={r.note} /></td>
                      )}
                    </tr>
                  ))}
                  {!records.length && (
                    <tr><td colSpan={8} className="p-8 text-center text-muted-foreground"><CalendarCheck className="h-8 w-8 mx-auto mb-2 opacity-40" />No attendance records found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <PaginationControls
              page={page}
              pageSize={pageSize}
              total={total}
              baseUrl="/attendance"
              searchParams={{ date: sp.date, companyId: sp.companyId }}
            />
          </CardContent>
        </Card>
      )}

      {!isLatePunchTab && <RegularisationPanel role={role} employeeId={employeeId} />}
    </div>
  )
}

function startOfToday() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}
