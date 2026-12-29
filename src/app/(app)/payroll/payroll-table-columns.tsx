'use client'

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'
import { PayrollRowActions } from './actions'

export interface PayrollRowViewModel {
  id: string
  employeeName: string
  employeeCode: string
  periodLabel: string
  basicDisplay: string
  allowancesDisplay: string
  deductionsDisplay: string
  netPayDisplay: string
  status: string
  slipHref?: string
  showLegacyActions: boolean
  legacyBasic?: string
  legacyAllowances?: string
  legacyDeductions?: string
}

export function PayrollTable({
  rows,
  emptyMessage,
  isPayrollAdmin,
  isSuperAdmin,
  userEmail,
}: {
  rows: PayrollRowViewModel[]
  emptyMessage: string
  isPayrollAdmin: boolean
  isSuperAdmin: boolean
  userEmail: string
}) {
  const columns: DataTableColumn<PayrollRowViewModel>[] = [
    ...(isPayrollAdmin
      ? [
          {
            id: 'employee',
            header: 'Employee',
            cell: (row: PayrollRowViewModel) => (
              <>
                <div className="font-medium">{row.employeeName}</div>
                <div className="text-xs text-muted-foreground font-mono">{row.employeeCode}</div>
              </>
            ),
          },
        ]
      : []),
    {
      id: 'period',
      header: 'Period',
      className: 'whitespace-nowrap font-medium tabular-nums',
      cell: (row) => row.periodLabel,
    },
    {
      id: 'basic',
      header: 'Basic',
      align: 'right',
      cell: (row) => row.basicDisplay,
    },
    {
      id: 'allowances',
      header: 'Allowances',
      align: 'right',
      cell: (row) => row.allowancesDisplay,
    },
    {
      id: 'deductions',
      header: 'Deductions',
      align: 'right',
      cell: (row) => <span className="text-destructive">{row.deductionsDisplay}</span>,
    },
    {
      id: 'netPay',
      header: 'Net Pay',
      align: 'right',
      cell: (row) => <span className="font-bold">{row.netPayDisplay}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => <StatusBadge value={row.status} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      className: 'whitespace-nowrap',
      cell: (row) => (
        <div className="flex items-center justify-end gap-1.5">
          {row.slipHref && (
            <Button asChild variant="ghost" size="sm" className="min-h-11 px-3 text-xs">
              <Link href={row.slipHref}>
                Payslip
              </Link>
            </Button>
          )}
          {row.showLegacyActions && (
            <PayrollRowActions
              id={row.id}
              status={row.status}
              basic={row.legacyBasic ?? '0.00'}
              allowances={row.legacyAllowances ?? '0.00'}
              deductions={row.legacyDeductions ?? '0.00'}
              canFinalize={isSuperAdmin}
              userEmail={userEmail}
            />
          )}
        </div>
      ),
    },
  ]

  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowKey={(row) => row.id}
      emptyMessage={emptyMessage}
    />
  )
}
