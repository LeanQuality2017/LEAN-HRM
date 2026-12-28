'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  IndianRupee,
  Loader2,
  ReceiptIndianRupee,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { StatCard } from '@/components/stat-card'
import {
  FEE_CATEGORIES,
  FEE_CATEGORY_LABELS,
  FEE_KIND,
  FEE_PAYMENT_METHODS,
  FEE_STATUS,
  FEE_STATUSES,
  fmtDate,
  fmtMoney,
  type FeeCategory,
} from '@/lib/constants'
import { ChequeActions, RecordFeeButton, VoidButton } from './actions'

export interface FeesDashboardData {
  metrics: {
    todayCleared: string
    monthCleared: string
    totalCleared: string
    totalOutstanding: string
    totalOverdue: string
    overdueInstallmentCount: number
    pendingChequeAmount: string
    pendingChequeCount: number
    bouncedChequeAmount: string
    bouncedChequeCount: number
    configuredAccountCount: number
  }
  courseSummaries: Array<{
    courseId: string
    code: string
    name: string
    totalAgreed: string
    cleared: string
    pendingCheques: string
    outstanding: string
    transactionCount: number
  }>
  paymentModeSummaries: Array<{
    method: string
    cleared: string
    count: number
  }>
  upcomingDues: Array<{
    installmentId: string
    studentId: string
    studentCode: string
    studentName: string
    courseCode: string
    courseName: string
    label: string | null
    dueDate: string
    remainingAmount: string
    status: string
    isOverdue: boolean
  }>
  page: number
  pageSize: number
  total: number
  transactions: Array<{
    id: string
    receiptNo: string
    invoiceNo: string
    kind: string
    status: string
    category: string
    method: string
    amount: string
    referenceDisplay: string | null
    chequeNo: string | null
    chequeBank: string | null
    chequeDate: string | null
    note: string | null
    voidReason: string | null
    paidAt: string
    student: { id: string; name: string; code: string; status: string }
    course: { id: string; name: string; code: string } | null
    receivedByName: string | null
  }>
}

function feeStatusText(status: string) {
  const map: Record<string, string> = {
    [FEE_STATUS.CONFIRMED]: 'text-success font-medium',
    [FEE_STATUS.PENDING]: 'text-amber-700 dark:text-amber-400 font-medium',
    [FEE_STATUS.BOUNCED]: 'text-destructive font-medium',
    [FEE_STATUS.VOID]: 'text-destructive font-medium',
  }
  return <span className={`text-xs ${map[status] ?? 'text-muted-foreground'}`}>{status}</span>
}

