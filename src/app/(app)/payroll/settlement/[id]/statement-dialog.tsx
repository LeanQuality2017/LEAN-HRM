'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { fmtDate, fmtMoney } from '@/lib/constants'
import {
  fullAndFinalCategoryLabel,
  fullAndFinalLineTypeLabel,
} from '@/lib/settlement/labels'
import { Download, FileText, Loader2 } from 'lucide-react'

interface StatementLineItem {
  type: string
  category: string
  label: string
  amount: string
  reason: string
  createdAt: string
}

interface StatementData {
  caseId: string
  status: string
  exitDate: string
  company: { name: string; code: string }
  employee: {
    id: string
    employeeCode: string
    name: string | null
    email: string | null
    designation: string
    joinedAt: string
  }
  salary: {
    month: number | null
    year: number | null
    computedAt: string | null
    includedInTotals: boolean
    gross: string | null
    deductions: string | null
    statutory: string | null
    tds: string | null
    net: string | null
    daysPaid: string | null
    lopDays: string | null
  }
  lineItems: StatementLineItem[]
  totals: {
    totalAdditions: string
    totalDeductions: string
    netPayable: string
    recoverableBalance: string
  }
  overlap: {
    payrollRunId: string | null
    reviewRequired: boolean
    reviewedAt: string | null
    note: string | null
  }
  approvals: {
    preparedAt: string | null
    approvedAt: string | null
    paidAt: string | null
    paymentNote: string | null
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function displayDateKey(value: string): string {
  return fmtDate(`${value}T00:00:00.000Z`, 'UTC')
}

export function StatementDialog({
  caseId,
  employeeCode,
}: {
  caseId: string
  employeeCode: string
}) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<StatementData | null>(null)

  async function loadStatement() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/payroll/settlement/${caseId}/statement`)
      const json = (await res.json()) as { error?: string; data?: StatementData }
      if (!res.ok || !json.data) {
        setError(json.error || 'The statement could not be loaded.')
        return
      }
      setData(json.data)
    } catch {
      setError('Network error while loading the statement. Try again.')
    } finally {
      setLoading(false)
    }
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next && !data && !loading) {
      void loadStatement()
    }
    if (!next) setError(null)
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" className="min-h-11">
            <FileText className="h-4 w-4" aria-hidden="true" />
            View statement
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Full and final statement</DialogTitle>
            <DialogDescription>
              This statement is available after payment is recorded. Download it for manual
              delivery; UniHR does not email it.
            </DialogDescription>
          </DialogHeader>

          {loading && (
            <div aria-busy="true" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Loading statement
            </div>
          )}

          {error && (
            <p role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
              {error}
            </p>
          )}

          {data && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-b pb-3">
                <div>
                  <p className="text-xs text-muted-foreground">Employee</p>
                  <p className="font-semibold">{data.employee.name ?? data.employee.employeeCode}</p>
                  <p className="text-xs text-muted-foreground font-mono">
                    {data.employee.employeeCode}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Company</p>
                  <p className="font-medium">{data.company.name}</p>
                  <p className="text-xs text-muted-foreground font-mono">{data.company.code}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Last working date</p>
                  <p className="font-medium tabular-nums">{displayDateKey(data.exitDate)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Paid on</p>
                  <p className="font-medium tabular-nums">
                    {data.approvals.paidAt ? fmtDate(data.approvals.paidAt) : '-'}
                  </p>
                </div>
              </div>

              <div className="border border-border rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <caption className="sr-only">Final-period salary and settlement totals</caption>
                  <thead className="bg-muted text-left">
                    <tr>
                      <th scope="col" className="p-2 font-medium">Final-period salary</th>
                      <th scope="col" className="p-2 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    <tr>
                      <td className="p-2">
                        Period
                        {data.salary.month && data.salary.year
                          ? ` · ${MONTHS[data.salary.month - 1]} ${data.salary.year}`
                          : ''}
                      </td>
                      <td className="p-2 text-right tabular-nums">
                        {data.salary.includedInTotals ? 'Included' : 'Excluded'}
                      </td>
                    </tr>
                    <tr>
                      <td className="p-2">Gross</td>
                      <td className="p-2 text-right tabular-nums">{fmtMoney(data.salary.gross)}</td>
                    </tr>
                    <tr>
                      <td className="p-2">Deductions</td>
                      <td className="p-2 text-right tabular-nums">{fmtMoney(data.salary.deductions)}</td>
                    </tr>
                    <tr>
                      <td className="p-2">Statutory</td>
                      <td className="p-2 text-right tabular-nums">{fmtMoney(data.salary.statutory)}</td>
                    </tr>
                    <tr>
                      <td className="p-2">TDS</td>
                      <td className="p-2 text-right tabular-nums">{fmtMoney(data.salary.tds)}</td>
                    </tr>
                    <tr className="font-medium">
                      <td className="p-2">Net salary</td>
                      <td className="p-2 text-right tabular-nums">{fmtMoney(data.salary.net)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="border border-border rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <caption className="sr-only">Settlement totals</caption>
                  <thead className="bg-muted text-left">
                    <tr>
                      <th scope="col" className="p-2 font-medium">Settlement totals</th>
                      <th scope="col" className="p-2 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    <tr>
                      <td className="p-2">Total additions</td>
                      <td className="p-2 text-right tabular-nums">
                        {fmtMoney(data.totals.totalAdditions)}
                      </td>
                    </tr>
                    <tr>
                      <td className="p-2">Total deductions</td>
                      <td className="p-2 text-right tabular-nums">
                        {fmtMoney(data.totals.totalDeductions)}
                      </td>
                    </tr>
                    <tr className="font-bold">
                      <td className="p-2">Net payable</td>
                      <td className="p-2 text-right tabular-nums">
                        {fmtMoney(data.totals.netPayable)}
                      </td>
                    </tr>
                    <tr>
                      <td className="p-2">Recoverable balance</td>
                      <td className="p-2 text-right tabular-nums">
                        {fmtMoney(data.totals.recoverableBalance)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {data.lineItems.length > 0 && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">
                    Manual components
                  </p>
                  <div className="overflow-x-auto border border-border rounded-lg">
                    <table className="w-full text-sm">
                      <caption className="sr-only">Manual settlement components</caption>
                      <thead className="bg-muted text-left">
                        <tr>
                          <th scope="col" className="p-2 font-medium">Component</th>
                          <th scope="col" className="p-2 font-medium">Direction</th>
                          <th scope="col" className="p-2 font-medium text-right">Amount</th>
                          <th scope="col" className="p-2 font-medium">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {data.lineItems.map((item, index) => (
                          <tr key={`${item.category}-${item.label}-${index}`}>
                            <td className="p-2">
                              <div className="font-medium">{item.label}</div>
                              <div className="text-xs text-muted-foreground">
                                {fullAndFinalCategoryLabel(item.category)}
                              </div>
                            </td>
                            <td className="p-2 text-xs">{fullAndFinalLineTypeLabel(item.type)}</td>
                            <td className="p-2 text-right tabular-nums">{fmtMoney(item.amount)}</td>
                            <td className="p-2 text-xs max-w-[220px]">{item.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {data.overlap.note && (
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <p className="text-xs font-medium text-muted-foreground">Overlap review note</p>
                  <p className="text-sm">{data.overlap.note}</p>
                </div>
              )}

              {data.approvals.paymentNote && (
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <p className="text-xs font-medium text-muted-foreground">Payment note</p>
                  <p className="text-sm">{data.approvals.paymentNote}</p>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="min-h-11">
              <a href={`/api/payroll/settlement/${caseId}/statement?download=1`}>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download {employeeCode} statement
              </a>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
