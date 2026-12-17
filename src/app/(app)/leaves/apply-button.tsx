'use client'

import { useState } from 'react'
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
import { Plus, Loader2, AlertCircle } from 'lucide-react'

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

  const selectedType = leaveTypes.find((lt) => lt.id === leaveTypeId)
  const available = selectedType?.available ?? 0
  const isUnpaid = selectedType?.isUnpaid ?? false

  let requestedDays = 0
  if (startDate && endDate) {
    const s = new Date(startDate)
    const e = new Date(endDate)
    s.setHours(0, 0, 0, 0)
    e.setHours(0, 0, 0, 0)
    if (e >= s) {
      requestedDays = Math.round((e.getTime() - s.getTime()) / 86400000) + 1
    }
  }

  const isOverdrawn = Boolean(!isUnpaid && leaveTypeId && requestedDays > available)

  async function onSubmit(values: ApplyLeaveValues) {
    setServerError(null)
    if (isOverdrawn) {
      const msg = `Available ${available} days, you requested ${requestedDays}`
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
        <Button type="button" className="min-h-11">
          <Plus className="h-4 w-4 mr-1.5" /> Apply Leave
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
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
          {requestedDays > 0 && (
            <div className="text-xs text-muted-foreground tabular-nums">
              Requested: <span className="font-semibold text-foreground tabular-nums">{requestedDays}</span> day(s)
            </div>
          )}
          {isOverdrawn && (
            <div className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2 rounded border border-destructive">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span className="tabular-nums">Available {available} days, you requested {requestedDays}</span>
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
            disabled={isSubmitting || isOverdrawn}
            className="w-full min-h-11 disabled:opacity-50"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Submit Application
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
