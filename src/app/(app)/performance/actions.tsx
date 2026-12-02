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

export function NewReviewButton({ employees }: { employees: { id: string; name: string; code: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ employeeId: '', period: '', goals: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.employeeId || !form.period.trim() || !form.goals.trim()) {
      setError('Employee, period, and goals are required.')
      return toast({ title: 'All fields required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to assign review'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Review assigned' })
    setOpen(false)
    setForm({ employeeId: '', period: '', goals: '' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Assign Review</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New Performance Review</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="review-employee">Employee</Label>
            <Select value={form.employeeId} onValueChange={(v) => setForm({ ...form, employeeId: v })}>
              <SelectTrigger id="review-employee" name="employeeId" autoFocus className="min-h-11"><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.code} · {e.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="review-period">Period</Label>
            <Input id="review-period" name="period" className="min-h-11" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} placeholder="e.g. 2026-Q4" aria-invalid={Boolean(error && !form.period.trim())} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="review-goals">Goals</Label>
            <Textarea id="review-goals" name="goals" value={form.goals} onChange={(e) => setForm({ ...form, goals: e.target.value })} rows={3} placeholder="Goals for this period..." aria-invalid={Boolean(error && !form.goals.trim())} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Assign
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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ rating: '4', comments: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const res = await fetch(`/api/reviews?id=${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: Number(form.rating), comments: form.comments }),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to complete review'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Review completed' })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" className="min-h-11 bg-emerald-600 hover:bg-emerald-700 text-white">Complete</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Complete Review</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`complete-rating-${id}`}>Rating (1 to 5)</Label>
            <Input id={`complete-rating-${id}`} name="rating" type="number" min="1" max="5" step="0.5" autoFocus className="min-h-11 tabular-nums" value={form.rating} onChange={(e) => setForm({ ...form, rating: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`complete-comments-${id}`}>Comments</Label>
            <Textarea id={`complete-comments-${id}`} name="comments" value={form.comments} onChange={(e) => setForm({ ...form, comments: e.target.value })} rows={3} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-emerald-600 hover:bg-emerald-700 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Submit Review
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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ employeeId: '', title: '', target: '100', unit: '%', period: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.employeeId || !form.title.trim() || !form.period.trim()) {
      setError('Employee, title, and period are required.')
      return toast({ title: 'All fields required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/kpis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to create KPI'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'KPI created' })
    setOpen(false)
    setForm({ employeeId: '', title: '', target: '100', unit: '%', period: '' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New KPI</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New KPI</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="kpi-employee">Employee</Label>
            <Select value={form.employeeId} onValueChange={(v) => setForm({ ...form, employeeId: v })}>
              <SelectTrigger id="kpi-employee" name="employeeId" autoFocus className="min-h-11"><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.code} · {e.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5 sm:col-span-3"><Label htmlFor="kpi-title">Title</Label><Input id="kpi-title" name="title" className="min-h-11" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Sprint Velocity" aria-invalid={Boolean(error && !form.title.trim())} /></div>
            <div className="space-y-1.5"><Label htmlFor="kpi-target">Target</Label><Input id="kpi-target" name="target" type="number" className="min-h-11 tabular-nums" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="kpi-unit">Unit</Label><Input id="kpi-unit" name="unit" className="min-h-11" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="kpi-period">Period</Label><Input id="kpi-period" name="period" className="min-h-11" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} placeholder="2026-Q4" aria-invalid={Boolean(error && !form.period.trim())} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create KPI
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
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [value, setValue] = useState(String(achieved))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const res = await fetch(`/api/kpis?id=${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ achieved: Number(value) }) })
    const json = await res.json().catch(() => ({}))
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to update KPI'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'KPI updated' })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11 text-xs">Update</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Update KPI Achievement</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`kpi-achieved-${id}`}>Achieved (target: {target})</Label>
            <Input id={`kpi-achieved-${id}`} name="achieved" type="number" autoFocus className="min-h-11 tabular-nums" value={value} onChange={(e) => setValue(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
