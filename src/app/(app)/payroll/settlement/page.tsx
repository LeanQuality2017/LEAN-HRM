export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requirePageAuth } from '@/lib/page-auth'
import { EXIT_STATUS, ROLES, fmtDate, fmtMoney } from '@/lib/constants'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { PaginationControls } from '@/components/pagination-controls'
import { fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { serializeFullAndFinalCase, type FullAndFinalCaseSerialized } from '@/lib/settlement/view'
import {
  fullAndFinalStatusClass,
  fullAndFinalStatusLabel,
} from '@/lib/settlement/labels'
import {
  buildSettlementEmployeeOptions,
  type SettlementCompanyOption,
} from '@/lib/settlement/case-options'
import { NewSettlementCaseButton } from './new-case-dialog'
import { FileCheck2 } from 'lucide-react'

const PAGE_SIZE = 20
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function isoDateKeyToDisplay(value: string): string {
  return fmtDate(`${value}T00:00:00.000Z`, 'UTC')
}

function salaryState(row: FullAndFinalCaseSerialized): {
  label: string
  className: string
} {
  if (row.blockReason) {
    return { label: 'Blocked', className: 'text-amber-700 font-medium' }
  }
  if (!row.salaryComputed) {
    return { label: 'Not computed', className: 'text-muted-foreground' }
  }
  const month = row.salaryMonth ? MONTHS[row.salaryMonth - 1] : null
  return {
    label: month && row.salaryYear ? `Computed · ${month} ${row.salaryYear}` : 'Computed',
    className: 'text-foreground font-medium',
  }
}

export default async function SettlementListPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>
}) {
  const auth = await requirePageAuth([ROLES.SUPER_ADMIN, ROLES.HR])
  const isSuperAdmin = auth.role === ROLES.SUPER_ADMIN
  const scopedCompanyIds = isSuperAdmin ? null : auth.administeredCompanyIds ?? []
  const companyFilterIds =
    scopedCompanyIds === null
      ? null
      : scopedCompanyIds.length > 0
        ? scopedCompanyIds
        : ['__none__']

  const sp = await searchParams
  const requestedPage = Math.max(1, parseInt(sp.page || '1', 10) || 1)

  const where: Prisma.FullAndFinalCaseWhereInput =
    companyFilterIds === null ? {} : { companyId: { in: companyFilterIds } }

  const [total, companies, employees] = await Promise.all([
    db.fullAndFinalCase.count({ where }),
    db.company.findMany({
      where: {
        isActive: true,
        ...(companyFilterIds === null ? {} : { id: { in: companyFilterIds } }),
      },
      select: { id: true, code: true, name: true, timezone: true },
      orderBy: { code: 'asc' },
    }),
    db.employee.findMany({
      where: {
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
        OR: [
          { status: 'ACTIVE' },
          { exitDate: { not: null } },
          {
            assignments: {
              some: {
                endedAt: { not: null },
                ...(companyFilterIds === null ? {} : { companyId: { in: companyFilterIds } }),
              },
            },
          },
        ],
        ...(companyFilterIds === null
          ? {}
          : { assignments: { some: { companyId: { in: companyFilterIds } } } }),
      },
      select: {
        id: true,
        employeeCode: true,
        status: true,
        joinedAt: true,
        exitDate: true,
        user: { select: { name: true } },
        assignments: {
          select: {
            companyId: true,
            isActive: true,
            joinedAt: true,
            endedAt: true,
          },
        },
        exitRecords: {
          where: { status: EXIT_STATUS.COMPLETED },
          select: { companyIds: true },
        },
      },
      orderBy: { employeeCode: 'asc' },
      take: 500,
    }),
  ])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const page = Math.min(requestedPage, totalPages)
  const skip = (page - 1) * PAGE_SIZE

  const rows = await db.fullAndFinalCase.findMany({
    where,
    skip,
    take: PAGE_SIZE,
    orderBy: [{ exitDate: 'desc' }, { createdAt: 'desc' }],
    include: fullAndFinalCaseViewInclude,
  })

  const cases = rows.map((row) => serializeFullAndFinalCase(row, auth.role))

  const companyTimezoneById = new Map<string, string>(
    companies.map((company) => [company.id, company.timezone || 'Asia/Kolkata'])
  )

  const companyOptions: SettlementCompanyOption[] = companies.map((company) => ({
    id: company.id,
    code: company.code,
    name: company.name,
  }))

  const employeeOptions = buildSettlementEmployeeOptions(employees, {
    companyFilterIds,
    companyTimezoneById,
  })

  const scopeLabel = isSuperAdmin
    ? 'All companies'
    : companies.length > 0
      ? companies.map((company) => company.code).join(' / ')
      : 'No company in scope'
  const start = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const end = Math.min(page * PAGE_SIZE, total)
  const columnCount = isSuperAdmin ? 7 : 6

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold">Full &amp; Final Settlement</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            {scopeLabel} · Today {fmtDate(new Date(), 'Asia/Kolkata')} · {total} case
            {total === 1 ? '' : 's'}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            HR prepares the case. Only a Super Admin can see or enter settlement amounts.
          </p>
        </div>
        <NewSettlementCaseButton companies={companyOptions} employees={employeeOptions} />
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Full and final settlement cases</caption>
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">Employee</th>
                  <th scope="col" className="p-3 font-medium">Company</th>
                  <th scope="col" className="p-3 font-medium text-right">Last working date</th>
                  <th scope="col" className="p-3 font-medium">Final salary</th>
                  {isSuperAdmin && (
                    <th scope="col" className="p-3 font-medium text-right">Net payable</th>
                  )}
                  <th scope="col" className="p-3 font-medium">Status</th>
                  <th scope="col" className="p-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((row) => {
                  const salary = salaryState(row)
                  return (
                    <tr key={row.id} className="border-t border-border hover:bg-muted/40">
                      <td className="p-3">
                        <div className="font-medium">{row.employee?.name ?? 'Employee'}</div>
                        <div className="text-xs text-muted-foreground font-mono">
                          {row.employee?.employeeCode ?? row.employeeId}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="text-xs font-mono">{row.company?.code ?? '-'}</div>
                        <div className="text-xs text-muted-foreground">
                          {row.company?.name ?? '-'}
                        </div>
                      </td>
                      <td className="p-3 text-right whitespace-nowrap tabular-nums">
                        {isoDateKeyToDisplay(row.exitDate)}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span className={`text-xs ${salary.className}`}>{salary.label}</span>
                        {row.blockReason && (
                          <div
                            className="text-[11px] text-muted-foreground max-w-[220px] truncate"
                            title={row.blockReason}
                          >
                            {row.blockReason}
                          </div>
                        )}
                      </td>
                      {isSuperAdmin && (
                        <td className="p-3 text-right font-medium tabular-nums">
                          {row.netPayable ? fmtMoney(row.netPayable) : '-'}
                        </td>
                      )}
                      <td className="p-3">
                        <span className={`text-xs ${fullAndFinalStatusClass(row.status)}`}>
                          {fullAndFinalStatusLabel(row.status)}
                        </span>
                      </td>
                      <td className="p-3 text-right whitespace-nowrap">
                        <Button asChild variant="outline" size="sm" className="min-h-11 px-3 text-xs">
                          <Link href={`/payroll/settlement/${row.id}`}>Open case</Link>
                        </Button>
                      </td>
                    </tr>
                  )
                })}
                {cases.length === 0 && (
                  <tr>
                    <td colSpan={columnCount} className="p-8 text-center">
                      <FileCheck2
                        className="h-8 w-8 mx-auto mb-2 text-muted-foreground opacity-50"
                        aria-hidden="true"
                      />
                      <p className="text-sm font-medium">No settlement cases yet</p>
                      <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                        Create a case when an employee&apos;s last working date is confirmed. The
                        case stays in Draft until a Super Admin computes the final salary.
                      </p>
                      <div className="mt-3 flex justify-center">
                        <NewSettlementCaseButton
                          companies={companyOptions}
                          employees={employeeOptions}
                          label="Create the first case"
                        />
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {total > 0 &&
            (total > PAGE_SIZE ? (
              <PaginationControls
                page={page}
                pageSize={PAGE_SIZE}
                total={total}
                baseUrl="/payroll/settlement"
              />
            ) : (
              <div className="px-3 py-2 border-t bg-muted/20 text-xs text-muted-foreground tabular-nums">
                Showing {start} to {end} of {total} record{total === 1 ? '' : 's'}
              </div>
            ))}
        </CardContent>
      </Card>
    </div>
  )
}
