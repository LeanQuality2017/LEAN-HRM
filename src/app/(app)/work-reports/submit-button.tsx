'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { Plus, Loader2 } from 'lucide-react'

export function SubmitReportButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ date: new Date().toISOString().slice(0, 10), tasks: '', hoursWorked: '8', blockers: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.tasks.trim()) {
      setError('Tasks description is required.')
      return toast({ title: 'Tasks required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/work-reports', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, hoursWorked: Number(form.hoursWorked) || 8 }),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to submit report'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Report submitted', description: 'Your manager will review it.' })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Submit EOD Report</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Daily Work Report</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="report-date">Date</Label>
              <Input id="report-date" name="date" type="date" autoFocus className="min-h-11 tabular-nums" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="report-hours">Hours Worked</Label>
              <Input id="report-hours" name="hoursWorked" type="number" min="1" max="16" step="0.5" className="min-h-11 tabular-nums" value={form.hoursWorked} onChange={(e) => setForm({ ...form, hoursWorked: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="report-tasks">What did you work on today?</Label>
            <Textarea id="report-tasks" name="tasks" value={form.tasks} onChange={(e) => setForm({ ...form, tasks: e.target.value })} rows={4} placeholder="Tasks completed, progress, meetings attended..." aria-invalid={Boolean(error && !form.tasks.trim())} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="report-blockers">Blockers (optional)</Label>
            <Input id="report-blockers" name="blockers" className="min-h-11" value={form.blockers} onChange={(e) => setForm({ ...form, blockers: e.target.value })} placeholder="Anything blocking you?" />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Submit Report
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
