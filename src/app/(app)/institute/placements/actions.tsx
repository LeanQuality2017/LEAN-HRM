'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus } from 'lucide-react'

export function RecordPlacementButton({ students }: { students: { id: string; name: string; code: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ studentId: '', companyName: '', role: '', salary: '', placedAt: new Date().toISOString().slice(0, 10) })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.studentId || !form.companyName || !form.role) {
      const msg = 'Student, company and role are required'
      setError(msg)
      return toast({ title: msg, variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/placements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to record placement'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Placement recorded', description: 'Student status updated to PLACED.' })
    setOpen(false)
    setForm({ studentId: '', companyName: '', role: '', salary: '', placedAt: new Date().toISOString().slice(0, 10) })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Record Placement</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Record Placement</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="placement-student">Student</Label>
            <Select value={form.studentId} onValueChange={(v) => setForm({ ...form, studentId: v })}>
              <SelectTrigger id="placement-student" name="studentId" autoFocus className="min-h-11"><SelectValue placeholder="Select student" /></SelectTrigger>
              <SelectContent>{students.map((s) => <SelectItem key={s.id} value={s.id}>{s.code} · {s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="placement-company">Company</Label>
            <Input id="placement-company" name="companyName" className="min-h-11" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="placement-role">Role</Label>
            <Input id="placement-role" name="role" className="min-h-11" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="placement-salary">Annual CTC (₹)</Label>
              <Input id="placement-salary" name="salary" inputMode="decimal" className="min-h-11" value={form.salary} onChange={(e) => setForm({ ...form, salary: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="placement-date">Placed On</Label>
              <Input id="placement-date" name="placedAt" type="date" className="min-h-11" value={form.placedAt} onChange={(e) => setForm({ ...form, placedAt: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save Placement
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
