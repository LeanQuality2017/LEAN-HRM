export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { GeneratePayrollButton, PayrollRowActions } from './actions'
import { PayrollRunsSection, type PayrollRunData } from './payroll-runs-section'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { fmtMoney, HR_ROLES } from '@/lib/constants'
import { Download, Wallet, AlertTriangle } from 'lucide-react'
import { PaginationControls } from '@/components/pagination-controls'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function statusBadge(s: string) {
  const map: Record<string, string> = {
    DRAFT: 'bg-gray-100 text-gray-700', PROCESSED: 'bg-amber-100 text-amber-800', PAID: 'bg-emerald-100 text-emerald-800',
  }
  return <Badge className={`${map[s]} text-[10px] border-0`}>{s}</Badge>
}

export default async function PayrollPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const auth = await requirePageAuth(['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'])
  const { role, employeeId, administeredCompanyIds } = auth
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const isCompanyAdmin = role === 'COMPANY_ADMIN'
  const isPayrollAdmin = isSuperAdmin || isCompanyAdmin
  const currentUser = isSuperAdmin
    ? await db.user.findUnique({ where: { id: auth.userId }, select: { email: true } })
    : null
  const userEmail = currentUser?.email ?? ''
  const sp = await searchParams
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const pageSize = 25
  const skip = (page - 1) * pageSize

  let where: Record<string, unknown> = {}
  if (isSuperAdmin) {
    where = {}
  } else if (isCompanyAdmin) {
    if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
      where = { id: '__none__' }
    } else {
      where = {
        employee: {
          assignments: {
            some: {
              companyId: { in: administeredCompanyIds },
            },
          },
        },
      }
    }
  } else if (employeeId) {
    where = {
      employeeId,
      status: { in: ['PROCESSED', 'PAID'] },
    }
  } else {
    where = { id: '__none__' }
  }

  const [totalCount, totalsAgg, payslips, pendingLatePunchesCount] = await Promise.all([
    db.payroll.count({ where }),
    db.payroll.groupBy({
      by: ['status'],
      where,
      _sum: { netPay: true },
    }),
    db.payroll.findMany({
      where,
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      skip,
      take: pageSize,
      include: { employee: { select: { employeeCode: true, user: { select: { name: true } } } } },
    }),
    isPayrollAdmin
      ? db.latePunchQueue.count({
          where: isSuperAdmin
            ? { status: 'PENDING' }
            : administeredCompanyIds && administeredCompanyIds.length > 0
              ? { companyId: { in: administeredCompanyIds }, status: 'PENDING' }
              : { id: '__none__' },
        })
      : Promise.resolve(0),
  ])

  const totals = {
    draft: Number(totalsAgg.find((t) => t.status === 'DRAFT')?._sum.netPay ?? 0),
    paid: Number(totalsAgg.find((t) => t.status === 'PAID')?._sum.netPay ?? 0),
  }

  const serializedPayslips = payslips.map((p) => ({
    ...p,
    basic: Number(p.basic),
    allowances: Number(p.allowances),
    deductions: Number(p.deductions),
    netPay: Number(p.netPay),
  }))

  const rawRuns = isPayrollAdmin
    ? await db.payrollRun.findMany({
        where: isSuperAdmin
          ? {}
          : administeredCompanyIds && administeredCompanyIds.length > 0
            ? { companyId: { in: administeredCompanyIds } }
            : { id: '__none__' },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        include: { company: { select: { name: true } } },
        take: 5,
      })
    : []

  const runsData: PayrollRunData[] = await Promise.all(
    rawRuns.map(async (r) => {
      let exceptions: PayrollRunData['exceptions'] = []
      if (r.status === 'DRAFT') {
        try {
          const rawExceptions = await getUnresolvedAttendanceExceptions(r.companyId, r.month, r.year, db)
          if (rawExceptions.length > 0) {
            const empIds = Array.from(new Set(rawExceptions.map((e) => e.employeeId)))
            const emps = await db.employee.findMany({
              where: { id: { in: empIds } },
              select: { id: true, employeeCode: true, user: { select: { name: true } } },
            })
            const empMap = new Map(emps.map((e) => [e.id, { code: e.employeeCode, name: e.user.name }]))
            exceptions = rawExceptions.map((e) => ({
              ...e,
              employeeCode: empMap.get(e.employeeId)?.code,
              employeeName: empMap.get(e.employeeId)?.name,
            }))
          }
        } catch {
          exceptions = []
        }
      }
      return {
        id: r.id,
        companyId: r.companyId,
        companyName: r.company.name,
        month: r.month,
        year: r.year,
        status: r.status,
        totalNet: Number(r.totalNet),
        totalGross: Number(r.totalGross),
        totalDeductions: Number(r.totalDeductions),
        exceptions,
      }
    })
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Payroll</h1>
          <p className="text-sm text-muted-foreground">
            {isPayrollAdmin ? `${totalCount} payslips · Paid: ${fmtMoney(totals.paid)} · Draft: ${fmtMoney(totals.draft)}` : 'Your payslips'}
          </p>
        </div>
        <div className="flex gap-2 items-center">
          {isPayrollAdmin && (
            <Button asChild variant="outline" size="sm">
              <a href="/api/export/payroll" download>
                <Download className="h-4 w-4 mr-1" /> Export CSV
              </a>
            </Button>
          )}
          {isPayrollAdmin && <GeneratePayrollButton />}
        </div>
      </div>

      {pendingLatePunchesCount > 0 && (
        <div className="flex items-center justify-between p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-sm">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              <strong>{pendingLatePunchesCount}</strong> late biometric punch{pendingLatePunchesCount > 1 ? 'es' : ''} pending review in attendance queue.
            </span>
          </div>
          <Button asChild size="sm" variant="outline" className="border-amber-300 hover:bg-amber-100 text-amber-900">
            <Link href="/attendance?tab=late-punches">Review Late Punches</Link>
          </Button>
        </div>
      )}

      {isPayrollAdmin && runsData.length > 0 && (
        <PayrollRunsSection
          runs={runsData}
          isSuperAdmin={isSuperAdmin}
          isCompanyAdmin={isCompanyAdmin}
          userEmail={userEmail}
        />
      )}

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur text-left">
                <tr>
                  {isPayrollAdmin && <th className="p-3 font-medium">Employee</th>}
                  <th className="p-3 font-medium">Period</th>
                  <th className="p-3 font-medium text-right">Basic</th>
                  <th className="p-3 font-medium text-right">Allowances</th>
                  <th className="p-3 font-medium text-right">Deductions</th>
                  <th className="p-3 font-medium text-right">Net Pay</th>
                  <th className="p-3 font-medium">Status</th>
                  <th className="p-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {serializedPayslips.map((p) => {
                  const canViewSlip = isPayrollAdmin || (employeeId && employeeId === p.employeeId)
                  return (
                    <tr key={p.id} className="border-t hover:bg-muted/40">
                      {isPayrollAdmin && <td className="p-3"><div className="font-medium">{p.employee.user.name}</div><div className="text-xs text-muted-foreground">{p.employee.employeeCode}</div></td>}
                      <td className="p-3 whitespace-nowrap font-medium">{MONTHS[p.month - 1]} {p.year}</td>
                      <td className="p-3 text-right">{fmtMoney(p.basic)}</td>
                      <td className="p-3 text-right text-emerald-700">+{fmtMoney(p.allowances)}</td>
                      <td className="p-3 text-right text-red-600">−{fmtMoney(p.deductions)}</td>
                      <td className="p-3 text-right font-bold">{fmtMoney(p.netPay)}</td>
                      <td className="p-3">{statusBadge(p.status)}</td>
                      <td className="p-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {canViewSlip && (
                            <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
                              <Link href={`/payroll/${p.id}/slip`}>
                                Payslip
                              </Link>
                            </Button>
                          )}
                          {isPayrollAdmin && <PayrollRowActions id={p.id} status={p.status} basic={p.basic} allowances={p.allowances} deductions={p.deductions} canFinalize={isSuperAdmin} userEmail={userEmail} />}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {!payslips.length && (
                  <tr><td colSpan={8} className="p-10 text-center text-muted-foreground"><Wallet className="h-8 w-8 mx-auto mb-2 opacity-40" />No payslips yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <PaginationControls page={page} pageSize={pageSize} total={totalCount} baseUrl="/payroll" />
        </CardContent>
      </Card>
    </div>
  )
}
