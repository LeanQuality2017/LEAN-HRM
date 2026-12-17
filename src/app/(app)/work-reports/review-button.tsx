'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { MessageSquare, Loader2 } from 'lucide-react'

const workReportReviewFormSchema = z.object({
  comment: z.string().trim().min(1, 'Feedback comment is required.').max(2000, 'Comment cannot exceed 2000 characters'),
})

type WorkReportReviewFormValues = z.infer<typeof workReportReviewFormSchema>

export function ReviewReportButton({ id, existing }: { id: string; existing?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<WorkReportReviewFormValues>({
    resolver: zodResolver(workReportReviewFormSchema),
    defaultValues: { comment: '' },
  })

  const alertMessage = errors.comment?.message || serverError

  async function onSubmit(values: WorkReportReviewFormValues) {
    setServerError(null)
    const res = await fetch(`/api/work-reports/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment: values.comment }),
    })
    const json = await res.json()
    if (!res.ok) {
      const msg = json.error || 'Failed to post review'
      const matched = /^comment:\s*(.+)$/i.exec(msg)
      if (matched) {
        setError('comment', { message: matched[1] })
      } else {
        setServerError(msg)
      }
      return toast({ title: 'Error', description: msg, variant: 'destructive' })
    }
    toast({ title: 'Review posted', description: 'Employee has been notified.' })
    reset({ comment: '' })
    setOpen(false)
    router.refresh()
  }

  function onInvalid() {
    setServerError(null)
    toast({ title: 'Comment required', variant: 'destructive' })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setServerError(null)
        clearErrors()
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="min-h-11"><MessageSquare className="h-3.5 w-3.5 mr-1.5" /> Review</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Review Work Report</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={handleSubmit(onSubmit, onInvalid)}>
          {alertMessage && (
            <p role="alert" aria-live="polite" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {alertMessage}
            </p>
          )}
          {existing && <p className="text-xs text-muted-foreground">Previous comment: &ldquo;{existing}&rdquo;</p>}
          <div className="space-y-1.5">
            <Label htmlFor={`review-comment-${id}`}>Feedback</Label>
            <Textarea
              id={`review-comment-${id}`}
              autoFocus
              rows={4}
              placeholder="Feedback on today's work..."
              aria-invalid={Boolean(alertMessage)}
              {...register('comment')}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting} className="min-h-11">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Post Review
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
