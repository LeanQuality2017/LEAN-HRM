import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { getAuth } from '@/lib/api-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { StatCard } from '@/components/stat-card'
import { ChequeActions, RecordFeeButton, VoidButton } from './actions'
import { ADMIN_ROLES, FEE_KIND, FEE_STATUS, fmtDate, fmtMoney, HR_ROLES } from '@/lib/constants'
import { ReceiptIndianRupee, IndianRupee, TrendingUp, Download } from 'lucide-react'
import { getOptionalInstituteScope, buildInstituteCompanyFilter } from '@/lib/institute/scope'
import {
  buildConfirmedFeeAggregateWhere,
  computeNetFromKindSums,
  formatShownOfTotal,
  getZonedMonthBounds,
} from '@/lib/institute/summary'
import { serializeMoney } from '@/lib/shared/money'

const FEE_DISPLAY_LIMIT = 300

function feeStatusText(status: string) {
  const map: Record<string, string> = {
    [FEE_STATUS.CONFIRMED]: 'text-success font-medium',
    [FEE_STATUS.PENDING]: 'text-amber-700 font-medium',
    [FEE_STATUS.BOUNCED]: 'text-destructive font-medium',
    [FEE_STATUS.VOID]: 'text-destructive font-medium',
  }
  return <span className={`text-xs ${map[status] ?? 'text-muted-foreground'}`}>{status}</span>
}

export default async function FeesPage() {
  const auth = await getAuth()
  if (!auth) redirect('/login')
  const role = auth.role
  const canExport = HR_ROLES.includes(role)
  const canRecord = ADMIN_ROLES.includes(role)
  const canVoid = ADMIN_ROLES.includes(role)
  const scopeIds = await getOptionalInstituteScope(auth)
  const scopeFilter = buildInstituteCompanyFilter(scopeIds)

  const now = new Date()
  const monthBounds = getZonedMonthBounds(now, 'Asia/Kolkata')
  const exportFrom = new Date(now.getTime() - 365 * 86400000).toISOString().slice(0, 10)
  const exportTo = now.toISOString().slice(0, 10)
  const exportUrl = `/api/export/fees?from=${exportFrom}&to=${exportTo}`

  const [payments, totalCount, confirmedByKind, monthConfirmedByKind, students, courses] =
    await Promise.all([
      db.feePayment.findMany({
        where: scopeFilter,
        orderBy: { paidAt: 'desc' },
        take: FEE_DISPLAY_LIMIT,
        include: {
          student: { select: { name: true, code: true } },
          course: { select: { name: true, code: true } },
          receivedBy: { select: { name: true } },
        },
      }),
      db.feePayment.count({ where: scopeFilter }),
      db.feePayment.groupBy({
        by: ['kind'],
        where: buildConfirmedFeeAggregateWhere(scopeFilter),
        _sum: { amount: true },
      }),
      db.feePayment.groupBy({
        by: ['kind'],
        where: buildConfirmedFeeAggregateWhere(scopeFilter, monthBounds),
        _sum: { amount: true },
      }),
      canRecord
        ? db.student.findMany({
            where: { ...scopeFilter, archivedAt: null },
            orderBy: { name: 'asc' },
            select: { id: true, name: true, code: true },
          })
        : Promise.resolve([]),
      canRecord
        ? db.course.findMany({
            where: scopeFilter,
            orderBy: { name: 'asc' },
            select: { id: true, name: true, code: true, fee: true },
          })
        : Promise.resolve([]),
    ])

  const totalCollected = serializeMoney(computeNetFromKindSums(confirmedByKind))
  const thisMonth = serializeMoney(computeNetFromKindSums(monthConfirmedByKind))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Fee Collections</h1>
          <p className="text-sm text-muted-foreground">Institute revenue tracking</p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          {canExport && (
            <div className="flex flex-col items-start sm:items-end gap-0.5">
              <Button asChild variant="outline" size="sm" className="min-h-11">
                <a href={exportUrl} download>
                  <Download className="h-4 w-4 mr-1" /> Export CSV
                </a>
              </Button>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                Export range: {exportFrom} to {exportTo}
              </span>
            </div>
          )}
          {canRecord && (
            <RecordFeeButton
              students={students}
              courses={courses.map((c) => ({ ...c, fee: serializeMoney(c.fee) }))}
            />
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard title="Total Collected" value={fmtMoney(totalCollected)} icon={IndianRupee} tone="good" />
        <StatCard title="This Month" value={fmtMoney(thisMonth)} icon={TrendingUp} />
        <StatCard title="Transactions" value={totalCount} icon={ReceiptIndianRupee} />
      </div>

      <Card>
        <CardContent className="p-0">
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
                  <th scope="col" className="p-3 font-medium">Course</th>
                  <th scope="col" className="p-3 font-medium">Kind</th>
                  <th scope="col" className="p-3 font-medium text-right">Amount</th>
                  <th scope="col" className="p-3 font-medium">Method</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium text-right">Date</th>
                  <th scope="col" className="p-3 font-medium">Note</th>
                  <th scope="col" className="p-3 font-medium">Received By</th>
                  <th scope="col" className="p-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-t border-border hover:bg-muted/40">
                    <td className="p-3 font-mono text-xs font-medium">{p.invoiceNo}</td>
                    <td className="p-3">
                      <div className="font-medium">{p.student.name}</div>
                      <div className="text-xs font-mono text-muted-foreground">{p.student.code}</div>
                    </td>
                    <td className="p-3 text-xs">{p.course ? <><span className="font-mono text-muted-foreground">{p.course.code}</span> · {p.course.name}</> : '—'}</td>
                    <td className="p-3"><span className={p.kind === FEE_KIND.REFUND ? 'text-xs font-medium text-amber-700' : 'text-xs font-medium text-foreground'}>{p.kind}</span></td>
                    <td className="p-3 text-right font-semibold tabular-nums">{fmtMoney(serializeMoney(p.amount))}</td>
                    <td className="p-3"><span className="text-xs text-muted-foreground">{p.method}</span></td>
                    <td className="p-3">{feeStatusText(p.status)}</td>
                    <td className="p-3 text-right whitespace-nowrap text-xs tabular-nums">{fmtDate(p.paidAt)}</td>
                    <td className="p-3 text-xs text-muted-foreground">{p.note ?? '—'}</td>
                    <td className="p-3 text-xs text-muted-foreground">{p.receivedBy?.name ?? '—'}</td>
                    <td className="p-3 text-right">
                      <div className="flex justify-end gap-1 flex-wrap">
                        {canRecord && p.kind === FEE_KIND.PAYMENT && p.method === 'CHEQUE' && p.status === FEE_STATUS.PENDING && (
                          <ChequeActions paymentId={p.id} />
                        )}
                        {canVoid && ((p.kind === FEE_KIND.REFUND && p.status !== FEE_STATUS.VOID && p.status !== FEE_STATUS.BOUNCED) || (p.kind === FEE_KIND.PAYMENT && p.status === FEE_STATUS.PENDING)) && (
                          <VoidButton paymentId={p.id} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!payments.length && (
                  <tr><td colSpan={11} className="p-10 text-center text-muted-foreground"><ReceiptIndianRupee className="h-8 w-8 mx-auto mb-2 opacity-40" />No fee payments recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatShownOfTotal(payments.length, totalCount, 'records')}
      </p>
    </div>
  )
}
