'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus } from 'lucide-react'
import { FEE_PAYMENT_METHODS, FEE_REASON_MIN } from '@/lib/constants'

type StudentOption = { id: string; name: string; code: string }
type CourseOption = { id: string; name: string; code: string; fee: string }

function newIdempotencyKey() {
  return crypto.randomUUID()
}

const recordFeeSchema = z.object({
  studentId: z.string().trim().min(1, 'Student, course and amount are required'),
  courseId: z.string().trim().min(1, 'Student, course and amount are required'),
  amount: z.string().trim().min(1, 'Student, course and amount are required'),
  method: z.string().trim().min(1),
  note: z.string().trim(),
  reference: z.string().trim(),
  chequeNo: z.string().trim(),
  chequeBank: z.string().trim(),
  chequeDate: z.string().trim(),
})

const refundFeeSchema = z.object({
  amount: z.string().trim().min(1, 'Amount is required'),
  method: z.string().trim().min(1),
  reason: z.string().trim().min(FEE_REASON_MIN, `Reason must be at least ${FEE_REASON_MIN} characters`),
  reference: z.string().trim(),
  chequeNo: z.string().trim(),
  chequeBank: z.string().trim(),
  chequeDate: z.string().trim(),
})

const voidFeeSchema = z.object({
  reason: z.string().trim().min(FEE_REASON_MIN, `Reason must be at least ${FEE_REASON_MIN} characters`),
})

type RecordFeeValues = z.infer<typeof recordFeeSchema>
type RefundFeeValues = z.infer<typeof refundFeeSchema>
type VoidFeeValues = z.infer<typeof voidFeeSchema>

