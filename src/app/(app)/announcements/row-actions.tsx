'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { Archive, Loader2, Pencil } from 'lucide-react'

interface AnnouncementRowActionsProps {
  announcement: {
    id: string
    title: string
    content: string
    companyId: string | null
  }
  companies: { id: string; name: string }[]
}

export function AnnouncementRowActions({ announcement, companies }: AnnouncementRowActionsProps) {
  const router = useRouter()
  const [editOpen, setEditOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  const [form, setForm] = useState({
    title: announcement.title,
    content: announcement.content,
    companyId: announcement.companyId ?? 'all',
  })

  function openEdit() {
    setForm({
      title: announcement.title,
      content: announcement.content,
      companyId: announcement.companyId ?? 'all',
    })
    setEditError(null)
    setEditOpen(true)
  }

  async function handleEditSubmit(e: FormEvent) {
    e.preventDefault()
    setEditError(null)
    if (!form.title.trim() || !form.content.trim()) {
      const msg = 'Title and content are required.'
      setEditError(msg)
      toast({ title: 'Title & content required', variant: 'destructive' })
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/announcements/${encodeURIComponent(announcement.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: form.title,
          content: form.content,
          companyId: form.companyId === 'all' ? null : form.companyId,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to update announcement'
        setEditError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Announcement updated' })
      setEditOpen(false)
      router.refresh()
    } catch {
      const msg = 'Network error while updating announcement.'
      setEditError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  async function handleArchiveConfirm() {
    setArchiveError(null)
    setArchiving(true)
    try {
      const res = await fetch(`/api/announcements/${encodeURIComponent(announcement.id)}/archive`, {
        method: 'POST',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to archive announcement'
        setArchiveError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      toast({ title: 'Announcement archived', description: 'Hidden from feeds while retaining audit history.' })
      setArchiveOpen(false)
      router.refresh()
    } catch {
      const msg = 'Network error while archiving announcement.'
      setArchiveError(msg)
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    } finally {
      setArchiving(false)
    }
  }

  const audienceId = `edit-ann-audience-${announcement.id}`
  const titleId = `edit-ann-title-${announcement.id}`
  const contentId = `edit-ann-content-${announcement.id}`
  const editErrorId = `edit-ann-error-${announcement.id}`
  const archiveErrorId = `archive-ann-error-${announcement.id}`

  return (
    <div className="flex items-center gap-2 mt-3">
      <Button
        type="button"
        variant="outline"
        className="min-h-11 text-xs"
        aria-label={`Edit ${announcement.title}`}
        onClick={openEdit}
      >
        <Pencil className="h-3.5 w-3.5 mr-1.5" />
        Edit
      </Button>

      <Button
        type="button"
        variant="outline"
        className="min-h-11 text-xs text-destructive border-destructive/40 hover:bg-destructive/10"
        aria-label={`Archive ${announcement.title}`}
        onClick={() => {
          setArchiveError(null)
          setArchiveOpen(true)
        }}
      >
        <Archive className="h-3.5 w-3.5 mr-1.5" />
        Archive
      </Button>

      <Dialog open={editOpen} onOpenChange={(next) => { setEditOpen(next); setEditError(null) }}>
        <DialogContent className="sm:max-w-sm max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Announcement</DialogTitle>
            <DialogDescription>Update audience, title, or message content.</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={handleEditSubmit}>
            {editError && (
              <p
                id={editErrorId}
                role="alert"
                aria-live="polite"
                className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2"
              >
                {editError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={audienceId}>Audience</Label>
              <Select value={form.companyId} onValueChange={(v) => setForm({ ...form, companyId: v })}>
                <SelectTrigger id={audienceId} name="companyId" autoFocus className="min-h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Everyone (all companies)</SelectItem>
                  {companies.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={titleId}>Title</Label>
              <Input
                id={titleId}
                name="title"
                className="min-h-11"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                aria-invalid={Boolean(editError && !form.title.trim())}
                aria-describedby={editError ? editErrorId : undefined}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={contentId}>Content</Label>
              <Textarea
                id={contentId}
                name="content"
                rows={4}
                value={form.content}
                onChange={(e) => setForm({ ...form, content: e.target.value })}
                aria-invalid={Boolean(editError && !form.content.trim())}
                aria-describedby={editError ? editErrorId : undefined}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
                {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Save Changes
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={archiveOpen} onOpenChange={(next) => { setArchiveOpen(next); setArchiveError(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Archive Announcement</DialogTitle>
            <DialogDescription>
              This hides the announcement from user feeds while retaining the record and audit history.
            </DialogDescription>
          </DialogHeader>
          {archiveError && (
            <p
              id={archiveErrorId}
              role="alert"
              aria-live="polite"
              className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2"
            >
              {archiveError}
            </p>
          )}
          <div className="text-sm text-foreground">
            Archive <span className="font-semibold">{announcement.title}</span>?
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" autoFocus className="min-h-11" onClick={() => setArchiveOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={archiving}
              className="min-h-11"
              onClick={() => void handleArchiveConfirm()}
            >
              {archiving && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Confirm Archive
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
