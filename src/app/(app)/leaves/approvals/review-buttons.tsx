'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import { Loader2 } from 'lucide-react'

const rejectLeaveSchema = z.object({
  comment: z.string().trim().max(500),
})

type RejectLeaveValues = z.infer<typeof rejectLeaveSchema>

export function ReviewButtons({ id }: { id: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState<'APPROVED' | 'REJECTED' | null>(null)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const { register, handleSubmit, reset, clearErrors, formState: { isSubmitting } } = useForm<RejectLeaveValues>({
    resolver: zodResolver(rejectLeaveSchema),
    defaultValues: { comment: '' },
  })

  async function act(status: 'APPROVED' | 'REJECTED', withComment?: string) {
    setServerError(null)
    setLoading(status)
    try {
      const res = await fetch(`/api/leaves/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, comment: withComment ?? '' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to update leave'
        setServerError(msg)
        return toast({ title: 'Error', description: msg, variant: 'destructive' })
      }
      toast({ title: status === 'APPROVED' ? 'Leave approved' : 'Leave rejected' })
      setRejectOpen(false)
      reset({ comment: '' })
      router.refresh()
    } finally {
      setLoading(null)
    }
  }

  const busy = loading !== null || isSubmitting

  return (
    <div className="flex gap-2 justify-end">
      <Button
        type="button"
        size="sm"
        className="min-h-11"
        disabled={busy}
        onClick={() => act('APPROVED')}
      >
        {loading === 'APPROVED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
        {loading === 'APPROVED' ? 'Approving' : 'Approve'}
      </Button>
      <Dialog
        open={rejectOpen}
        onOpenChange={(next) => {
          setRejectOpen(next)
          setServerError(null)
          clearErrors()
          if (!next) reset({ comment: '' })
        }}
      >
        <DialogTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 border-destructive text-destructive hover:bg-destructive/10"
            disabled={busy}
          >
            {loading === 'REJECTED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
            {loading === 'REJECTED' ? 'Rejecting' : 'Reject'}
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader><DialogTitle>Reject Leave</DialogTitle></DialogHeader>
          <form onSubmit={handleSubmit((values) => act('REJECTED', values.comment))} className="space-y-3">
            {serverError && (
              <p role="alert" aria-live="polite" className="text-xs text-destructive">
                {serverError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`reject-comment-${id}`}>Reason (sent to employee)</Label>
              <Input
                id={`reject-comment-${id}`}
                autoFocus
                placeholder="Why is this rejected?"
                className="min-h-11"
                {...register('comment')}
              />
            </div>
            <Button
              type="submit"
              disabled={busy}
              variant="destructive"
              className="w-full min-h-11"
            >
              {loading === 'REJECTED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              {loading === 'REJECTED' ? 'Rejecting' : 'Confirm Reject'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
