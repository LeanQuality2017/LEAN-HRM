'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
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

export interface LeaveCancellationApprovalRowViewModel {
  id: string
  employeeName: string
  employeeCode: string
  leaveTypeName: string
  datesLabel: string
  daysDisplay: string
  cancellationReason: string
  requestedLabel: string
}

export interface LeaveEncashmentApprovalRowViewModel {
  id: string
  employeeName: string
  employeeCode: string
  leaveTypeName: string
  daysDisplay: string
  reason: string
  requestedLabel: string
}

function SimpleDecisionButtons({
  endpoint,
  approveLabel,
  rejectLabel,
  onSuccessMessage,
}: {
  endpoint: string
  approveLabel: string
  rejectLabel: string
  onSuccessMessage: string
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function act(action: 'APPROVE' | 'REJECT') {
    setBusy(true)
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: 'Action failed',
          description: json.error || 'Could not process request.',
          variant: 'destructive',
        })
        return
      }
      toast({ title: onSuccessMessage })
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex justify-end gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => act('REJECT')}
      >
        {rejectLabel}
      </Button>
      <Button type="button" size="sm" disabled={busy} onClick={() => act('APPROVE')}>
        {approveLabel}
      </Button>
    </div>
  )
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

const CANCELLATION_COLUMNS: DataTableColumn<LeaveCancellationApprovalRowViewModel>[] = [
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
    cell: (row) => row.daysDisplay,
  },
  {
    id: 'reason',
    header: 'Cancellation Reason',
    className: 'max-w-[220px] truncate',
    cell: (row) => <span title={row.cancellationReason}>{row.cancellationReason}</span>,
  },
  {
    id: 'requested',
    header: 'Requested',
    className: 'whitespace-nowrap text-xs text-muted-foreground tabular-nums',
    cell: (row) => row.requestedLabel,
  },
  {
    id: 'action',
    header: 'Action',
    align: 'right',
    cell: (row) => (
      <SimpleDecisionButtons
        endpoint={`/api/leaves/${row.id}/cancel`}
        approveLabel="Approve Cancel"
        rejectLabel="Reject Cancel"
        onSuccessMessage="Cancellation decision saved"
      />
    ),
  },
]

const ENCASHMENT_APPROVAL_COLUMNS: DataTableColumn<LeaveEncashmentApprovalRowViewModel>[] = [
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
    header: 'Leave Type',
    cell: (row) => row.leaveTypeName,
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
    id: 'requested',
    header: 'Requested',
    className: 'whitespace-nowrap text-xs text-muted-foreground tabular-nums',
    cell: (row) => row.requestedLabel,
  },
  {
    id: 'action',
    header: 'Action',
    align: 'right',
    cell: (row) => (
      <SimpleDecisionButtons
        endpoint={`/api/leave/encashment/${row.id}`}
        approveLabel="Approve"
        rejectLabel="Reject"
        onSuccessMessage="Encashment decision saved"
      />
    ),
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

export function LeaveCancellationApprovalsTable({
  rows,
}: {
  rows: LeaveCancellationApprovalRowViewModel[]
}) {
  return (
    <DataTable
      data={rows}
      columns={CANCELLATION_COLUMNS}
      getRowKey={(row) => row.id}
      emptyMessage="No pending leave cancellation requests."
    />
  )
}

export function LeaveEncashmentApprovalsTable({
  rows,
}: {
  rows: LeaveEncashmentApprovalRowViewModel[]
}) {
  return (
    <DataTable
      data={rows}
      columns={ENCASHMENT_APPROVAL_COLUMNS}
      getRowKey={(row) => row.id}
      emptyMessage="No pending leave encashment requests."
    />
  )
}
