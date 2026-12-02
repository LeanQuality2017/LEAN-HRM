'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { Loader2, Plus, Pencil } from 'lucide-react'
import { STUDENT_STATUSES } from '@/lib/constants'

export function AddStudentButton({ batches }: { batches: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', email: '', phone: '', qualification: '', status: 'ENQUIRY', batchId: 'none', password: '' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.name) {
      setError('Name is required')
      return toast({ title: 'Name required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/students', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, batchId: form.batchId === 'none' ? null : form.batchId }),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to register student'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Student registered', description: form.email && form.password ? 'Portal login created.' : 'No login created (email/password optional).' })
    setOpen(false)
    setForm({ name: '', email: '', phone: '', qualification: '', status: 'ENQUIRY', batchId: 'none', password: '' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> Register Student</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Register Student</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="add-student-name">Name *</Label>
            <Input id="add-student-name" name="name" autoFocus className="min-h-11" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-student-email">Email</Label>
              <Input id="add-student-email" name="email" type="email" className="min-h-11" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-student-phone">Phone</Label>
              <Input id="add-student-phone" name="phone" className="min-h-11" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="add-student-qualification">Qualification</Label>
            <Input id="add-student-qualification" name="qualification" className="min-h-11" value={form.qualification} onChange={(e) => setForm({ ...form, qualification: e.target.value })} placeholder="B.E. / B.Com / Diploma..." />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="add-student-status">Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger id="add-student-status" name="status" className="min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{STUDENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ')}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="add-student-batch">Enroll in Batch</Label>
              <Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}>
                <SelectTrigger id="add-student-batch" name="batchId" className="min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not now</SelectItem>
                  {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="rounded-md border p-3 space-y-2.5">
            <p className="text-xs font-medium text-muted-foreground">Student portal login (optional, needs email)</p>
            <div className="space-y-1.5">
              <Label htmlFor="add-student-password">Password</Label>
              <Input id="add-student-password" name="password" type="password" className="min-h-11" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="min 6 chars" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Register
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function EditStudentButton({ student, batches }: { student: { id: string; name: string; phone: string; qualification: string; status: string; batchId: string | null }; batches: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ name: student.name, phone: student.phone, qualification: student.qualification, status: student.status, batchId: student.batchId ?? 'none' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const res = await fetch(`/api/students?id=${student.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: form.name, phone: form.phone, qualification: form.qualification, status: form.status }),
    })
    if (!res.ok) {
      const json = await res.json().catch(() => ({}))
      const msg = json.error || 'Failed to update student'
      setLoading(false)
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    // batch change = enroll
    if (form.batchId && form.batchId !== 'none' && form.batchId !== student.batchId) {
      await fetch('/api/enroll', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: student.id, batchId: form.batchId }),
      }).catch(() => null)
    }
    setLoading(false)
    toast({ title: 'Student updated' })
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label="Edit student"><Pencil className="h-3.5 w-3.5" /></Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader><DialogTitle>Edit Student</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-name-${student.id}`}>Name</Label>
            <Input id={`edit-student-name-${student.id}`} name="name" autoFocus className="min-h-11" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-phone-${student.id}`}>Phone</Label>
            <Input id={`edit-student-phone-${student.id}`} name="phone" className="min-h-11" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-qual-${student.id}`}>Qualification</Label>
            <Input id={`edit-student-qual-${student.id}`} name="qualification" className="min-h-11" value={form.qualification} onChange={(e) => setForm({ ...form, qualification: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-status-${student.id}`}>Status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger id={`edit-student-status-${student.id}`} name="status" className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>{STUDENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replaceAll('_', ' ')}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`edit-student-batch-${student.id}`}>Batch</Label>
            <Select value={form.batchId ?? 'none'} onValueChange={(v) => setForm({ ...form, batchId: v })}>
              <SelectTrigger id={`edit-student-batch-${student.id}`} name="batchId" className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
              </SelectContent>
            </Select>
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
