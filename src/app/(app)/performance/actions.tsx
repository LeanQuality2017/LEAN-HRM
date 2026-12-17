'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus } from 'lucide-react'

const nonNegNumString = (msg: string) =>
  z.string().trim().min(1, msg).refine((v) => { const n = Number(v); return !Number.isNaN(n) && n >= 0 }, 'Amount cannot be negative')

const newReviewSchema = z.object({
  employeeId: z.string().trim().min(1, 'Employee is required.'),
  period: z.string().trim().min(1, 'Period is required.').max(120, 'Maximum 120 characters allowed'),
  goals: z.string().trim().min(1, 'Goals are required.').max(2000, 'Goals cannot exceed 2000 characters'),
})

const completeReviewSchema = z.object({
  rating: z.string().trim().min(1, 'Rating is required.').refine((v) => { const n = Number(v); return !Number.isNaN(n) && n >= 0 && n <= 5 }, 'Rating must be between 0 and 5'),
  comments: z.string().trim().max(2000, 'Text field cannot exceed 2000 characters'),
})

const newKpiSchema = z.object({
  employeeId: z.string().trim().min(1, 'Employee is required.'),
  title: z.string().trim().min(1, 'Title is required.').max(120, 'Title cannot exceed 120 characters'),
  target: nonNegNumString('Target is required.'),
  unit: z.string().trim().max(120, 'Maximum 120 characters allowed'),
  period: z.string().trim().min(1, 'Period is required.').max(120, 'Maximum 120 characters allowed'),
})

const updateKpiSchema = z.object({ achieved: nonNegNumString('Achieved value is required.') })

type NewReviewValues = z.infer<typeof newReviewSchema>
type CompleteReviewValues = z.infer<typeof completeReviewSchema>
type NewKpiValues = z.infer<typeof newKpiSchema>
type UpdateKpiValues = z.infer<typeof updateKpiSchema>

export function NewReviewButton({ employees }: { employees: { id: string; name: string; code: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<NewReviewValues>({
    resolver: zodResolver(newReviewSchema),
    defaultValues: { employeeId: '', period: '', goals: '' },
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: NewReviewValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to assign review'
        const matched = /^(employeeId|period|goals):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof NewReviewValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Review assigned' })
      setOpen(false)
      reset({ employeeId: '', period: '', goals: '' })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to assign review'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset({ employeeId: '', period: '', goals: '' }) }}>
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Assign Review</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New Performance Review</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, () => { toast({ title: 'All fields required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="review-employee">Employee</Label>
            <Controller name="employeeId" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="review-employee" name="employeeId" autoFocus className="min-h-11" aria-invalid={Boolean(errors.employeeId)}><SelectValue placeholder="Select employee" /></SelectTrigger>
                <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.code} · {e.name}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="review-period">Period</Label>
            <Input id="review-period" className="min-h-11" placeholder="e.g. 2026-Q4" aria-invalid={Boolean(errors.period)} {...register('period')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="review-goals">Goals</Label>
            <Textarea id="review-goals" rows={3} placeholder="Goals for this period..." aria-invalid={Boolean(errors.goals)} {...register('goals')} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Assign
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function CompleteReviewButton({ id }: { id: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<CompleteReviewValues>({
    resolver: zodResolver(completeReviewSchema),
    defaultValues: { rating: '4', comments: '' },
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: CompleteReviewValues) {
    setServerError(null)
    try {
      const res = await fetch(`/api/reviews?id=${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: Number(values.rating), comments: values.comments }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to complete review'
        const matched = /^(rating|comments):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof CompleteReviewValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Review completed' })
      setOpen(false)
      reset({ rating: '4', comments: '' })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to complete review'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset({ rating: '4', comments: '' }) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" className="min-h-11">Complete</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Complete Review</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: 'Validation error', description: Object.values(errs)[0]?.message || 'Please check the form.', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`complete-rating-${id}`}>Rating (1 to 5)</Label>
            <Input id={`complete-rating-${id}`} type="number" min="1" max="5" step="0.5" autoFocus className="min-h-11 tabular-nums" aria-invalid={Boolean(errors.rating)} {...register('rating')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`complete-comments-${id}`}>Comments</Label>
            <Textarea id={`complete-comments-${id}`} rows={3} aria-invalid={Boolean(errors.comments)} {...register('comments')} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="bg-success text-success-foreground hover:bg-success/90 min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Submit Review
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function NewKpiButton({ employees }: { employees: { id: string; name: string; code: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<NewKpiValues>({
    resolver: zodResolver(newKpiSchema),
    defaultValues: { employeeId: '', title: '', target: '100', unit: '%', period: '' },
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: NewKpiValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/kpis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to create KPI'
        const matched = /^(employeeId|title|target|unit|period):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof NewKpiValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'KPI created' })
      setOpen(false)
      reset({ employeeId: '', title: '', target: '100', unit: '%', period: '' })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create KPI'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset({ employeeId: '', title: '', target: '100', unit: '%', period: '' }) }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New KPI</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New KPI</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, () => { toast({ title: 'All fields required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="kpi-employee">Employee</Label>
            <Controller name="employeeId" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="kpi-employee" name="employeeId" autoFocus className="min-h-11" aria-invalid={Boolean(errors.employeeId)}><SelectValue placeholder="Select employee" /></SelectTrigger>
                <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.code} · {e.name}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5 sm:col-span-3"><Label htmlFor="kpi-title">Title</Label><Input id="kpi-title" className="min-h-11" placeholder="e.g. Sprint Velocity" aria-invalid={Boolean(errors.title)} {...register('title')} /></div>
            <div className="space-y-1.5"><Label htmlFor="kpi-target">Target</Label><Input id="kpi-target" type="number" className="min-h-11 tabular-nums" aria-invalid={Boolean(errors.target)} {...register('target')} /></div>
            <div className="space-y-1.5"><Label htmlFor="kpi-unit">Unit</Label><Input id="kpi-unit" className="min-h-11" aria-invalid={Boolean(errors.unit)} {...register('unit')} /></div>
            <div className="space-y-1.5"><Label htmlFor="kpi-period">Period</Label><Input id="kpi-period" className="min-h-11" placeholder="2026-Q4" aria-invalid={Boolean(errors.period)} {...register('period')} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create KPI
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function UpdateKpiButton({ id, achieved, target }: { id: string; achieved: number; target: number }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<UpdateKpiValues>({
    resolver: zodResolver(updateKpiSchema),
    defaultValues: { achieved: String(achieved) },
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: UpdateKpiValues) {
    setServerError(null)
    try {
      const res = await fetch(`/api/kpis?id=${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ achieved: Number(values.achieved) }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to update KPI'
        const matched = /^(achieved):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof UpdateKpiValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'KPI updated' })
      setOpen(false)
      reset({ achieved: String(values.achieved) })
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update KPI'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset({ achieved: String(achieved) }) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11 text-xs">Update</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Update KPI Achievement</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, (errs) => { toast({ title: 'Validation error', description: Object.values(errs)[0]?.message || 'Please check the form.', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`kpi-achieved-${id}`}>Achieved (target: {target})</Label>
            <Input id={`kpi-achieved-${id}`} type="number" autoFocus className="min-h-11 tabular-nums" aria-invalid={Boolean(errors.achieved)} {...register('achieved')} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
