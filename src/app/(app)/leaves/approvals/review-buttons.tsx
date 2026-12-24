'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import { AlertTriangle, Loader2 } from 'lucide-react'

const rejectLeaveSchema = z.object({
  comment: z.string().trim().max(500),
})

type RejectLeaveValues = z.infer<typeof rejectLeaveSchema>

interface DriftBreakdownRow {
  dateKey: string
  status: string
  counted: boolean
  reason: string
  chargeTarget?: string
}

interface DriftPayload {
  original: {
    deductibleDays: string
    sandwichDays: string
    lopSandwichDays: string
    breakdown: DriftBreakdownRow[]
  }
  revised: {
    deductibleDays: string
    sandwichDays: string
    lopSandwichDays: string
    breakdown: DriftBreakdownRow[]
    breakdownHash: string
  }
}

export function ReviewButtons({ id }: { id: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState<'APPROVED' | 'REJECTED' | null>(null)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [driftData, setDriftData] = useState<DriftPayload | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    reset,
    clearErrors,
    formState: { isSubmitting },
  } = useForm<RejectLeaveValues>({
    resolver: zodResolver(rejectLeaveSchema),
    defaultValues: { comment: '' },
  })

  async function act(
    status: 'APPROVED' | 'REJECTED',
    options?: {
      comment?: string
      confirmRevisedDeduction?: boolean
      expectedBreakdownHash?: string
    }
  ) {
    setServerError(null)
    setLoading(status)
    try {
      const res = await fetch(`/api/leaves/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          comment: options?.comment ?? '',
          ...(options?.confirmRevisedDeduction
            ? {
                confirmRevisedDeduction: true,
                expectedBreakdownHash: options.expectedBreakdownHash,
              }
            : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (
          res.status === 409 &&
          json.code === 'DEDUCTION_DRIFT_CONFIRMATION_REQUIRED' &&
          json.original &&
          json.revised
        ) {
          setDriftData({ original: json.original, revised: json.revised })
          return
        }
        const msg = json.error || 'Failed to update leave'
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: status === 'APPROVED' ? 'Leave approved' : 'Leave rejected' })
      setRejectOpen(false)
      setDriftData(null)
      reset({ comment: '' })
      router.refresh()
    } finally {
      setLoading(null)
    }
  }

  const busy = loading !== null || isSubmitting

  return (
    <div data-tour="leave-review-actions" className="flex gap-2 justify-end">
      <Button
        type="button"
        size="sm"
        className="min-h-11"
        disabled={busy}
        onClick={() => act('APPROVED')}
      >
        {loading === 'APPROVED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
        {loading === 'APPROVED' ? 'Approving' : 'Approve'}
      </Button>

      {/* Revised Deduction Confirmation Dialog (L01.1 Calendar / Cross-Request Drift) */}
      <Dialog
        open={driftData !== null}
        onOpenChange={(open) => {
          if (!open) setDriftData(null)
        }}
      >
        <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" />
              Confirm Revised Leave Deduction
            </DialogTitle>
            <DialogDescription>
              The working calendar or adjacent leave deductions changed since this request was
              submitted. Review the original versus revised breakdown before approving.
            </DialogDescription>
          </DialogHeader>

          {driftData && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
                  <div className="font-semibold text-foreground">Original Submission</div>
                  <div className="tabular-nums">
                    Total: <span className="font-semibold">{driftData.original.deductibleDays}</span> day(s)
                    {' · '}Sandwich: {driftData.original.sandwichDays}
                    {Number(driftData.original.lopSandwichDays) > 0
                      ? ` · LOP: ${driftData.original.lopSandwichDays}`
                      : ''}
                  </div>
                  <ul className="space-y-1 max-h-40 overflow-y-auto">
                    {driftData.original.breakdown.map((b) => (
                      <li key={`orig-${b.dateKey}`} className="flex justify-between gap-2 tabular-nums">
                        <span className="font-mono">{b.dateKey}</span>
                        <span className="text-muted-foreground">
                          {b.status} · {b.counted ? 'Deducted' : 'Exempt'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-lg border border-warning/50 bg-warning/5 p-3 space-y-2">
                  <div className="font-semibold text-foreground">Revised (Approval-Time)</div>
                  <div className="tabular-nums">
                    Total: <span className="font-semibold">{driftData.revised.deductibleDays}</span> day(s)
                    {' · '}Sandwich: {driftData.revised.sandwichDays}
                    {Number(driftData.revised.lopSandwichDays) > 0
                      ? ` · LOP: ${driftData.revised.lopSandwichDays}`
                      : ''}
                  </div>
                  <ul className="space-y-1 max-h-40 overflow-y-auto">
                    {driftData.revised.breakdown.map((b) => (
                      <li key={`rev-${b.dateKey}`} className="flex justify-between gap-2 tabular-nums">
                        <span className="font-mono">{b.dateKey}</span>
                        <span className="text-muted-foreground">
                          {b.status} · {b.counted ? (b.chargeTarget === 'LOP' ? 'LOP' : 'Deducted') : 'Exempt'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDriftData(null)}
                  disabled={busy}
                  className="min-h-11"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    act('APPROVED', {
                      confirmRevisedDeduction: true,
                      expectedBreakdownHash: driftData.revised.breakdownHash,
                    })
                  }
                  className="min-h-11"
                >
                  {loading === 'APPROVED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
                  Confirm & Approve
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={rejectOpen}
        onOpenChange={(next) => {
          setRejectOpen(next)
          setServerError(null)
          clearErrors()
          if (!next) reset({ comment: '' })
        }}
      >
        <DialogTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 border-destructive text-destructive hover:bg-destructive/10"
            disabled={busy}
          >
            {loading === 'REJECTED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
            {loading === 'REJECTED' ? 'Rejecting' : 'Reject'}
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>Reject Leave</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={handleSubmit((values) => act('REJECTED', { comment: values.comment }))}
            className="space-y-3"
          >
            {serverError && (
              <p role="alert" aria-live="polite" className="text-xs text-destructive">
                {serverError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`reject-comment-${id}`}>Reason (sent to employee)</Label>
              <Input
                id={`reject-comment-${id}`}
                autoFocus
                placeholder="Why is this rejected?"
                className="min-h-11"
                {...register('comment')}
              />
            </div>
            <Button
              type="submit"
              disabled={busy}
              variant="destructive"
              className="w-full min-h-11"
            >
              {loading === 'REJECTED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              {loading === 'REJECTED' ? 'Rejecting' : 'Confirm Reject'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
