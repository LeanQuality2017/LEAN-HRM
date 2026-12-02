'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { MessageSquare, Loader2 } from 'lucide-react'

export function ReviewReportButton({ id, existing }: { id: string; existing?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [comment, setComment] = useState('')

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!comment.trim()) {
      setError('Feedback comment is required.')
      return toast({ title: 'Comment required', variant: 'destructive' })
    }
    setLoading(true)
    const res = await fetch(`/api/work-reports/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comment }),
    })
    const json = await res.json()
    setLoading(false)
    if (!res.ok) {
      const msg = json.error || 'Failed to post review'
      setError(msg)
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Review posted', description: 'Employee has been notified.' })
    setComment('')
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(null) }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11"><MessageSquare className="h-3.5 w-3.5 mr-1.5" /> Review</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Review Work Report</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {error && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {error}
            </p>
          )}
          {existing && <p className="text-xs text-muted-foreground">Previous comment: &ldquo;{existing}&rdquo;</p>}
          <div className="space-y-1.5">
            <Label htmlFor={`review-comment-${id}`}>Feedback</Label>
            <Textarea
              id={`review-comment-${id}`}
              name="comment"
              autoFocus
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={4}
              placeholder="Feedback on today's work..."
              aria-invalid={Boolean(error)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={loading} className="bg-teal-700 hover:bg-teal-800 text-white min-h-11">
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Post Review
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
