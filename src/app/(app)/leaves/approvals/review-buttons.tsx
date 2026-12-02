'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import { Loader2 } from 'lucide-react'

export function ReviewButtons({ id }: { id: string }) {
  const router = useRouter()
  const [loading, setLoading] = useState<'APPROVED' | 'REJECTED' | null>(null)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [comment, setComment] = useState('')

  async function act(status: 'APPROVED' | 'REJECTED', withComment?: string) {
    setLoading(status)
    const res = await fetch(`/api/leaves/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, comment: withComment ?? '' }),
    })
    const json = await res.json()
    setLoading(null)
    if (!res.ok) return toast({ title: 'Error', description: json.error, variant: 'destructive' })
    toast({ title: status === 'APPROVED' ? 'Leave approved' : 'Leave rejected' })
    setRejectOpen(false)
    setComment('')
    router.refresh()
  }

  return (
    <div className="flex gap-2 justify-end">
      <Button
        type="button"
        size="sm"
        className="min-h-11 bg-emerald-600 hover:bg-emerald-700 text-white"
        disabled={loading !== null}
        onClick={() => act('APPROVED')}
      >
        {loading === 'APPROVED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
        {loading === 'APPROVED' ? 'Approving' : 'Approve'}
      </Button>
      <Dialog
        open={rejectOpen}
        onOpenChange={(next) => {
          setRejectOpen(next)
          if (!next) setComment('')
        }}
      >
        <DialogTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 border-destructive text-destructive hover:bg-destructive/10"
            disabled={loading !== null}
          >
            {loading === 'REJECTED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
            {loading === 'REJECTED' ? 'Rejecting' : 'Reject'}
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader><DialogTitle>Reject Leave</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor={`reject-comment-${id}`}>Reason (sent to employee)</Label>
              <Input
                id={`reject-comment-${id}`}
                name="comment"
                autoFocus
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Why is this rejected?"
                className="min-h-11"
              />
            </div>
            <Button
              type="button"
              onClick={() => act('REJECTED', comment)}
              disabled={loading !== null}
              variant="destructive"
              className="w-full min-h-11"
            >
              {loading === 'REJECTED' && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              {loading === 'REJECTED' ? 'Rejecting' : 'Confirm Reject'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
