'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { Plus, Loader2, AlertCircle, CalendarClock } from 'lucide-react'

interface LeavePreviewBreakdownItem {
  dateKey: string
  status: string
  counted: boolean
  reason: string
  chargeTarget?: string
  label: string | null
}

interface LeavePreview {
  workingLeaveDays: string
  weeklyOffDays: string
  publicHolidayDays: string
  sandwichDays: string
  lopSandwichDays?: string
  totalDeductibleDays: string
  totalCalendarDays: number
  hasWorkingDay: boolean
  availableBalance: string
  remainingBalance: string
  isOverdrawn: boolean
  unconfiguredSaturdays: string[]
  mixedTypeInvolved?: boolean
  mixedPolicyBlocked?: boolean
  mixedPolicyBlockReason?: string | null
  breakdown?: LeavePreviewBreakdownItem[]
}

const applyLeaveSchema = z.object({
  leaveTypeId: z.string().trim().min(1, 'Fill all fields before submitting.'),
  startDate: z.string().trim().min(1, 'Fill all fields before submitting.'),
  endDate: z.string().trim().min(1, 'Fill all fields before submitting.'),
  reason: z.string().trim().min(1, 'Fill all fields before submitting.').max(2000),
})

type ApplyLeaveValues = z.infer<typeof applyLeaveSchema>

export interface LeaveTypeOption {
  id: string
  name: string
  isUnpaid?: boolean
  available?: number
}

