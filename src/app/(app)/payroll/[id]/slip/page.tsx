export const dynamic = 'force-dynamic'

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { requirePageAuth } from '@/lib/page-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { fmtDate, fmtMoney, PAYROLL_STATUS } from '@/lib/constants'
import { ArrowLeft, Download } from 'lucide-react'
import { PrintButton } from './print-button'
import { loadPayslipRecord } from '@/lib/payroll/payslip-doc'

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

function statusText(s: string) {
  const map: Record<string, string> = {
    DRAFT: 'text-muted-foreground',
    LOCKED: 'text-foreground font-medium',
    PROCESSED: 'text-amber-700 font-medium',
    PAID: 'text-emerald-700 font-medium',
  }
  return <span className={`text-xs font-medium ${map[s] ?? 'text-muted-foreground'}`}>{s}</span>
}

export default async function PayslipPage({ params }: { params: Promise<{ id: string }> }) {
  if (!isPayrollEnabled()) {
    redirect('/dashboard')
  }
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'])
  const { role, userId, administeredCompanyIds } = auth

  const { id } = await params

  // Reuse existing payslip data path without query duplication
  const payslip = await loadPayslipRecord(id)

  if (!payslip) {
    notFound()
  }

  const isOwner = payslip.employee.userId === userId
  let isAuthorized = false

  if (role === 'SUPER_ADMIN') {
    isAuthorized = true
  } else if (role === 'COMPANY_ADMIN') {
    const empCompanyIds = payslip.employee.assignments.map((a) => a.companyId)
    if (administeredCompanyIds && empCompanyIds.some((cid: string) => administeredCompanyIds.includes(cid))) {
      isAuthorized = true
    }
  } else if (isOwner) {
    isAuthorized = true
  }

  if (!isAuthorized) {
    notFound()
  }

  // For non-Admin users (including HR/Manager viewing their own payslip), only PAID payslips are visible (404 otherwise)
  if (role !== 'SUPER_ADMIN' && role !== 'COMPANY_ADMIN') {
    if (payslip.status !== PAYROLL_STATUS.PAID) {
      notFound()
    }
  }

  const basic = payslip.basic != null ? Number(payslip.basic) : null
  const allowances = payslip.allowances != null ? Number(payslip.allowances) : null
  const grossEarnings = 'gross' in payslip ? Number(payslip.gross) : (basic ?? 0) + (allowances ?? 0)
  const deductions = Number(payslip.deductions)
  const netPay = Number(payslip.netPay)
  const daysPaid = 'daysPaid' in payslip ? Number(payslip.daysPaid ?? 30) : 30
  const lopDays = 'lopDays' in payslip ? Number(payslip.lopDays ?? 0) : 0

  const primaryAssignment =
    payslip.employee.assignments.find((a) => a.isPrimary) || payslip.employee.assignments[0]
  const company = primaryAssignment?.company

  return (
    <div className="space-y-4 max-w-3xl mx-auto">
      <style>{`
        @media print {
          header, aside, .no-print, nav, button, a {
            display: none !important;
          }
          body, main {
            background: white !important;
            color: black !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .print-card {
            box-shadow: none !important;
            border: 1px solid #ddd !important;
          }
        }
      `}</style>

      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5 min-h-11">
          <Link href="/payroll">
            <ArrowLeft className="h-4 w-4" />
            Back to Payroll
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm" className="gap-1.5 min-h-11">
            <a href={`/api/payroll/${id}/pdf`} target="_blank" rel="noopener noreferrer">
              <Download className="h-4 w-4" />
              Download PDF
            </a>
          </Button>
          <PrintButton />
        </div>
      </div>

      <Card className="print-card border bg-card">
        <CardContent className="p-6 sm:p-8 space-y-6">
          {/* Header */}
          <div className="flex flex-wrap justify-between items-start gap-4 border-b pb-4">
            <div>
              <h2 className="text-xl font-bold text-foreground">{company?.name || 'UniHR'}</h2>
              {company?.code && (
                <p className="text-xs text-muted-foreground uppercase tracking-wider">
                  Current Primary Assignment: <span className="font-mono">{company.code}</span>
                </p>
              )}
              {company?.address && <p className="text-xs text-muted-foreground mt-0.5">{company.address}</p>}
              <div className="text-xs text-muted-foreground flex flex-wrap gap-3 mt-1">
                {company?.phone && <span>Tel: {company.phone}</span>}
                {company?.email && <span>Email: {company.email}</span>}
              </div>
            </div>
            <div className="text-right">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Payslip
              </span>
              <p className="text-base font-bold text-foreground mt-1 tabular-nums">
                {MONTH_NAMES[payslip.month - 1]} {payslip.year}
              </p>
              <div className="mt-1">{statusText(payslip.status)}</div>
            </div>
          </div>

          {/* Employee & Period Details */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm bg-muted/30 p-4 rounded-lg">
            <div>
              <p className="text-xs text-muted-foreground">Employee Name</p>
              <p className="font-semibold text-foreground">{payslip.employee.user.name}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Employee Code</p>
              <p className="font-semibold text-foreground font-mono">{payslip.employee.employeeCode}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Designation</p>
              <p className="font-medium text-foreground">{primaryAssignment?.designation || 'Staff'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Company</p>
              <p className="font-medium text-foreground">{company?.name || '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Days Paid</p>
              <p className="font-medium text-foreground tabular-nums">{daysPaid} Days</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Loss of Pay (LOP)</p>
              <p className="font-medium text-foreground tabular-nums">{lopDays} Days</p>
            </div>
          </div>

          {/* Financial Breakdown Table */}
          <div className="border rounded-md overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left font-medium">
                <tr>
                  <th scope="col" className="p-3">Description</th>
                  <th scope="col" className="p-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                <tr>
                  <td className="p-3 font-medium">Basic Salary</td>
                  <td className="p-3 text-right font-medium tabular-nums">{fmtMoney(basic)}</td>
                </tr>
                <tr>
                  <td className="p-3">Allowances</td>
                  <td className="p-3 text-right tabular-nums">{allowances != null ? fmtMoney(allowances) : '-'}</td>
                </tr>
                <tr className="bg-muted/10 font-medium">
                  <td className="p-3">Gross Earnings</td>
                  <td className="p-3 text-right tabular-nums">{fmtMoney(grossEarnings)}</td>
                </tr>
                <tr>
                  <td className="p-3 text-destructive">Deductions</td>
                  <td className="p-3 text-right text-destructive tabular-nums">{fmtMoney(deductions)}</td>
                </tr>
                <tr className="bg-muted/40 font-bold text-base border-t-2">
                  <td className="p-3">Net Pay</td>
                  <td className="p-3 text-right text-foreground tabular-nums">{fmtMoney(netPay)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Status & Footer */}
          <div className="pt-2 text-xs text-muted-foreground flex flex-col sm:flex-row justify-between gap-2 border-t">
            <div>
              {payslip.status === 'PAID' && (
                <p className="font-medium text-emerald-700 tabular-nums">
                  Paid on: {fmtDate(payslip.paidAt || payslip.createdAt)}
                </p>
              )}
              <p>Generated by: {'generatedBy' in payslip ? payslip.generatedBy?.name || 'System' : 'System'}</p>
            </div>
            <div className="sm:text-right">
              <p>Record ID: <span className="font-mono">{payslip.id}</span></p>
              <p>This is a computer-generated payslip and requires no physical signature.</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
