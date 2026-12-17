'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Check, X } from 'lucide-react'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'

const approveLatePunchSchema = z.object({
  creditDays: z.enum(['0.5', '1']),
  reason: z.string().trim(),
})

const rejectLatePunchSchema = z.object({
  reason: z.string().trim().min(1, 'Please provide a reason for rejecting the late punch.'),
})

type ApproveLatePunchValues = z.infer<typeof approveLatePunchSchema>
type RejectLatePunchValues = z.infer<typeof rejectLatePunchSchema>

export function LatePunchActions({ id, status }: { id: string; status: string }) {
  const router = useRouter()
  const [approveOpen, setApproveOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [approveError, setApproveError] = useState<string | null>(null)
  const [rejectError, setRejectError] = useState<string | null>(null)

  const approveForm = useForm<ApproveLatePunchValues>({
    resolver: zodResolver(approveLatePunchSchema),
    defaultValues: { creditDays: '1', reason: '' },
  })
  const rejectForm = useForm<RejectLatePunchValues>({
    resolver: zodResolver(rejectLatePunchSchema),
    defaultValues: { reason: '' },
  })
  const rejectReason = useWatch({ control: rejectForm.control, name: 'reason' })

  if (status !== 'PENDING') {
    return <span className="text-xs text-muted-foreground">{status}</span>
  }

  const loading = approveForm.formState.isSubmitting || rejectForm.formState.isSubmitting
  const approveAlert = Object.values(approveForm.formState.errors)[0]?.message || approveError
  const rejectAlert = Object.values(rejectForm.formState.errors)[0]?.message || rejectError

  async function handleApprove(values: ApproveLatePunchValues) {
    setApproveError(null)
    try {
      const res = await fetch(`/api/attendance/late-punches/${id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'APPROVE',
          creditDays: Number(values.creditDays),
          reason: values.reason.trim() ? values.reason.trim() : undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Approval failed'
        setApproveError(msg)
        toast({ title: 'Approval failed', description: msg, variant: 'destructive' })
      } else {
        toast({ title: 'Late punch approved', description: `Queued ${values.creditDays} day credit for next payroll run.` })
        setApproveOpen(false)
        approveForm.reset({ creditDays: '1', reason: '' })
        router.refresh()
      }
    } catch {
      setApproveError('Network error')
      toast({ title: 'Approval failed', description: 'Network error', variant: 'destructive' })
    }
  }

  async function handleReject(values: RejectLatePunchValues) {
    setRejectError(null)
    try {
      const res = await fetch(`/api/attendance/late-punches/${id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REJECT', reason: values.reason.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Rejection failed'
        setRejectError(msg)
        toast({ title: 'Rejection failed', description: msg, variant: 'destructive' })
      } else {
        toast({ title: 'Late punch rejected' })
        setRejectOpen(false)
        rejectForm.reset({ reason: '' })
        router.refresh()
      }
    } catch {
      setRejectError('Network error')
      toast({ title: 'Rejection failed', description: 'Network error', variant: 'destructive' })
    }
  }

  return (
    <div className="flex items-center gap-1.5 justify-end">
      <Dialog open={approveOpen} onOpenChange={(next) => { setApproveOpen(next); setApproveError(null); approveForm.clearErrors() }}>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            className="h-7 px-2 text-success hover:text-success hover:bg-success/10 text-xs"
          >
            <Check className="h-3.5 w-3.5 mr-1" /> Approve
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>Approve Late Punch</DialogTitle>
          </DialogHeader>
          <form onSubmit={approveForm.handleSubmit(handleApprove)} className="space-y-3">
            {approveAlert && (
              <p role="alert" aria-live="polite" className="text-xs text-destructive">
                {approveAlert}
              </p>
            )}
            <div className="space-y-1.5">
              <Label>Credit Days to Grant</Label>
              <select
                {...approveForm.register('creditDays')}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="1">1.0 Day (Full Credit)</option>
                <option value="0.5">0.5 Day (Half Day Credit)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Reason / Note (Optional)</Label>
              <Input
                placeholder="Reason or justification"
                {...approveForm.register('reason')}
              />
            </div>
            <Button
              type="submit"
              disabled={loading}
              className="w-full bg-success hover:bg-success/90 text-xs text-success-foreground"
            >
              Confirm Approval
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectOpen} onOpenChange={(next) => { setRejectOpen(next); setRejectError(null); rejectForm.clearErrors() }}>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            className="h-7 px-2 text-red-600 hover:text-red-700 hover:bg-red-50 text-xs"
          >
            <X className="h-3.5 w-3.5 mr-1" /> Reject
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>Reject Late Punch</DialogTitle>
          </DialogHeader>
          <form onSubmit={rejectForm.handleSubmit(handleReject, (errs) => { toast({ title: 'Reason required', description: errs.reason?.message || 'Please provide a reason for rejecting the late punch.', variant: 'destructive' }) })} className="space-y-3">
            {rejectAlert && (
              <p role="alert" aria-live="polite" className="text-xs text-destructive">
                {rejectAlert}
              </p>
            )}
            <div className="space-y-1.5">
              <Label>Rejection Reason (Required)</Label>
              <Input
                placeholder="Reason for rejecting late punch"
                aria-invalid={Boolean(rejectForm.formState.errors.reason)}
                {...rejectForm.register('reason')}
              />
            </div>
            <Button
              type="submit"
              variant="destructive"
              disabled={loading || !rejectReason.trim()}
              className="w-full text-xs"
            >
              Confirm Rejection
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export interface LatePunchRowViewModel {
  id: string
  punchTimeLabel: string
  employeeName: string
  employeeCode: string
  companyCode: string
  targetMonthLabel: string
  deviceLabel: string
  status: string
}

export function LatePunchesTable({ rows }: { rows: LatePunchRowViewModel[] }) {
  const columns: DataTableColumn<LatePunchRowViewModel>[] = [
    {
      id: 'punchTime',
      header: 'Punch Time',
      className: 'whitespace-nowrap tabular-nums',
      cell: (row) => row.punchTimeLabel,
    },
    {
      id: 'employee',
      header: 'Employee',
      cell: (row) => (
        <div>
          <div className="font-medium">{row.employeeName}</div>
          <div className="text-xs font-mono text-muted-foreground">{row.employeeCode}</div>
        </div>
      ),
    },
    {
      id: 'company',
      header: 'Co.',
      cell: (row) => <span className="font-mono text-xs">{row.companyCode}</span>,
    },
    {
      id: 'targetMonth',
      header: 'Target Month',
      className: 'whitespace-nowrap tabular-nums',
      cell: (row) => row.targetMonthLabel,
    },
    {
      id: 'device',
      header: 'Device / Source',
      className: 'text-xs text-muted-foreground',
      cell: (row) => row.deviceLabel,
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
      cell: (row) => <LatePunchActions id={row.id} status={row.status} />,
    },
  ]

  return (
    <DataTable
      data={rows}
      columns={columns}
      getRowKey={(row) => row.id}
      emptyMessage="No late punches queued."
    />
  )
}
