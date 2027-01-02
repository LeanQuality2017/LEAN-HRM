export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import { requirePageAuth } from '@/lib/page-auth'
import { fmtDate, fmtMoney, PAYROLL_STATUS, STAFF_ROLES } from '@/lib/constants'
import { loadPayslipRecord, mapPayslipData } from '@/lib/payroll/payslip-doc'
import { PayslipPrintActions } from './print-actions'

export default async function SalaryZonePayslipPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ autoprint?: string }>
}) {
  const auth = await requirePageAuth([...STAFF_ROLES])
  const { id } = await params
  const sp = await searchParams
  const autoPrint = sp.autoprint === '1'

  const record = await loadPayslipRecord(id)
  if (!record) {
    notFound()
  }

  // Strict personal ownership check: NEVER use admin scope here
  if (record.employee?.userId !== auth.userId) {
    notFound()
  }

  if (record.status !== PAYROLL_STATUS.PAID) {
    notFound()
  }

  const data = mapPayslipData(record)
  const earnings = data.items.filter((i) => i.type === 'EARNING')
  const deductions = data.items.filter((i) => i.type === 'DEDUCTION')

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <style>{`
        @page {
          size: A4 portrait;
          margin: 14mm;
        }
        @media print {
          header, aside, nav, .no-print, [data-sidebar="sidebar"], [data-slot="sidebar"] {
            display: none !important;
          }
          html, body, main, .cube-canvas {
            background: #ffffff !important;
            color: #000000 !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .sz-print-sheet {
            border: 1px solid #d4d4d8 !important;
            box-shadow: none !important;
            background: #ffffff !important;
            color: #000000 !important;
          }
        }
      `}</style>

      <PayslipPrintActions
        pdfUrl={`/api/salary-zone/payslips/${encodeURIComponent(id)}/pdf`}
        autoPrint={autoPrint}
      />

      <article className="sz-print-sheet rounded-lg border border-border bg-card p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
          <div>
            <h1 className="text-xl font-semibold text-foreground">{data.company.name}</h1>
            {data.company.code && (
              <p className="text-xs text-muted-foreground">Company Code: {data.company.code}</p>
            )}
            {data.company.address && (
              <p className="mt-0.5 text-xs text-muted-foreground">{data.company.address}</p>
            )}
          </div>
          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Payslip
            </p>
            <p className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground">
              {data.period.periodLabel}
            </p>
            <p className="mt-0.5 text-xs font-medium text-success">Paid</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 rounded-md border border-border/70 bg-muted/30 p-4 text-sm sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground">Employee Name</p>
            <p className="font-medium text-foreground">{data.employee.name}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Employee Code</p>
            <p className="font-mono font-medium tabular-nums text-foreground">{data.employee.code}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Designation</p>
            <p className="font-medium text-foreground">{data.employee.designation}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Days Paid</p>
            <p className="font-mono font-medium tabular-nums text-foreground">{data.attendance.daysPaid}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Loss of Pay (LOP)</p>
            <p className="font-mono font-medium tabular-nums text-foreground">{data.attendance.lopDays}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Payment Date</p>
            <p className="font-mono font-medium tabular-nums text-foreground">
              {data.paidAt ? fmtDate(data.paidAt) : '—'}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th scope="col" className="pb-2 font-medium">Description</th>
                <th scope="col" className="pb-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              <tr className="bg-muted/20">
                <td colSpan={2} className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Earnings
                </td>
              </tr>
              {earnings.map((item, idx) => (
                <tr key={`earn-${idx}`} className="break-inside-avoid">
                  <td className="px-2 py-2.5 text-foreground break-words">
                    <span>{item.name}</span>
                    {item.category === 'ADJUSTMENT' && (
                      <span className="ml-2 inline-block text-xs text-muted-foreground">
                        (Adjustment · Addition)
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums text-foreground">
                    {fmtMoney(item.amount)}
                  </td>
                </tr>
              ))}
              <tr className="bg-muted/10 font-medium break-inside-avoid">
                <td className="px-2 py-2.5">Gross Earnings</td>
                <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums">
                  {fmtMoney(data.gross)}
                </td>
              </tr>
              <tr className="bg-muted/20 break-inside-avoid">
                <td colSpan={2} className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Deductions
                </td>
              </tr>
              {deductions.length === 0 ? (
                <tr className="break-inside-avoid">
                  <td colSpan={2} className="px-2 py-2.5 text-muted-foreground">No deductions</td>
                </tr>
              ) : (
                deductions.map((item, idx) => (
                  <tr key={`ded-${idx}`} className="break-inside-avoid">
                    <td className="px-2 py-2.5 text-foreground break-words">
                      <span>{item.name}</span>
                      {item.category === 'ADJUSTMENT' && (
                        <span className="ml-2 inline-block text-xs text-muted-foreground">
                          (Adjustment · Deduction)
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums text-foreground">
                      {fmtMoney(item.amount)}
                    </td>
                  </tr>
                ))
              )}
              <tr className="bg-muted/10 font-medium">
                <td className="px-2 py-2.5">Total Deductions</td>
                <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums">
                  {fmtMoney(data.totalDeductions)}
                </td>
              </tr>
              <tr className="border-t-2 border-border font-semibold text-base">
                <td className="px-2 py-3">Net Pay</td>
                <td className="whitespace-nowrap px-2 py-3 text-right font-mono tabular-nums">
                  {fmtMoney(data.netPay)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="border-t border-border pt-3 text-xs text-muted-foreground">
          {data.systemGeneratedNote}
        </p>
      </article>
    </div>
  )
}