export function FeesDashboardClient({
  initialData,
  courses,
  batches,
  students = [],
  canRecord,
  canVoid,
  canExport,
  defaultExportFrom,
  defaultExportTo,
}: {
  initialData: FeesDashboardData
  courses: ReadonlyArray<{ id: string; code: string; name: string; fee: string }>
  batches: ReadonlyArray<{ id: string; name: string; courseId: string }>
  students?: ReadonlyArray<{ id: string; name: string; code: string }>
  canRecord: boolean
  canVoid: boolean
  canExport: boolean
  defaultExportFrom: string
  defaultExportTo: string
}) {
  const [data, setData] = useState<FeesDashboardData>(initialData)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [courseId, setCourseId] = useState('')
  const [batchId, setBatchId] = useState('')
  const [method, setMethod] = useState('')
  const [status, setStatus] = useState('')
  const [category, setCategory] = useState('')
  const [page, setPage] = useState(initialData.page)
  const pageSize = 25

  const buildQueryString = useCallback(
    (overrides?: { page?: number }) => {
      const sp = new URLSearchParams()
      if (search.trim()) sp.set('search', search.trim())
      if (dateFrom) sp.set('dateFrom', dateFrom)
      if (dateTo) sp.set('dateTo', dateTo)
      if (courseId) sp.set('courseId', courseId)
      if (batchId) sp.set('batchId', batchId)
      if (method) sp.set('method', method)
      if (status) sp.set('status', status)
      if (category) sp.set('category', category)
      sp.set('page', String(overrides?.page ?? page))
      sp.set('pageSize', String(pageSize))
      return sp.toString()
    },
    [search, dateFrom, dateTo, courseId, batchId, method, status, category, page]
  )

  const fetchDashboard = useCallback(
    async (targetPage?: number) => {
      setLoading(true)
      setError(null)
      try {
        const nextPage = targetPage ?? page
        const qs = buildQueryString({ page: nextPage })
        const res = await fetch(`/api/fees/dashboard?${qs}`, { cache: 'no-store' })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) {
          setError(json.error || 'Failed to load fee dashboard')
          return
        }
        setData(json.data as FeesDashboardData)
        setPage(nextPage)
      } catch {
        setError('Network error while loading fee dashboard')
      } finally {
        setLoading(false)
      }
    },
    [buildQueryString, page]
  )

  const resetFilters = () => {
    setSearch('')
    setDateFrom('')
    setDateTo('')
    setCourseId('')
    setBatchId('')
    setMethod('')
    setStatus('')
    setCategory('')
    setPage(1)
    void (async () => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(`/api/fees/dashboard?page=1&pageSize=${pageSize}`, { cache: 'no-store' })
        const json = await res.json().catch(() => ({}))
        if (res.ok) setData(json.data as FeesDashboardData)
      } finally {
        setLoading(false)
      }
    })()
  }

  const xlsxUrl = `/api/fees/export/xlsx?${buildQueryString({ page: 1 })}`
  const csvUrl = `/api/export/fees?from=${dateFrom || defaultExportFrom}&to=${dateTo || defaultExportTo}`
  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize))

  return (
    <div className="w-full min-w-0 max-w-full space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Fee Collections</h1>
          <p className="text-sm text-muted-foreground">
            Institute revenue, configured accounts, installments & receipts
          </p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          {canExport && (
            <>
              <Button asChild variant="outline" size="sm" className="min-h-11">
                <a href={xlsxUrl} download>
                  <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Export Excel
                </a>
              </Button>
              <Button asChild variant="outline" size="sm" className="min-h-11">
                <a href={csvUrl} download>
                  <Download className="h-4 w-4 mr-1.5" /> Export CSV
                </a>
              </Button>
            </>
          )}
          {canRecord && (
            <RecordFeeButton
              students={students.length > 0 ? [...students] : undefined}
              courses={[...courses]}
            />
          )}
        </div>
      </div>

      {/* Primary KPI metrics */}
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Today's Collections" value={fmtMoney(data.metrics.todayCleared)} icon={IndianRupee} tone="good" />
        <StatCard title="This Month (Cleared)" value={fmtMoney(data.metrics.monthCleared)} icon={TrendingUp} />
        <StatCard title="Total Cleared" value={fmtMoney(data.metrics.totalCleared)} icon={ReceiptIndianRupee} tone="good" />
        <StatCard title="Total Outstanding" value={fmtMoney(data.metrics.totalOutstanding)} icon={AlertTriangle} />
      </div>

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Overdue Installments</div>
            <div className="text-lg font-bold tabular-nums text-destructive">{fmtMoney(data.metrics.totalOverdue)}</div>
            <div className="text-xs text-muted-foreground tabular-nums">{data.metrics.overdueInstallmentCount} overdue</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Pending Cheques</div>
            <div className="text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">{fmtMoney(data.metrics.pendingChequeAmount)}</div>
            <div className="text-xs text-muted-foreground tabular-nums">{data.metrics.pendingChequeCount} uncleared</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Bounced Cheques</div>
            <div className="text-lg font-bold tabular-nums text-destructive">{fmtMoney(data.metrics.bouncedChequeAmount)}</div>
            <div className="text-xs text-muted-foreground tabular-nums">{data.metrics.bouncedChequeCount} bounced</div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search student, ID, receipt, ref..."
                className="pl-9 min-h-10"
                aria-label="Search fee transactions"
              />
            </div>
            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="min-h-10" aria-label="From date" />
            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="min-h-10" aria-label="To date" />
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)} aria-label="Filter by course" className="min-h-10 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">All Courses</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
            <select value={batchId} onChange={(e) => setBatchId(e.target.value)} aria-label="Filter by batch" className="min-h-10 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">All Batches</option>
              {batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Filter by payment mode" className="min-h-10 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">All Modes</option>
              {FEE_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m.replaceAll('_', ' ')}</option>)}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" className="min-h-10 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">All Statuses</option>
              {FEE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category" className="min-h-10 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">All Categories</option>
              {FEE_CATEGORIES.map((c) => <option key={c} value={c}>{FEE_CATEGORY_LABELS[c]}</option>)}
            </select>
          </div>
          <div className="flex gap-2 justify-end flex-wrap">
            <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={resetFilters}>
              Reset
            </Button>
            <Button type="button" size="sm" className="min-h-10" disabled={loading} onClick={() => void fetchDashboard(1)}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <RefreshCw className="h-4 w-4 mr-1.5" />}
              Apply Filters
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive flex items-center justify-between gap-2">
          <span>{error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void fetchDashboard(page)}>Retry</Button>
        </div>
      )}

      {/* Course-wise & payment-mode summaries */}
      <div className="grid gap-4 lg:grid-cols-2 min-w-0">
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="pb-2"><CardTitle className="text-sm">Course-wise Summary</CardTitle></CardHeader>
          <CardContent className="p-0 overflow-x-auto max-w-full">
            <table className="w-full text-xs">
              <thead className="bg-muted/60 text-left">
                <tr>
                  <th className="p-2.5 font-medium">Course</th>
                  <th className="p-2.5 font-medium text-right">Agreed</th>
                  <th className="p-2.5 font-medium text-right">Cleared</th>
                  <th className="p-2.5 font-medium text-right">Pending Chq</th>
                  <th className="p-2.5 font-medium text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {data.courseSummaries.map((c) => (
                  <tr key={c.courseId} className="border-t border-border">
                    <td className="p-2.5"><span className="font-mono text-muted-foreground mr-1">{c.code}</span>{c.name}</td>
                    <td className="p-2.5 text-right tabular-nums">{fmtMoney(c.totalAgreed)}</td>
                    <td className="p-2.5 text-right tabular-nums text-success font-medium">{fmtMoney(c.cleared)}</td>
                    <td className="p-2.5 text-right tabular-nums">{fmtMoney(c.pendingCheques)}</td>
                    <td className="p-2.5 text-right tabular-nums font-medium">{fmtMoney(c.outstanding)}</td>
                  </tr>
                ))}
                {data.courseSummaries.length === 0 && (
                  <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">No courses yet.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="pb-2"><CardTitle className="text-sm">Payment Mode Summary (Cleared)</CardTitle></CardHeader>
          <CardContent className="p-0 overflow-x-auto max-w-full">
            <table className="w-full text-xs">
              <thead className="bg-muted/60 text-left">
                <tr>
                  <th className="p-2.5 font-medium">Mode</th>
                  <th className="p-2.5 font-medium text-right">Transactions</th>
                  <th className="p-2.5 font-medium text-right">Cleared Amount</th>
                </tr>
              </thead>
              <tbody>
                {data.paymentModeSummaries.map((m) => (
                  <tr key={m.method} className="border-t border-border">
                    <td className="p-2.5 font-medium">{m.method.replaceAll('_', ' ')}</td>
                    <td className="p-2.5 text-right tabular-nums">{m.count}</td>
                    <td className="p-2.5 text-right tabular-nums font-semibold">{fmtMoney(m.cleared)}</td>
                  </tr>
                ))}
                {data.paymentModeSummaries.length === 0 && (
                  <tr><td colSpan={3} className="p-4 text-center text-muted-foreground">No cleared payments yet.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>

      {/* Upcoming & Overdue Installments */}
      {data.upcomingDues.length > 0 && (
        <Card className="min-w-0 overflow-hidden">
          <CardHeader className="pb-2"><CardTitle className="text-sm">Upcoming & Overdue Installment Dues (Next 30 Days)</CardTitle></CardHeader>
          <CardContent className="p-0 overflow-x-auto max-w-full">
            <table className="w-full text-xs">
              <thead className="bg-muted/60 text-left">
                <tr>
                  <th className="p-2.5 font-medium">Student</th>
                  <th className="p-2.5 font-medium">Course</th>
                  <th className="p-2.5 font-medium">Installment</th>
                  <th className="p-2.5 font-medium">Due Date</th>
                  <th className="p-2.5 font-medium text-right">Remaining</th>
                  <th className="p-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.upcomingDues.map((d) => (
                  <tr key={d.installmentId} className="border-t border-border">
                    <td className="p-2.5">
                      <Link href={`/institute/students/${d.studentId}?tab=fees`} className="font-medium underline-offset-2 hover:underline">
                        {d.studentName}
                      </Link>
                      <span className="ml-1.5 font-mono text-muted-foreground">{d.studentCode}</span>
                    </td>
                    <td className="p-2.5">{d.courseCode} · {d.courseName}</td>
                    <td className="p-2.5">{d.label ?? 'Installment'}</td>
                    <td className="p-2.5 tabular-nums">{fmtDate(d.dueDate)}</td>
                    <td className="p-2.5 text-right tabular-nums font-semibold">{fmtMoney(d.remainingAmount)}</td>
                    <td className="p-2.5">
                      <span className={d.isOverdue ? 'text-destructive font-semibold' : 'text-amber-700 dark:text-amber-400 font-medium'}>
                        {d.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Paginated Transactions Table */}
      <Card className="min-w-0 overflow-hidden">
        <CardContent className="p-0 max-w-full">
          <div
            tabIndex={0}
            role="region"
            aria-label="Fee transactions table"
            className="overflow-x-auto max-h-[70vh] overflow-y-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Receipt</th>
                  <th scope="col" className="p-3 font-medium">Student</th>
                  <th scope="col" className="p-3 font-medium">Course / Category</th>
                  <th scope="col" className="p-3 font-medium text-right">Amount</th>
                  <th scope="col" className="p-3 font-medium">Mode</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium text-right">Date</th>
                  <th scope="col" className="p-3 font-medium">Note</th>
                  <th scope="col" className="p-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.transactions.map((p) => (
                  <tr key={p.id} className="border-t border-border hover:bg-muted/40">
                    <td className="p-3 font-mono text-xs font-medium whitespace-nowrap">{p.invoiceNo}</td>
                    <td className="p-3">
                      <Link href={`/institute/students/${p.student.id}?tab=fees`} className="font-medium hover:underline">
                        {p.student.name}
                      </Link>
                      <div className="text-xs font-mono text-muted-foreground">{p.student.code}</div>
                    </td>
                    <td className="p-3 text-xs">
                      <div>{p.course ? `${p.course.code} · ${p.course.name}` : '—'}</div>
                      <div className="text-muted-foreground">{FEE_CATEGORY_LABELS[p.category as FeeCategory] ?? p.category}</div>
                    </td>
                    <td className="p-3 text-right font-semibold tabular-nums whitespace-nowrap">
                      {p.kind === FEE_KIND.REFUND ? '-' : ''}{fmtMoney(p.amount)}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground whitespace-nowrap">{p.method.replaceAll('_', ' ')}</td>
                    <td className="p-3 whitespace-nowrap">{feeStatusText(p.status)}</td>
                    <td className="p-3 text-right whitespace-nowrap text-xs tabular-nums">{fmtDate(p.paidAt)}</td>
                    <td className="p-3 text-xs text-muted-foreground max-w-[180px] truncate">{p.voidReason ?? p.note ?? '—'}</td>
                    <td className="p-3 text-right">
                      <div className="flex justify-end gap-1 flex-wrap">
                        {canExport && (
                          <Button asChild variant="outline" size="sm" className="min-h-9">
                            <a href={`/api/fees/${encodeURIComponent(p.id)}/receipt`} download>
                              <Download className="h-3.5 w-3.5 mr-1" /> PDF
                            </a>
                          </Button>
                        )}
                        {canRecord && p.kind === FEE_KIND.PAYMENT && p.method === 'CHEQUE' && p.status === FEE_STATUS.PENDING && (
                          <ChequeActions paymentId={p.id} />
                        )}
                        {canVoid && p.status !== FEE_STATUS.VOID && p.status !== FEE_STATUS.BOUNCED && (
                          <VoidButton paymentId={p.id} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!data.transactions.length && (
                  <tr>
                    <td colSpan={9} className="p-10 text-center text-muted-foreground">
                      <ReceiptIndianRupee className="h-8 w-8 mx-auto mb-2 opacity-40" />
                      No matching fee records found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Pagination footer */}
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground flex-wrap">
        <span className="tabular-nums">
          Page {data.page} of {totalPages} · {data.total} total records
        </span>
        <div className="flex gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-9"
            disabled={loading || data.page <= 1}
            onClick={() => void fetchDashboard(data.page - 1)}
          >
            <ChevronLeft className="h-4 w-4 mr-1" /> Previous
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-9"
            disabled={loading || data.page >= totalPages}
            onClick={() => void fetchDashboard(data.page + 1)}
          >
            Next <ChevronRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      </div>
    </div>
  )
}
