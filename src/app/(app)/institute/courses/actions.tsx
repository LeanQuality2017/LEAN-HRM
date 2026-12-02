'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus } from 'lucide-react'
import { BATCH_STATUSES } from '@/lib/constants'

export function NewCourseButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', code: '', durationWeeks: '8', fee: '', description: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.name || !form.code) {
      setError('Name and code are required')
      return toast({ title: 'Name and code required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/courses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to create course'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Course created' })
    setOpen(false)
    setForm({ name: '', code: '', durationWeeks: '8', fee: '', description: '' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild><Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Course</Button></DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>New Course</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="course-name">Name *</Label>
              <Input id="course-name" name="name" autoFocus className="min-h-11" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-code">Code *</Label>
              <Input id="course-code" name="code" className="min-h-11 font-mono" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="course-duration">Duration (weeks)</Label>
              <Input id="course-duration" name="durationWeeks" type="number" className="min-h-11" value={form.durationWeeks} onChange={(e) => setForm({ ...form, durationWeeks: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-fee">Course Fee (₹)</Label>
              <Input id="course-fee" name="fee" inputMode="decimal" className="min-h-11" value={form.fee} onChange={(e) => setForm({ ...form, fee: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-description">Description</Label>
            <Textarea id="course-description" name="description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Course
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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ courseId: '', name: '', startDate: '', endDate: '', capacity: '30', status: 'UPCOMING' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.courseId || !form.name || !form.startDate) {
      setError('Course, name and start date are required')
      return toast({ title: 'Course, name & start date required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/batches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, endDate: form.endDate || null }) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to create batch'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Batch created' })
    setOpen(false)
    setForm({ courseId: '', name: '', startDate: '', endDate: '', capacity: '30', status: 'UPCOMING' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild><Button type="button" variant="outline" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Batch</Button></DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>New Batch</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="batch-course">Course</Label>
            <Select value={form.courseId} onValueChange={(v) => setForm({ ...form, courseId: v })}>
              <SelectTrigger id="batch-course" name="courseId" autoFocus className="min-h-11"><SelectValue placeholder="Select course" /></SelectTrigger>
              <SelectContent>{courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="batch-name">Batch Name</Label>
            <Input id="batch-name" name="name" className="min-h-11" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="PYFS-2026-Morning" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="batch-start">Start Date</Label>
              <Input id="batch-start" name="startDate" type="date" className="min-h-11" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="batch-end">End Date</Label>
              <Input id="batch-end" name="endDate" type="date" className="min-h-11" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="batch-capacity">Capacity</Label>
              <Input id="batch-capacity" name="capacity" type="number" className="min-h-11" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="batch-status">Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger id="batch-status" name="status" className="min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{BATCH_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Batch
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
