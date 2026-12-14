'use client'

import { DataTable, type DataTableColumn } from '@/components/data-table'
import { ReviewButtons } from './review-buttons'

export interface LeaveApprovalRowViewModel {
  id: string
  employeeName: string
  employeeCode: string
  leaveTypeName: string
  datesLabel: string
  daysDisplay: string
  reason: string
  appliedLabel: string
}

const APPROVAL_COLUMNS: DataTableColumn<LeaveApprovalRowViewModel>[] = [
  {
    id: 'employee',
    header: 'Employee',
    cell: (row) => (
      <>
        <div className="font-medium">{row.employeeName}</div>
        <div className="text-xs font-mono text-muted-foreground">{row.employeeCode}</div>
      </>
    ),
  },
  {
    id: 'type',
    header: 'Type',
    cell: (row) => row.leaveTypeName,
  },
  {
    id: 'dates',
    header: 'Dates',
    className: 'whitespace-nowrap tabular-nums',
    cell: (row) => row.datesLabel,
  },
  {
    id: 'days',
    header: 'Days',
    align: 'right',
    className: 'font-medium',
    cell: (row) => row.daysDisplay,
  },
  {
    id: 'reason',
    header: 'Reason',
    className: 'max-w-[220px] truncate',
    cell: (row) => <span title={row.reason}>{row.reason}</span>,
  },
  {
    id: 'applied',
    header: 'Applied',
    className: 'whitespace-nowrap text-xs text-muted-foreground tabular-nums',
    cell: (row) => row.appliedLabel,
  },
  {
    id: 'action',
    header: 'Action',
    align: 'right',
    cell: (row) => <ReviewButtons id={row.id} />,
  },
]

export function LeaveApprovalsTable({ rows }: { rows: LeaveApprovalRowViewModel[] }) {
  return (
    <DataTable
      data={rows}
      columns={APPROVAL_COLUMNS}
      getRowKey={(row) => row.id}
      emptyMessage="No pending leave requests."
    />
  )
}
