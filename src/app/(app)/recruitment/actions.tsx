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

export function NewJobButton({ companies }: { companies: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ companyId: '', title: '', department: '', openings: '1', description: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.companyId || !form.title.trim()) {
      setError('Company and job title are required.')
      return toast({ title: 'Company & title required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to create job opening'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Job opening created' })
    setOpen(false)
    setForm({ companyId: '', title: '', department: '', openings: '1', description: '' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Job</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New Job Opening</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="job-company">Company</Label>
            <Select value={form.companyId} onValueChange={(v) => setForm({ ...form, companyId: v })}>
              <SelectTrigger id="job-company" name="companyId" autoFocus className="min-h-11"><SelectValue placeholder="Select company" /></SelectTrigger>
              <SelectContent>{companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="job-title">Job Title</Label>
            <Input id="job-title" name="title" className="min-h-11" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Senior React Developer" aria-invalid={Boolean(error && !form.title.trim())} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="job-department">Department</Label>
              <Input id="job-department" name="department" className="min-h-11" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="job-openings">Openings</Label>
              <Input id="job-openings" name="openings" type="number" min="1" className="min-h-11 tabular-nums" value={form.openings} onChange={(e) => setForm({ ...form, openings: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="job-description">Description</Label>
            <Textarea id="job-description" name="description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Opening
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function AddCandidateButton({ jobs }: { jobs: { id: string; title: string; companyCode: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ jobOpeningId: '', name: '', email: '', phone: '', experience: '0', resumeNote: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.jobOpeningId || !form.name.trim() || !form.email.trim()) {
      setError('Job, name, and email are required.')
      return toast({ title: 'Job, name & email required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to add candidate'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Candidate added to pipeline' })
    setOpen(false)
    setForm({ jobOpeningId: '', name: '', email: '', phone: '', experience: '0', resumeNote: '' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Add Candidate</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Add Candidate</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="cand-job">Applying for</Label>
            <Select value={form.jobOpeningId} onValueChange={(v) => setForm({ ...form, jobOpeningId: v })}>
              <SelectTrigger id="cand-job" name="jobOpeningId" autoFocus className="min-h-11"><SelectValue placeholder="Select job" /></SelectTrigger>
              <SelectContent>
                {jobs.map((j) => <SelectItem key={j.id} value={j.id}>{j.companyCode} · {j.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="cand-name">Name</Label><Input id="cand-name" name="name" className="min-h-11" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-invalid={Boolean(error && !form.name.trim())} /></div>
            <div className="space-y-1.5"><Label htmlFor="cand-exp">Experience (yrs)</Label><Input id="cand-exp" name="experience" type="number" step="0.5" className="min-h-11 tabular-nums" value={form.experience} onChange={(e) => setForm({ ...form, experience: e.target.value })} /></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="cand-email">Email</Label><Input id="cand-email" name="email" type="email" className="min-h-11" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} aria-invalid={Boolean(error && !form.email.trim())} /></div>
            <div className="space-y-1.5"><Label htmlFor="cand-phone">Phone</Label><Input id="cand-phone" name="phone" className="min-h-11" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cand-summary">Resume Summary</Label>
            <Textarea id="cand-summary" name="resumeNote" value={form.resumeNote} onChange={(e) => setForm({ ...form, resumeNote: e.target.value })} rows={2} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Add to Pipeline
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const STAGES = ['NEW', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED']

export function CandidateStageSelect({ id, status }: { id: string; status: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [value, setValue] = useState(status)

  async function change(next: string) {
    setValue(next)
    setLoading(true)
    const res = await fetch(`/api/applications?id=${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: next }) })
    setLoading(false)
    if (!res.ok) { setValue(status); return toast({ title: 'Error', variant: 'destructive' }) }
    toast({ title: `Candidate moved to ${next}` })
    router.refresh()
  }

  return (
    <select
      aria-label="Candidate stage"
      value={value}
      disabled={loading}
      onChange={(e) => change(e.target.value)}
      className="min-h-11 rounded-md border border-input bg-background px-2 text-xs font-medium"
    >
      {STAGES.map((s) => <option key={s} value={s}>{s}</option>)}
    </select>
  )
}

export function JobStatusToggle({ id, status }: { id: string; status: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  async function toggle() {
    setLoading(true)
    const next = status === 'OPEN' ? 'CLOSED' : 'OPEN'
    const res = await fetch(`/api/jobs?id=${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: next }) })
    setLoading(false)
    if (!res.ok) return toast({ title: 'Error', variant: 'destructive' })
    toast({ title: `Job ${next === 'OPEN' ? 'reopened' : 'closed'}` })
    router.refresh()
  }
  return (
    <Button type="button" size="sm" variant="outline" className="min-h-11 text-xs" disabled={loading} onClick={toggle}>
      {status === 'OPEN' ? 'Close' : 'Reopen'}
    </Button>
  )
}
