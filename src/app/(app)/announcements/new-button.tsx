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

export function NewAnnouncementButton({ companies }: { companies: { id: string; name: string }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ title: '', content: '', companyId: 'all' })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!form.title.trim() || !form.content.trim()) {
      setError('Title and content are required.')
      return toast({ title: 'Title & content required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch('/api/announcements', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, companyId: form.companyId === 'all' ? null : form.companyId }),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to publish announcement'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Announcement published', description: 'Relevant users have been notified.' })
    setOpen(false)
    setForm({ title: '', content: '', companyId: 'all' })
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" className="bg-teal-700 hover:bg-teal-800 text-white min-h-11"><Plus className="h-4 w-4 mr-1.5" /> New Announcement</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New Announcement</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="ann-audience">Audience</Label>
            <Select value={form.companyId} onValueChange={(v) => setForm({ ...form, companyId: v })}>
              <SelectTrigger id="ann-audience" name="companyId" autoFocus className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Everyone (all companies)</SelectItem>
                {companies.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ann-title">Title</Label>
            <Input id="ann-title" name="title" className="min-h-11" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} aria-invalid={Boolean(error && !form.title.trim())} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ann-content">Content</Label>
            <Textarea id="ann-content" name="content" value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} rows={4} aria-invalid={Boolean(error && !form.content.trim())} />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Publish
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