export function ApplyLeaveButton({ leaveTypes }: { leaveTypes: LeaveTypeOption[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting, isSubmitted } } = useForm<ApplyLeaveValues>({
    resolver: zodResolver(applyLeaveSchema),
    defaultValues: { leaveTypeId: '', startDate: '', endDate: '', reason: '' },
  })
  const [leaveTypeId, startDate, endDate] = useWatch({ control, name: ['leaveTypeId', 'startDate', 'endDate'] })
  const errorMsg = Object.values(errors)[0]?.message || serverError

  const [preview, setPreview] = useState<LeavePreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)

  const selectedType = leaveTypes.find((lt) => lt.id === leaveTypeId)
  const available = selectedType?.available ?? 0
  const isUnpaid = selectedType?.isUnpaid ?? false

  // Calendar-aware preview. The same engine powers submission and approval, so
  // the numbers shown here are the numbers that will be deducted.
  useEffect(() => {
    if (!leaveTypeId || !startDate || !endDate || endDate < startDate) {
      setPreview(null)
      return
    }
    let cancelled = false
    setPreviewLoading(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/leaves/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ leaveTypeId, startDate, endDate }),
        })
        const json = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok) {
          setPreview(null)
          return
        }
        setPreview(json.data as LeavePreview)
      } catch {
        if (!cancelled) setPreview(null)
      } finally {
        if (!cancelled) setPreviewLoading(false)
      }
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [leaveTypeId, startDate, endDate])

  let requestedDays = 0
  if (preview) {
    requestedDays = Number(preview.totalDeductibleDays)
  } else if (startDate && endDate) {
    const s = new Date(startDate)
    const e = new Date(endDate)
    s.setHours(0, 0, 0, 0)
    e.setHours(0, 0, 0, 0)
    if (e >= s) {
      requestedDays = Math.round((e.getTime() - s.getTime()) / 86400000) + 1
    }
  }

  const previewOverdrawn = preview ? preview.isOverdrawn : false
  const isOverdrawn = Boolean(!isUnpaid && leaveTypeId && (preview ? previewOverdrawn : requestedDays > available))
  const noWorkingDay = Boolean(preview && !preview.hasWorkingDay)
  const mixedBlocked = Boolean(preview?.mixedPolicyBlocked)

  async function onSubmit(values: ApplyLeaveValues) {
    setServerError(null)
    if (isOverdrawn) {
      const msg = preview
        ? `Available ${preview.availableBalance} days, you requested ${preview.totalDeductibleDays}`
        : `Available ${available} days, you requested ${requestedDays}`
      setServerError(msg)
      return toast({
        title: 'Insufficient Balance',
        description: msg,
        variant: 'destructive',
      })
    }
    try {
      const res = await fetch('/api/leaves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to submit leave application.'
        const matched = /^(leaveTypeId|startDate|endDate|reason):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof ApplyLeaveValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Leave applied', description: 'Sent for approval.' })
      setOpen(false)
      setServerError(null)
      reset({ leaveTypeId: '', startDate: '', endDate: '', reason: '' })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to submit leave application.'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setServerError(null)
          clearErrors()
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" data-tour="leave-apply-button" className="min-h-11">
          <Plus className="h-4 w-4 mr-1.5" /> Apply Leave
        </Button>
      </DialogTrigger>
      <DialogContent data-tour="leave-apply-dialog" className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Apply for Leave</DialogTitle></DialogHeader>
        <form
          onSubmit={handleSubmit(onSubmit, (errs) => {
            const msg = Object.values(errs)[0]?.message || 'Fill all fields before submitting.'
            toast({ title: 'Missing fields', description: msg, variant: 'destructive' })
          })}
          className="space-y-3"
        >
          {errorMsg && (
            <div
              id="apply-leave-error"
              role="alert"
              aria-live="polite"
              className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2.5 rounded-lg border border-destructive"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="apply-leave-type">Leave Type</Label>
              {selectedType && (
                <span className="text-xs text-muted-foreground font-medium tabular-nums">
                  {isUnpaid ? 'LOP / Unpaid' : `Available: ${available} day(s)`}
                </span>
              )}
            </div>
            <Controller name="leaveTypeId" control={control} render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={field.onChange}
                name="leaveTypeId"
              >
                <SelectTrigger
                  id="apply-leave-type"
                  autoFocus
                  aria-invalid={isSubmitted && errors.leaveTypeId ? true : undefined}
                  aria-describedby={errorMsg ? 'apply-leave-error' : undefined}
                  className="min-h-11 w-full"
                >
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  {leaveTypes.map((lt) => (
                    <SelectItem key={lt.id} value={lt.id}>
                      {lt.name} {lt.isUnpaid ? '(Unpaid)' : `(${lt.available ?? 0} available)`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="apply-leave-from">From</Label>
              <Input
                id="apply-leave-from"
                type="date"
                aria-invalid={isSubmitted && errors.startDate ? true : undefined}
                aria-describedby={errorMsg ? 'apply-leave-error' : undefined}
                className="min-h-11"
                {...register('startDate')}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="apply-leave-to">To</Label>
              <Input
                id="apply-leave-to"
                type="date"
                aria-invalid={isSubmitted && errors.endDate ? true : undefined}
                aria-describedby={errorMsg ? 'apply-leave-error' : undefined}
                className="min-h-11"
                {...register('endDate')}
              />
            </div>
          </div>
          {previewLoading && (
            <p className="text-xs text-muted-foreground flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Checking the working calendar…
            </p>
          )}
          {preview ? (
            <div data-tour="leave-preview-box" className="rounded-lg border border-border bg-muted/40 p-3 space-y-2" data-testid="leave-preview-summary">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" /> Leave calculation
              </p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs tabular-nums">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Working days</dt>
                  <dd className="font-medium">{preview.workingLeaveDays}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Weekly offs</dt>
                  <dd className="font-medium">{preview.weeklyOffDays}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Public holidays</dt>
                  <dd className="font-medium">{preview.publicHolidayDays}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Sandwich days</dt>
                  <dd className="font-medium">{preview.sandwichDays}</dd>
                </div>
                {preview.lopSandwichDays && Number(preview.lopSandwichDays) > 0 && (
                  <div className="flex justify-between gap-2 col-span-2">
                    <dt className="text-muted-foreground">LOP sandwich days</dt>
                    <dd className="font-medium text-warning">{preview.lopSandwichDays}</dd>
                  </div>
                )}
              </dl>
              {preview.breakdown && preview.breakdown.length > 0 && (
                <div className="border-t border-border pt-2 space-y-1">
                  <p className="text-[11px] font-medium text-muted-foreground">Date-wise breakdown</p>
                  <ul className="max-h-28 overflow-y-auto space-y-0.5 text-[11px] tabular-nums">
                    {preview.breakdown.map((b) => (
                      <li key={b.dateKey} className="flex items-center justify-between gap-2">
                        <span className="font-mono">{b.dateKey}</span>
                        <span className="truncate text-muted-foreground">
                          {b.status} · {b.reason.replaceAll('_', ' ').toLowerCase()}
                          {b.counted ? (b.chargeTarget === 'LOP' ? ' (LOP)' : ' (Deducted)') : ' (Exempt)'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex justify-between gap-2 border-t border-border pt-2 text-sm tabular-nums">
                <span className="font-medium">Total deductible</span>
                <span className="font-semibold" data-testid="leave-preview-total">
                  {preview.totalDeductibleDays} day(s)
                </span>
              </div>
              <div className="flex justify-between gap-2 text-xs tabular-nums">
                <span className="text-muted-foreground">Available balance</span>
                <span className="font-medium">{preview.availableBalance}</span>
              </div>
              <div className="flex justify-between gap-2 text-xs tabular-nums">
                <span className="text-muted-foreground">Remaining after this request</span>
                <span className={`font-medium ${preview.isOverdrawn ? 'text-destructive' : ''}`}>{preview.remainingBalance}</span>
              </div>
              {preview.unconfiguredSaturdays.length > 0 && (
                <p className="text-[11px] text-warning">
                  {preview.unconfiguredSaturdays.length} Saturday(s) in this range have no configured decision yet.
                </p>
              )}
            </div>
          ) : (
            requestedDays > 0 && (
              <div className="text-xs text-muted-foreground tabular-nums">
                Requested: <span className="font-semibold text-foreground tabular-nums">{requestedDays}</span> day(s)
              </div>
            )
          )}
          {noWorkingDay && (
            <div className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2 rounded border border-destructive">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>This range has no working days for your company calendar.</span>
            </div>
          )}
          {mixedBlocked && (
            <div className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2 rounded border border-destructive">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{preview?.mixedPolicyBlockReason || 'Mixed leave type sandwich policy is not configured.'}</span>
            </div>
          )}
          {isOverdrawn && (
            <div className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2 rounded border border-destructive">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                {preview
                  ? `Available ${preview.availableBalance} days, you requested ${preview.totalDeductibleDays}`
                  : `Available ${available} days, you requested ${requestedDays}`}
              </span>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="apply-leave-reason">Reason</Label>
            <Textarea
              id="apply-leave-reason"
              placeholder="Reason for leave"
              rows={3}
              aria-invalid={isSubmitted && errors.reason ? true : undefined}
              aria-describedby={errorMsg ? 'apply-leave-error' : undefined}
              {...register('reason')}
            />
          </div>
          <Button
            type="submit"
            disabled={isSubmitting || isOverdrawn || noWorkingDay || mixedBlocked}
            className="w-full min-h-11 disabled:opacity-50"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Submit Application
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
