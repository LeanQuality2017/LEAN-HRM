'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus, ClipboardEdit } from 'lucide-react'

export function NewAssessmentButton({ batches }: { batches: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ batchId: '', title: '', date: new Date().toISOString().slice(0, 10), maxScore: '100' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.batchId || !form.title) {
      const msg = 'Batch and title are required'
      setError(msg)
      return toast({ title: msg, variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/assessments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to create assessment'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Assessment created' })
    setOpen(false)
    setForm({ batchId: '', title: '', date: new Date().toISOString().slice(0, 10), maxScore: '100' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild><Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Assessment</Button></DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>New Assessment</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="assessment-batch">Batch</Label>
            <Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}>
              <SelectTrigger id="assessment-batch" name="batchId" autoFocus className="min-h-11"><SelectValue placeholder="Select batch" /></SelectTrigger>
              <SelectContent>{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="assessment-title">Title</Label>
            <Input id="assessment-title" name="title" className="min-h-11" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="assessment-date">Date</Label>
              <Input id="assessment-date" name="date" type="date" className="min-h-11" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="assessment-max-score">Max Score</Label>
              <Input id="assessment-max-score" name="maxScore" type="number" className="min-h-11" value={form.maxScore} onChange={(e) => setForm({ ...form, maxScore: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EnterResultsButton({ assessment, students }: {
  assessment: { id: string; title: string; maxScore: number }
  students: { id: string; name: string; code: string }[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scores, setScores] = useState<Record<string, string>>({})

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const results = Object.entries(scores)
      .filter(([, v]) => v !== '')
      .map(([studentId, score]) => ({ studentId, score: Number(score) }))
    const res = await fetch(`/api/assessments?id=${assessment.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ results }),
    })
    setLoading(false)
    if (!res.ok) {
      const json = await res.json().catch(() => ({}))
      const msg = json.error || 'Failed to save results'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Results saved' })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11"><ClipboardEdit className="h-3.5 w-3.5 mr-1" /> Enter Results</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[80vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Results: {assessment.title} <span className="text-muted-foreground font-normal">(max {assessment.maxScore})</span></DialogTitle></DialogHeader>
        <form className="space-y-2" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          {students.map((s, idx) => (
            <div key={s.id} className="flex items-center gap-2">
              <Label htmlFor={`score-${assessment.id}-${s.id}`} className="text-sm font-normal flex-1 truncate">
                {s.name} <span className="text-xs font-mono text-muted-foreground">{s.code}</span>
              </Label>
              <Input
                id={`score-${assessment.id}-${s.id}`}
                name={`score-${s.id}`}
                type="number"
                autoFocus={idx === 0}
                className="w-20 min-h-11 tabular-nums"
                min="0"
                max={assessment.maxScore}
                value={scores[s.id] ?? ''}
                onChange={(e) => setScores({ ...scores, [s.id]: e.target.value })}
              />
            </div>
          ))}
          {!students.length && <p className="text-sm text-muted-foreground text-center py-2">No students enrolled in this batch.</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading || !students.length} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Results
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