export function RecordFeeButton({ students, courses }: { students: StudentOption[]; courses: CourseOption[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const defaultValues: RecordFeeValues = { studentId: '', courseId: '', amount: '', method: 'CASH', note: '', reference: '', chequeNo: '', chequeBank: '', chequeDate: '' }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<RecordFeeValues>({
    resolver: zodResolver(recordFeeSchema),
    defaultValues,
  })
  const method = useWatch({ control, name: 'method' })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: RecordFeeValues) {
    setServerError(null)
    try {
      const payload: Record<string, string> = {
        studentId: values.studentId,
        courseId: values.courseId,
        amount: values.amount,
        method: values.method,
        note: values.note,
        idempotencyKey: newIdempotencyKey(),
      }
      if (values.method === 'UPI' || values.method === 'BANK_TRANSFER') payload.reference = values.reference
      if (values.method === 'CHEQUE') {
        payload.chequeNo = values.chequeNo
        payload.chequeBank = values.chequeBank
        payload.chequeDate = values.chequeDate
      }
      const res = await fetch('/api/fees', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to record payment'
        const matched = /^(studentId|courseId|amount|method|note|reference|chequeNo|chequeBank|chequeDate):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof RecordFeeValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Payment recorded', description: `Receipt ${json.data.receiptNo || json.data.invoiceNo}` })
      setOpen(false)
      reset(defaultValues)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to record payment'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset(defaultValues) }}>
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Record Payment</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record Fee Payment</DialogTitle>
          <DialogDescription>Create a receipt against a student and course. Cheque payments stay pending until cleared.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: Object.values(errs)[0]?.message || 'Student, course and amount are required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="fee-student">Student</Label>
            <Controller name="studentId" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="fee-student" name="studentId" className="min-h-11" aria-invalid={Boolean(errors.studentId)}><SelectValue placeholder="Select student" /></SelectTrigger>
                <SelectContent>{students.map((s) => <SelectItem key={s.id} value={s.id}>{s.code} · {s.name}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fee-course">Course</Label>
            <Controller name="courseId" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="fee-course" name="courseId" className="min-h-11" aria-invalid={Boolean(errors.courseId)}><SelectValue placeholder="Select course" /></SelectTrigger>
                <SelectContent>{courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.code} · {c.name}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="fee-amount">Amount (₹)</Label>
              <Input id="fee-amount" inputMode="decimal" className="min-h-11" autoFocus aria-invalid={Boolean(errors.amount)} {...register('amount')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fee-method">Method</Label>
              <Controller name="method" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="fee-method" name="method" className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>{FEE_PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                </Select>
              )} />
            </div>
          </div>
          {(method === 'UPI' || method === 'BANK_TRANSFER') && (
            <div className="space-y-1.5">
              <Label htmlFor="fee-reference">Reference</Label>
              <Input id="fee-reference" className="min-h-11" {...register('reference')} />
            </div>
          )}
          {method === 'CHEQUE' && (
            <div className="grid grid-cols-1 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="fee-cheque-no">Cheque number</Label>
                <Input id="fee-cheque-no" className="min-h-11" {...register('chequeNo')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fee-cheque-bank">Bank</Label>
                <Input id="fee-cheque-bank" className="min-h-11" {...register('chequeBank')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fee-cheque-date">Cheque date</Label>
                <Input id="fee-cheque-date" type="date" className="min-h-11" {...register('chequeDate')} />
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="fee-note">Note</Label>
            <Input id="fee-note" className="min-h-11" placeholder="Installment 1 / Full payment" {...register('note')} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Record
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function RefundButton({ paymentId, maxAmount }: { paymentId: string; maxAmount: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const initialValues: RefundFeeValues = { amount: maxAmount, method: 'CASH', reason: '', reference: '', chequeNo: '', chequeBank: '', chequeDate: '' }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<RefundFeeValues>({
    resolver: zodResolver(refundFeeSchema),
    defaultValues: initialValues,
  })
  const [method, reason] = useWatch({ control, name: ['method', 'reason'] })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: RefundFeeValues) {
    setServerError(null)
    try {
      const payload: Record<string, string> = {
        paymentId,
        amount: values.amount,
        method: values.method,
        reason: values.reason,
        idempotencyKey: newIdempotencyKey(),
      }
      if (values.method === 'UPI' || values.method === 'BANK_TRANSFER') payload.reference = values.reference
      if (values.method === 'CHEQUE') {
        payload.chequeNo = values.chequeNo
        payload.chequeBank = values.chequeBank
        payload.chequeDate = values.chequeDate
      }
      const res = await fetch('/api/fees/refund', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to record refund'
        const matched = /^(amount|method|reason|reference|chequeNo|chequeBank|chequeDate):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof RefundFeeValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Refund recorded', description: `Receipt ${json.data.receiptNo || json.data.invoiceNo}` })
      setOpen(false)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to record refund'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (next) reset(initialValues) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11">Refund</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record refund</DialogTitle>
          <DialogDescription>Refundable balance {maxAmount}. Voiding a refund later restores this balance.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: Object.values(errs)[0]?.message || 'Check refund details', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`refund-amount-${paymentId}`}>Amount (₹)</Label>
            <Input id={`refund-amount-${paymentId}`} inputMode="decimal" className="min-h-11" autoFocus aria-invalid={Boolean(errors.amount)} {...register('amount')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`refund-method-${paymentId}`}>Method</Label>
            <Controller name="method" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id={`refund-method-${paymentId}`} name="method" className="min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{FEE_PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          {(method === 'UPI' || method === 'BANK_TRANSFER') && (
            <div className="space-y-1.5">
              <Label htmlFor={`refund-ref-${paymentId}`}>Reference</Label>
              <Input id={`refund-ref-${paymentId}`} className="min-h-11" {...register('reference')} />
            </div>
          )}
          {method === 'CHEQUE' && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor={`refund-cheque-no-${paymentId}`}>Cheque number</Label>
                <Input id={`refund-cheque-no-${paymentId}`} className="min-h-11" {...register('chequeNo')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`refund-cheque-bank-${paymentId}`}>Bank</Label>
                <Input id={`refund-cheque-bank-${paymentId}`} className="min-h-11" {...register('chequeBank')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`refund-cheque-date-${paymentId}`}>Cheque date</Label>
                <Input id={`refund-cheque-date-${paymentId}`} type="date" className="min-h-11" {...register('chequeDate')} />
              </div>
            </>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`refund-reason-${paymentId}`}>Reason</Label>
            <Input id={`refund-reason-${paymentId}`} className="min-h-11" aria-invalid={Boolean(errors.reason)} {...register('reason')} />
            <p className="text-xs text-muted-foreground tabular-nums">
              {reason.trim().length}/{FEE_REASON_MIN} characters
              {reason.trim().length < FEE_REASON_MIN ? ` · Reason must be at least ${FEE_REASON_MIN} characters` : ''}
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting || reason.trim().length < FEE_REASON_MIN} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Record refund
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function VoidButton({ paymentId }: { paymentId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<VoidFeeValues>({
    resolver: zodResolver(voidFeeSchema),
    defaultValues: { reason: '' },
  })
  const reason = useWatch({ control, name: 'reason' })
  const alertMessage = errors.reason?.message || serverError

  async function onSubmit(values: VoidFeeValues) {
    setServerError(null)
    try {
      const res = await fetch(`/api/fees/${paymentId}/void`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: values.reason }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to void record'
        const matched = /^(reason):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof VoidFeeValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Record voided' })
      setOpen(false)
      reset({ reason: '' })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to void record'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset({ reason: '' }) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="destructive" className="min-h-11">Void</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Void fee record</DialogTitle>
          <DialogDescription>Voiding a refund restores refundable balance. This cannot be undone.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: errs.reason?.message || 'Reason required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`void-reason-${paymentId}`}>Reason</Label>
            <Input id={`void-reason-${paymentId}`} className="min-h-11" autoFocus aria-invalid={Boolean(errors.reason)} {...register('reason')} />
            <p className="text-xs text-muted-foreground tabular-nums">
              {reason.trim().length}/{FEE_REASON_MIN} characters
              {reason.trim().length < FEE_REASON_MIN ? ` · Reason must be at least ${FEE_REASON_MIN} characters` : ''}
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting || reason.trim().length < FEE_REASON_MIN} variant="destructive" className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Void
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ChequeActions({ paymentId }: { paymentId: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState<'CLEAR' | 'BOUNCE' | null>(null)

  async function run(action: 'CLEAR' | 'BOUNCE') {
    setLoading(action)
    const res = await fetch(`/api/fees/${paymentId}/cheque`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    })
    const json = await res.json()
    setLoading(null)
    if (!res.ok) return toast({ title: 'Error', description: json.error, variant: 'destructive' })
    toast({ title: action === 'CLEAR' ? 'Cheque cleared' : 'Cheque bounced' })
    router.refresh()
  }

  return (
    <>
      <Button type="button" size="sm" className="bg-success text-success-foreground hover:bg-success/90 min-h-11" disabled={loading !== null} onClick={() => run('CLEAR')}>
        {loading === 'CLEAR' && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Clear
      </Button>
      <Button type="button" size="sm" variant="destructive" className="min-h-11" disabled={loading !== null} onClick={() => run('BOUNCE')}>
        {loading === 'BOUNCE' && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Bounce
      </Button>
    </>
  )
}
