export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { GeneratePayrollButton, PayrollRowActions } from './actions'
import { PayrollRunsSection, type PayrollRunData } from './payroll-runs-section'
import { PayrollAdjustmentsSection, type AdjustmentRow } from './adjustments-section'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { normalizeLineBreakdownStrings, type PayslipTableRow } from '@/lib/payroll/employee-payslips'
import { serializeMoney } from '@/lib/payroll'
import { fmtMoney, PAYROLL_STATUS } from '@/lib/constants'
import { Download, Wallet, AlertTriangle } from 'lucide-react'
import { PaginationControls } from '@/components/pagination-controls'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function statusText(s: string) {
  const map: Record<string, string> = {
    DRAFT: 'text-muted-foreground',
    LOCKED: 'text-foreground font-medium',
    PROCESSED: 'text-amber-700 font-medium',
    PAID: 'text-emerald-700 font-medium',
  }
  return <span className={`text-xs font-medium ${map[s] || 'text-muted-foreground'}`}>{s}</span>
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

  const whereLine: Prisma.PayrollLineWhereInput = {}
  const whereLegacy: Prisma.PayrollWhereInput = {}

  if (isSuperAdmin) {
    // Super Admin sees all companies
  } else if (isCompanyAdmin) {
    if (!administeredCompanyIds || administeredCompanyIds.length === 0) {
      whereLine.id = '__none__'
      whereLegacy.id = '__none__'
    } else {
      whereLine.run = { companyId: { in: administeredCompanyIds } }
      whereLegacy.employee = {
        assignments: {
          some: { companyId: { in: administeredCompanyIds } },
        },
      }
    }
  } else if (employeeId) {
    // Non-admin roles (HR, MANAGER, EMPLOYEE) see ONLY their own PAID payslips
    whereLine.employeeId = employeeId
    whereLine.run = { status: PAYROLL_STATUS.PAID }
    whereLegacy.employeeId = employeeId
    whereLegacy.status = PAYROLL_STATUS.PAID
  } else {
    whereLine.id = '__none__'
    whereLegacy.id = '__none__'
  }

  const [totalLinesCount, lineRows, pendingLatePunchesCount] = await Promise.all([
    db.payrollLine.count({ where: whereLine }),
    db.payrollLine.findMany({
      where: whereLine,
      orderBy: [{ run: { year: 'desc' } }, { run: { month: 'desc' } }, { createdAt: 'desc' }],
      skip,
      take: pageSize,
      include: {
        run: { select: { month: true, year: true, status: true } },
        employee: { select: { employeeCode: true, user: { select: { name: true } } } },
      },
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

  let totalCount = totalLinesCount
  let serializedPayslips: PayslipTableRow[] = lineRows.map((l) => {
    const money = normalizeLineBreakdownStrings(l)
    return {
      id: l.id,
      employeeId: l.employeeId,
      month: l.run.month,
      year: l.run.year,
      basic: money.basic,
      allowances: money.allowances,
      deductions: money.deductions,
      netPay: money.netPay,
      status: l.run.status,
      isLegacy: false,
      employee: l.employee,
    }
  })

  if (totalLinesCount === 0) {
    const [legacyCount, legacyRows] = await Promise.all([
      db.payroll.count({ where: whereLegacy }),
      db.payroll.findMany({
        where: whereLegacy,
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        skip,
        take: pageSize,
        include: { employee: { select: { employeeCode: true, user: { select: { name: true } } } } },
      }),
    ])
    totalCount = legacyCount
    serializedPayslips = legacyRows.map((p) => ({
      id: p.id,
      employeeId: p.employeeId,
      month: p.month,
      year: p.year,
      basic: serializeMoney(p.basic),
      allowances: serializeMoney(p.allowances),
      deductions: serializeMoney(p.deductions),
      netPay: serializeMoney(p.netPay),
      status: p.status,
      isLegacy: true,
      employee: p.employee,
    }))
  }

  let draftTotal = new Prisma.Decimal('0.00')
  let paidTotal = new Prisma.Decimal('0.00')
  if (isPayrollAdmin) {
    if (totalLinesCount > 0) {
      const [draftRunsAgg, paidRunsAgg] = await Promise.all([
        db.payrollRun.aggregate({
          where: {
            ...(isSuperAdmin
              ? {}
              : administeredCompanyIds && administeredCompanyIds.length > 0
                ? { companyId: { in: administeredCompanyIds } }
                : { id: '__none__' }),
            status: PAYROLL_STATUS.DRAFT,
          },
          _sum: { totalNet: true },
        }),
        db.payrollRun.aggregate({
          where: {
            ...(isSuperAdmin
              ? {}
              : administeredCompanyIds && administeredCompanyIds.length > 0
                ? { companyId: { in: administeredCompanyIds } }
                : { id: '__none__' }),
            status: PAYROLL_STATUS.PAID,
          },
          _sum: { totalNet: true },
        }),
      ])
      draftTotal = new Prisma.Decimal((draftRunsAgg._sum.totalNet ?? 0).toString())
      paidTotal = new Prisma.Decimal((paidRunsAgg._sum.totalNet ?? 0).toString())
    } else {
      const totalsAgg = await db.payroll.groupBy({
        by: ['status'],
        where: whereLegacy,
        _sum: { netPay: true },
      })
      draftTotal = new Prisma.Decimal((totalsAgg.find((t) => t.status === PAYROLL_STATUS.DRAFT)?._sum.netPay ?? 0).toString())
      paidTotal = new Prisma.Decimal((totalsAgg.find((t) => t.status === PAYROLL_STATUS.PAID)?._sum.netPay ?? 0).toString())
    }
  }
  const totals = {
    draft: serializeMoney(draftTotal),
    paid: serializeMoney(paidTotal),
  }

  const rawRuns = isPayrollAdmin
    ? await db.payrollRun.findMany({
        where: isSuperAdmin
          ? {}
          : administeredCompanyIds && administeredCompanyIds.length > 0
            ? { companyId: { in: administeredCompanyIds } }
            : { id: '__none__' },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        include: {
          company: { select: { name: true } },
          paidBy: { select: { name: true } },
        },
        take: 25,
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
        paymentMode: r.paymentMode,
        paymentReference: r.paymentReference,
        paidByName: r.paidBy?.name ?? null,
        exceptions,
      }
    })
  )

  const [adjCompanies, adjEmployees, rawAdjustments] = isPayrollAdmin
    ? await Promise.all([
        db.company.findMany({
          where: isSuperAdmin
            ? { isActive: true }
            : administeredCompanyIds && administeredCompanyIds.length > 0
              ? { id: { in: administeredCompanyIds }, isActive: true }
              : { id: '__none__' },
          select: { id: true, code: true, name: true },
          orderBy: { createdAt: 'asc' },
        }),
        db.employee.findMany({
          where: isSuperAdmin
            ? { status: 'ACTIVE' }
            : administeredCompanyIds && administeredCompanyIds.length > 0
              ? { status: 'ACTIVE', assignments: { some: { companyId: { in: administeredCompanyIds } } } }
              : { id: '__none__' },
          select: {
            id: true,
            employeeCode: true,
            user: { select: { name: true } },
            assignments: { select: { companyId: true } },
          },
          orderBy: { employeeCode: 'asc' },
        }),
        db.payrollAdjustment.findMany({
          where: isSuperAdmin
            ? {}
            : administeredCompanyIds && administeredCompanyIds.length > 0
              ? { companyId: { in: administeredCompanyIds } }
              : { id: '__none__' },
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: {
            company: { select: { code: true, name: true } },
            employee: { select: { employeeCode: true, user: { select: { name: true } } } },
            appliedRun: { select: { id: true, month: true, year: true, status: true } },
          },
        }),
      ])
    : [[], [], []]

  const adjustmentRows: AdjustmentRow[] = rawAdjustments.map((a) => ({
    id: a.id,
    companyId: a.companyId,
    companyCode: a.company.code,
    companyName: a.company.name,
    employeeId: a.employeeId,
    employeeCode: a.employee.employeeCode,
    employeeName: a.employee.user.name,
    type: a.type,
    amount: serializeMoney(a.amount),
    reason: a.reason,
    status: a.status,
    targetMonth: a.targetMonth,
    targetYear: a.targetYear,
    appliedRun: a.appliedRun,
  }))

  const adjustmentEmployeeOptions = adjEmployees.map((e) => ({
    id: e.id,
    employeeCode: e.employeeCode,
    name: e.user.name,
    companyIds: e.assignments
      .map((a) => a.companyId)
      .filter((cid) => isSuperAdmin || (administeredCompanyIds?.includes(cid) ?? false)),
  }))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold">Payroll</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {isPayrollAdmin ? `${totalCount} payslips · Paid: ${fmtMoney(totals.paid)} · Draft: ${fmtMoney(totals.draft)}` : 'Your payslips'}
          </p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          {isPayrollAdmin && (
            <Button asChild variant="outline" size="sm" className="min-h-11">
              <a href="/api/export/payroll" download>
                <Download className="h-4 w-4 mr-1" /> Export CSV
              </a>
            </Button>
          )}
          {isPayrollAdmin && <GeneratePayrollButton />}
        </div>
      </div>

      {pendingLatePunchesCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-border bg-card text-sm">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              <strong className="tabular-nums">{pendingLatePunchesCount}</strong> late biometric punch{pendingLatePunchesCount > 1 ? 'es' : ''} pending review in attendance queue.
            </span>
          </div>
          <Button asChild size="sm" variant="outline" className="min-h-11">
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

      {isPayrollAdmin && (
        <PayrollAdjustmentsSection
          adjustments={adjustmentRows}
          companies={adjCompanies}
          employees={adjustmentEmployeeOptions}
        />
      )}

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  {isPayrollAdmin && <th scope="col" className="p-3 font-medium">Employee</th>}
                  <th scope="col" className="p-3 font-medium">Period</th>
                  <th scope="col" className="p-3 font-medium text-right">Basic</th>
                  <th scope="col" className="p-3 font-medium text-right">Allowances</th>
                  <th scope="col" className="p-3 font-medium text-right">Deductions</th>
                  <th scope="col" className="p-3 font-medium text-right">Net Pay</th>
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {serializedPayslips.map((p) => {
                  const canViewSlip = isPayrollAdmin || (employeeId && employeeId === p.employeeId)
                  return (
                    <tr key={p.id} className="border-t hover:bg-muted/40">
                      {isPayrollAdmin && (
                        <td className="p-3">
                          <div className="font-medium">{p.employee.user.name}</div>
                          <div className="text-xs text-muted-foreground font-mono">{p.employee.employeeCode}</div>
                        </td>
                      )}
                      <td className="p-3 whitespace-nowrap font-medium tabular-nums">{MONTHS[p.month - 1]} {p.year}</td>
                      <td className="p-3 text-right tabular-nums">{fmtMoney(p.basic)}</td>
                      <td className="p-3 text-right tabular-nums">{p.allowances != null ? fmtMoney(p.allowances) : '-'}</td>
                      <td className="p-3 text-right text-destructive tabular-nums">{fmtMoney(p.deductions)}</td>
                      <td className="p-3 text-right font-bold tabular-nums">{fmtMoney(p.netPay)}</td>
                      <td className="p-3">{statusText(p.status)}</td>
                      <td className="p-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {canViewSlip && (
                            <Button asChild variant="ghost" size="sm" className="min-h-11 px-3 text-xs">
                              <Link href={`/payroll/${p.id}/slip`}>
                                Payslip
                              </Link>
                            </Button>
                          )}
                          {isPayrollAdmin && p.isLegacy && (
                            <PayrollRowActions
                              id={p.id}
                              status={p.status}
                              basic={Number(p.basic)}
                              allowances={Number(p.allowances)}
                              deductions={Number(p.deductions)}
                              canFinalize={isSuperAdmin}
                              userEmail={userEmail}
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {!serializedPayslips.length && (
                  <tr><td colSpan={isPayrollAdmin ? 8 : 7} className="p-10 text-center text-muted-foreground"><Wallet className="h-8 w-8 mx-auto mb-2 opacity-40" />No payslips yet.</td></tr>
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
