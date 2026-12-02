'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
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

export function RecordFeeButton({ students, courses }: { students: StudentOption[]; courses: CourseOption[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    studentId: '',
    courseId: '',
    amount: '',
    method: 'CASH',
    note: '',
    reference: '',
    chequeNo: '',
    chequeBank: '',
    chequeDate: '',
  })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.studentId || !form.courseId || !form.amount) {
      const msg = 'Student, course and amount are required'
      setError(msg)
      return toast({ title: msg, variant: 'destructive' })
    }
    setLoading(true)
    const payload: Record<string, string> = {
      studentId: form.studentId,
      courseId: form.courseId,
      amount: form.amount,
      method: form.method,
      note: form.note,
      idempotencyKey: newIdempotencyKey(),
    }
    if (form.method === 'UPI' || form.method === 'BANK_TRANSFER') payload.reference = form.reference
    if (form.method === 'CHEQUE') {
      payload.chequeNo = form.chequeNo
      payload.chequeBank = form.chequeBank
      payload.chequeDate = form.chequeDate
    }
    const res = await fetch('/api/fees', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to record payment'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Payment recorded', description: `Receipt ${json.data.receiptNo || json.data.invoiceNo}` })
    setOpen(false)
    setForm({ studentId: '', courseId: '', amount: '', method: 'CASH', note: '', reference: '', chequeNo: '', chequeBank: '', chequeDate: '' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Record Payment</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record Fee Payment</DialogTitle>
          <DialogDescription>Create a receipt against a student and course. Cheque payments stay pending until cleared.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="fee-student">Student</Label>
            <Select value={form.studentId} onValueChange={(v) => setForm({ ...form, studentId: v })}>
              <SelectTrigger id="fee-student" name="studentId" className="min-h-11"><SelectValue placeholder="Select student" /></SelectTrigger>
              <SelectContent>{students.map((s) => <SelectItem key={s.id} value={s.id}>{s.code} · {s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fee-course">Course</Label>
            <Select value={form.courseId} onValueChange={(v) => setForm({ ...form, courseId: v })}>
              <SelectTrigger id="fee-course" name="courseId" className="min-h-11"><SelectValue placeholder="Select course" /></SelectTrigger>
              <SelectContent>{courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.code} · {c.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="fee-amount">Amount (₹)</Label>
              <Input id="fee-amount" name="amount" inputMode="decimal" className="min-h-11" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fee-method">Method</Label>
              <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })}>
                <SelectTrigger id="fee-method" name="method" className="min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{FEE_PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {(form.method === 'UPI' || form.method === 'BANK_TRANSFER') && (
            <div className="space-y-1.5">
              <Label htmlFor="fee-reference">Reference</Label>
              <Input id="fee-reference" name="reference" className="min-h-11" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
            </div>
          )}
          {form.method === 'CHEQUE' && (
            <div className="grid grid-cols-1 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="fee-cheque-no">Cheque number</Label>
                <Input id="fee-cheque-no" name="chequeNo" className="min-h-11" value={form.chequeNo} onChange={(e) => setForm({ ...form, chequeNo: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fee-cheque-bank">Bank</Label>
                <Input id="fee-cheque-bank" name="chequeBank" className="min-h-11" value={form.chequeBank} onChange={(e) => setForm({ ...form, chequeBank: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fee-cheque-date">Cheque date</Label>
                <Input id="fee-cheque-date" name="chequeDate" type="date" className="min-h-11" value={form.chequeDate} onChange={(e) => setForm({ ...form, chequeDate: e.target.value })} />
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="fee-note">Note</Label>
            <Input id="fee-note" name="note" className="min-h-11" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Installment 1 / Full payment" />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Record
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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ amount: maxAmount, method: 'CASH', reason: '', reference: '', chequeNo: '', chequeBank: '', chequeDate: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (form.reason.trim().length < FEE_REASON_MIN) {
      const msg = `Reason must be at least ${FEE_REASON_MIN} characters`
      setError(msg)
      return toast({ title: msg, variant: 'destructive' })
    }
    setLoading(true)
    const payload: Record<string, string> = {
      paymentId,
      amount: form.amount,
      method: form.method,
      reason: form.reason,
      idempotencyKey: newIdempotencyKey(),
    }
    if (form.method === 'UPI' || form.method === 'BANK_TRANSFER') payload.reference = form.reference
    if (form.method === 'CHEQUE') {
      payload.chequeNo = form.chequeNo
      payload.chequeBank = form.chequeBank
      payload.chequeDate = form.chequeDate
    }
    const res = await fetch('/api/fees/refund', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to record refund'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Refund recorded', description: `Receipt ${json.data.receiptNo || json.data.invoiceNo}` })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11">Refund</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record refund</DialogTitle>
          <DialogDescription>Refundable balance {maxAmount}. Voiding a refund later restores this balance.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`refund-amount-${paymentId}`}>Amount (₹)</Label>
            <Input id={`refund-amount-${paymentId}`} name="amount" inputMode="decimal" className="min-h-11" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`refund-method-${paymentId}`}>Method</Label>
            <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })}>
              <SelectTrigger id={`refund-method-${paymentId}`} name="method" className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>{FEE_PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {(form.method === 'UPI' || form.method === 'BANK_TRANSFER') && (
            <div className="space-y-1.5">
              <Label htmlFor={`refund-ref-${paymentId}`}>Reference</Label>
              <Input id={`refund-ref-${paymentId}`} name="reference" className="min-h-11" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
            </div>
          )}
          {form.method === 'CHEQUE' && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor={`refund-cheque-no-${paymentId}`}>Cheque number</Label>
                <Input id={`refund-cheque-no-${paymentId}`} name="chequeNo" className="min-h-11" value={form.chequeNo} onChange={(e) => setForm({ ...form, chequeNo: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`refund-cheque-bank-${paymentId}`}>Bank</Label>
                <Input id={`refund-cheque-bank-${paymentId}`} name="chequeBank" className="min-h-11" value={form.chequeBank} onChange={(e) => setForm({ ...form, chequeBank: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`refund-cheque-date-${paymentId}`}>Cheque date</Label>
                <Input id={`refund-cheque-date-${paymentId}`} name="chequeDate" type="date" className="min-h-11" value={form.chequeDate} onChange={(e) => setForm({ ...form, chequeDate: e.target.value })} />
              </div>
            </>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`refund-reason-${paymentId}`}>Reason</Label>
            <Input id={`refund-reason-${paymentId}`} name="reason" className="min-h-11" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            <p className="text-xs text-muted-foreground tabular-nums">
              {form.reason.trim().length}/{FEE_REASON_MIN} characters
              {form.reason.trim().length < FEE_REASON_MIN ? ` · Reason must be at least ${FEE_REASON_MIN} characters` : ''}
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading || form.reason.trim().length < FEE_REASON_MIN} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Record refund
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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reason, setReason] = useState('')

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (reason.trim().length < FEE_REASON_MIN) {
      const msg = `Reason must be at least ${FEE_REASON_MIN} characters`
      setError(msg)
      return toast({ title: msg, variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch(`/api/fees/${paymentId}/void`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to void record'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Record voided' })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="destructive" className="min-h-11">Void</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Void fee record</DialogTitle>
          <DialogDescription>Voiding a refund restores refundable balance. This cannot be undone.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`void-reason-${paymentId}`}>Reason</Label>
            <Input id={`void-reason-${paymentId}`} name="reason" className="min-h-11" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            <p className="text-xs text-muted-foreground tabular-nums">
              {reason.trim().length}/{FEE_REASON_MIN} characters
              {reason.trim().length < FEE_REASON_MIN ? ` · Reason must be at least ${FEE_REASON_MIN} characters` : ''}
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading || reason.trim().length < FEE_REASON_MIN} variant="destructive" className="min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Void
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
      <Button type="button" size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white min-h-11" disabled={loading !== null} onClick={() => run('CLEAR')}>
        {loading === 'CLEAR' && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Clear
      </Button>
      <Button type="button" size="sm" variant="destructive" className="min-h-11" disabled={loading !== null} onClick={() => run('BOUNCE')}>
        {loading === 'BOUNCE' && <Loader2 className="h-4 w-4 animate-spin mr-1" />} Bounce
      </Button>
    </>
  )
}
