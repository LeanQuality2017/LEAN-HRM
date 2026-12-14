'use client'

import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'

export interface LeaveBalanceRowViewModel {
  id: string
  name: string
  isUnpaid: boolean
  creditedDisplay: string
  usedDisplay: string
  pendingDisplay: string
  availableDisplay: string
}

export interface LeaveRequestRowViewModel {
  id: string
  leaveTypeName: string
  startDateLabel: string
  endDateLabel: string
  daysDisplay: string
  reason: string
  status: string
  reviewerLabel: string
}

const BALANCE_COLUMNS: DataTableColumn<LeaveBalanceRowViewModel>[] = [
  {
    id: 'name',
    header: 'Leave type',
    className: 'font-medium',
    cell: (row) => (
      <>
        {row.name}
        {row.isUnpaid && <span className="ml-2 text-xs font-normal text-muted-foreground">Unpaid</span>}
      </>
    ),
  },
  {
    id: 'credited',
    header: 'Credited',
    align: 'right',
    className: 'text-muted-foreground',
    cell: (row) => row.creditedDisplay,
  },
  {
    id: 'used',
    header: 'Used',
    align: 'right',
    className: 'text-muted-foreground',
    cell: (row) => row.usedDisplay,
  },
  {
    id: 'pending',
    header: 'Pending',
    align: 'right',
    className: 'text-muted-foreground',
    cell: (row) => row.pendingDisplay,
  },
  {
    id: 'available',
    header: 'Available',
    align: 'right',
    className: 'font-semibold',
    cell: (row) => row.availableDisplay,
  },
]

const MY_LEAVES_COLUMNS: DataTableColumn<LeaveRequestRowViewModel>[] = [
  {
    id: 'type',
    header: 'Type',
    className: 'font-medium',
    cell: (row) => row.leaveTypeName,
  },
  {
    id: 'from',
    header: 'From',
    className: 'whitespace-nowrap tabular-nums',
    cell: (row) => row.startDateLabel,
  },
  {
    id: 'to',
    header: 'To',
    className: 'whitespace-nowrap tabular-nums',
    cell: (row) => row.endDateLabel,
  },
  {
    id: 'days',
    header: 'Days',
    align: 'right',
    cell: (row) => row.daysDisplay,
  },
  {
    id: 'reason',
    header: 'Reason',
    className: 'max-w-[220px] truncate',
    cell: (row) => <span title={row.reason}>{row.reason}</span>,
  },
  {
    id: 'status',
    header: 'Status',
    cell: (row) => <StatusBadge value={row.status} />,
  },
  {
    id: 'reviewer',
    header: 'Reviewer',
    className: 'text-xs text-muted-foreground',
    cell: (row) => row.reviewerLabel,
  },
]

export function LeaveBalanceTable({ rows }: { rows: LeaveBalanceRowViewModel[] }) {
  return (
    <DataTable
      data={rows}
      columns={BALANCE_COLUMNS}
      getRowKey={(row) => row.id}
    />
  )
}

export function MyLeavesTable({ rows }: { rows: LeaveRequestRowViewModel[] }) {
  return (
    <DataTable
      data={rows}
      columns={MY_LEAVES_COLUMNS}
      getRowKey={(row) => row.id}
      emptyMessage="No leave applications yet."
    />
  )
}
