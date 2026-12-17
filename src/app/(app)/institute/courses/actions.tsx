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
import { BATCH_STATUSES } from '@/lib/constants'

const newCourseSchema = z.object({
  name: z.string().trim().min(1, 'Name and code are required').max(120),
  code: z.string().trim().min(1, 'Name and code are required').max(120),
  durationWeeks: z.string().trim(),
  fee: z.string().trim(),
  description: z.string().trim().max(2000),
})

const newBatchSchema = z.object({
  courseId: z.string().trim().min(1, 'Course, name and start date are required'),
  name: z.string().trim().min(1, 'Course, name and start date are required').max(120),
  startDate: z.string().trim().min(1, 'Course, name and start date are required'),
  endDate: z.string().trim(),
  capacity: z.string().trim(),
  status: z.string().trim().min(1),
})

type NewCourseValues = z.infer<typeof newCourseSchema>
type NewBatchValues = z.infer<typeof newBatchSchema>

export function NewCourseButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const defaultValues: NewCourseValues = { name: '', code: '', durationWeeks: '8', fee: '', description: '' }
  const { register, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<NewCourseValues>({
    resolver: zodResolver(newCourseSchema),
    defaultValues,
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: NewCourseValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/courses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to create course'
        const matched = /^(name|code|durationWeeks|fee|description):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof NewCourseValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Course created' })
      setOpen(false)
      reset(defaultValues)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create course'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset(defaultValues) }}>
      <DialogTrigger asChild><Button type="button" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Course</Button></DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>New Course</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, () => { toast({ title: 'Name and code required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="course-name">Name *</Label>
              <Input id="course-name" autoFocus className="min-h-11" aria-invalid={Boolean(errors.name)} {...register('name')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-code">Code *</Label>
              <Input id="course-code" className="min-h-11 font-mono" aria-invalid={Boolean(errors.code)} {...register('code', { onChange: (e: React.ChangeEvent<HTMLInputElement>) => { e.target.value = e.target.value.toUpperCase() } })} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="course-duration">Duration (weeks)</Label>
              <Input id="course-duration" type="number" className="min-h-11" {...register('durationWeeks')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-fee">Course Fee (₹)</Label>
              <Input id="course-fee" inputMode="decimal" className="min-h-11" {...register('fee')} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-description">Description</Label>
            <Textarea id="course-description" rows={2} {...register('description')} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Course
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function NewBatchButton({ courses }: { courses: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const defaultValues: NewBatchValues = { courseId: '', name: '', startDate: '', endDate: '', capacity: '30', status: 'UPCOMING' }
  const { register, control, handleSubmit, reset, setError, clearErrors, formState: { errors, isSubmitting } } = useForm<NewBatchValues>({
    resolver: zodResolver(newBatchSchema),
    defaultValues,
  })
  const alertMessage = Object.values(errors)[0]?.message || serverError

  async function onSubmit(values: NewBatchValues) {
    setServerError(null)
    try {
      const res = await fetch('/api/batches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...values, endDate: values.endDate || null }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to create batch'
        const matched = /^(courseId|name|startDate|endDate|capacity|status):\s*(.+)$/i.exec(msg)
        if (matched) setError(matched[1] as keyof NewBatchValues, { message: matched[2] })
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: 'Batch created' })
      setOpen(false)
      reset(defaultValues)
      router.refresh()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create batch'
      setServerError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setServerError(null); clearErrors(); if (!next) reset(defaultValues) }}>
      <DialogTrigger asChild><Button type="button" variant="outline" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Batch</Button></DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>New Batch</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, () => { toast({ title: 'Course, name & start date required', variant: 'destructive' }) })}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="batch-course">Course</Label>
            <Controller name="courseId" control={control} render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="batch-course" name="courseId" autoFocus className="min-h-11" aria-invalid={Boolean(errors.courseId)}><SelectValue placeholder="Select course" /></SelectTrigger>
                <SelectContent>{courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            )} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="batch-name">Batch Name</Label>
            <Input id="batch-name" className="min-h-11" placeholder="PYFS-2026-Morning" aria-invalid={Boolean(errors.name)} {...register('name')} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="batch-start">Start Date</Label>
              <Input id="batch-start" type="date" className="min-h-11" aria-invalid={Boolean(errors.startDate)} {...register('startDate')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="batch-end">End Date</Label>
              <Input id="batch-end" type="date" className="min-h-11" {...register('endDate')} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="batch-capacity">Capacity</Label>
              <Input id="batch-capacity" type="number" className="min-h-11" {...register('capacity')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="batch-status">Status</Label>
              <Controller name="status" control={control} render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="batch-status" name="status" className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>{BATCH_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                </Select>
              )} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)} disabled={isSubmitting}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Batch
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function BatchStatusSelect({ id, status }: { id: string; status: string }) {
  const router = useRouter()
  async function change(next: string) {
    const res = await fetch(`/api/batches?id=${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: next }) })
    if (!res.ok) return toast({ title: 'Error', variant: 'destructive' })
    toast({ title: `Batch status updated to ${next}` })
    router.refresh()
  }
  return (
    <select aria-label="Batch status" value={status} onChange={(e) => change(e.target.value)} className="min-h-11 rounded-md border border-input bg-background px-2 text-xs">
      {BATCH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
    </select>
  )
}
