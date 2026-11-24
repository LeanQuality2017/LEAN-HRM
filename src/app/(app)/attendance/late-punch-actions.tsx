'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { Check, X } from 'lucide-react'

export function LatePunchActions({ id, status }: { id: string; status: string }) {
  const router = useRouter()
  const [approveOpen, setApproveOpen] = useState(false)
  const [creditDays, setCreditDays] = useState<'0.5' | '1'>('1')
  const [approveReason, setApproveReason] = useState('')
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [loading, setLoading] = useState(false)

  if (status !== 'PENDING') {
    return <span className="text-xs text-muted-foreground">{status}</span>
  }

  async function handleApprove() {
    setLoading(true)
    try {
      const res = await fetch(`/api/attendance/late-punches/${id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'APPROVE',
          creditDays: Number(creditDays),
          reason: approveReason.trim() ? approveReason.trim() : undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Approval failed', description: json.error, variant: 'destructive' })
      } else {
        toast({ title: 'Late punch approved', description: `Queued ${creditDays} day credit for next payroll run.` })
        setApproveOpen(false)
        router.refresh()
      }
    } catch {
      toast({ title: 'Approval failed', description: 'Network error', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  async function handleReject() {
    if (!rejectReason.trim()) {
      toast({ title: 'Reason required', description: 'Please provide a reason for rejecting the late punch.', variant: 'destructive' })
      return
    }
    setLoading(true)
    try {
      const res = await fetch(`/api/attendance/late-punches/${id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REJECT', reason: rejectReason.trim() }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Rejection failed', description: json.error, variant: 'destructive' })
      } else {
        toast({ title: 'Late punch rejected' })
        setRejectOpen(false)
        router.refresh()
      }
    } catch {
      toast({ title: 'Rejection failed', description: 'Network error', variant: 'destructive' })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex items-center gap-1.5 justify-end">
      <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            className="h-7 px-2 text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 text-xs"
          >
            <Check className="h-3.5 w-3.5 mr-1" /> Approve
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>Approve Late Punch</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Credit Days to Grant</Label>
              <select
                value={creditDays}
                onChange={(e) => setCreditDays(e.target.value as '0.5' | '1')}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="1">1.0 Day (Full Credit)</option>
                <option value="0.5">0.5 Day (Half Day Credit)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Reason / Note (Optional)</Label>
              <Input
                value={approveReason}
                onChange={(e) => setApproveReason(e.target.value)}
                placeholder="Reason or justification"
              />
            </div>
            <Button
              disabled={loading}
              onClick={handleApprove}
              className="w-full bg-emerald-700 hover:bg-emerald-800 text-xs text-white"
            >
              Confirm Approval
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            className="h-7 px-2 text-red-600 hover:text-red-700 hover:bg-red-50 text-xs"
          >
            <X className="h-3.5 w-3.5 mr-1" /> Reject
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>Reject Late Punch</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Rejection Reason (Required)</Label>
              <Input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Reason for rejecting late punch"
              />
            </div>
            <Button
              variant="destructive"
              disabled={loading || !rejectReason.trim()}
              onClick={handleReject}
              className="w-full text-xs"
            >
              Confirm Rejection
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
