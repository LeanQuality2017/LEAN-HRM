'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { Loader2 } from 'lucide-react'

export interface LeaveBalanceRowViewModel {
  id: string
  name: string
  isUnpaid: boolean
  isEncashable?: boolean
  creditedDisplay: string
  carriedForwardDisplay: string
  usedDisplay: string
  encashedDisplay: string
  lapsedDisplay: string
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
  cancellationStatus: string | null
  cancellationReason: string | null
  cancellationReviewComment: string | null
  canCancel: boolean
  reviewerLabel: string
}

export interface LeaveEncashmentRowViewModel {
  id: string
  leaveTypeName: string
  daysDisplay: string
  reason: string
  status: string
  reviewLabel: string
  createdLabel: string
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
    id: 'carriedForward',
    header: 'Carried Fwd',
    align: 'right',
    className: 'text-muted-foreground',
    cell: (row) => row.carriedForwardDisplay,
  },
  {
    id: 'used',
    header: 'Used',
    align: 'right',
    className: 'text-muted-foreground',
    cell: (row) => row.usedDisplay,
  },
  {
    id: 'encashed',
    header: 'Encashed',
    align: 'right',
    className: 'text-muted-foreground',
    cell: (row) => row.encashedDisplay,
  },
  {
    id: 'lapsed',
    header: 'Lapsed',
    align: 'right',
    className: 'text-muted-foreground',
    cell: (row) => row.lapsedDisplay,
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

function CancelLeaveAction({ row }: { row: LeaveRequestRowViewModel }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!row.canCancel) {
    return null
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (reason.trim().length < 3) {
      toast({
        title: 'Reason required',
        description: 'Please enter a cancellation reason (at least 3 characters).',
        variant: 'destructive',
      })
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch(`/api/leaves/${row.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: 'Cancellation failed',
          description: json.error || 'Could not process cancellation request.',
          variant: 'destructive',
        })
        return
      }
      toast({
        title: row.status === 'PENDING' ? 'Leave cancelled' : 'Cancellation requested',
        description:
          row.status === 'PENDING'
            ? 'Your pending leave request has been cancelled.'
            : 'Your cancellation request was submitted for review.',
      })
      setOpen(false)
      setReason('')
      router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="min-h-9">
          {row.status === 'PENDING' ? 'Cancel' : 'Request Cancel'}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {row.status === 'PENDING' ? 'Cancel Pending Leave' : 'Request Leave Cancellation'}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="text-sm text-muted-foreground">
            {row.leaveTypeName} · {row.startDateLabel} to {row.endDateLabel} ({row.daysDisplay} day(s))
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`cancel-reason-${row.id}`}>Cancellation reason</Label>
            <Textarea
              id={`cancel-reason-${row.id}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why you need to cancel this leave..."
              required
              minLength={3}
              rows={3}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Keep Leave
            </Button>
            <Button type="submit" variant="destructive" disabled={submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Confirm Cancellation
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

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
    cell: (row) => (
      <div className="space-y-1">
        <StatusBadge value={row.status} />
        {row.cancellationStatus && row.status !== 'CANCELLED' && (
          <div className="text-xs text-muted-foreground">
            {row.cancellationStatus === 'PENDING_CANCEL'
              ? 'Cancel Pending'
              : row.cancellationStatus === 'REJECTED_CANCEL'
                ? 'Cancel Rejected'
                : row.cancellationStatus}
          </div>
        )}
        {row.cancellationReason && (
          <div className="max-w-[200px] truncate text-xs text-muted-foreground" title={row.cancellationReason}>
            Cancel: {row.cancellationReason}
          </div>
        )}
      </div>
    ),
  },
  {
    id: 'reviewer',
    header: 'Reviewer',
    className: 'text-xs text-muted-foreground',
    cell: (row) => row.reviewerLabel,
  },
  {
    id: 'action',
    header: 'Action',
    align: 'right',
    cell: (row) => <CancelLeaveAction row={row} />,
  },
]

const ENCASHMENT_COLUMNS: DataTableColumn<LeaveEncashmentRowViewModel>[] = [
  {
    id: 'type',
    header: 'Leave Type',
    className: 'font-medium',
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
    id: 'status',
    header: 'Status',
    cell: (row) => <StatusBadge value={row.status} />,
  },
  {
    id: 'review',
    header: 'Reviewer',
    className: 'text-xs text-muted-foreground',
    cell: (row) => row.reviewLabel,
  },
  {
    id: 'created',
    header: 'Requested',
    className: 'whitespace-nowrap text-xs text-muted-foreground tabular-nums',
    cell: (row) => row.createdLabel,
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

export function LeaveEncashmentSection({
  encashableTypes,
  rows,
}: {
  encashableTypes: Array<{ id: string; name: string; available: string }>
  rows: LeaveEncashmentRowViewModel[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [leaveTypeId, setLeaveTypeId] = useState(encashableTypes[0]?.id ?? '')
  const [days, setDays] = useState('1')
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!leaveTypeId || reason.trim().length < 3) return
    setSubmitting(true)
    try {
      const res = await fetch('/api/leave/encashment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leaveTypeId,
          days: Number(days),
          reason: reason.trim(),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: 'Encashment request failed',
          description: json.error || 'Could not submit encashment request.',
          variant: 'destructive',
        })
        return
      }
      toast({ title: 'Leave encashment requested' })
      setOpen(false)
      setReason('')
      router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Leave encashment</h2>
        {encashableTypes.length > 0 && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="min-h-10">
                Request Encashment
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Request Leave Encashment</DialogTitle>
              </DialogHeader>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="encash-type">Leave type</Label>
                  <Select value={leaveTypeId} onValueChange={setLeaveTypeId}>
                    <SelectTrigger id="encash-type">
                      <SelectValue placeholder="Select leave type" />
                    </SelectTrigger>
                    <SelectContent>
                      {encashableTypes.map((lt) => (
                        <SelectItem key={lt.id} value={lt.id}>
                          {lt.name} (Available: {lt.available})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="encash-days">Days to encash</Label>
                  <Input
                    id="encash-days"
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="encash-reason">Reason</Label>
                  <Textarea
                    id="encash-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    minLength={3}
                    rows={3}
                    required
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting}>
                    {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Submit Request
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        )}
      </div>
      <DataTable
        data={rows}
        columns={ENCASHMENT_COLUMNS}
        getRowKey={(row) => row.id}
        emptyMessage="No leave encashment requests yet."
      />
    </section>
  )
}
