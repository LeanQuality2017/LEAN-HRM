'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from '@/hooks/use-toast'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { MANAGEMENT_ROLES, fmtDate, fmtTime } from '@/lib/constants'
import { StatusBadge } from '@/components/status-badge'

interface RegularisationItem {
  id: string
  employeeId: string
  date: string
  requestedStatus: string
  requestedCheckIn: string | null
  requestedCheckOut: string | null
  reason: string
  status: string
  reviewComment: string | null
  employee?: {
    id: string
    employeeCode: string
    user: { name: string; email: string }
  }
  reviewer?: {
    id: string
    name: string
    email: string
  } | null
}

function toIsoFromDateAndTime(workDate: string, time: string): string | undefined {
  if (!workDate || !time) return undefined
  const parsed = new Date(`${workDate}T${time}:00`)
  if (Number.isNaN(parsed.getTime())) return undefined
  return parsed.toISOString()
}

const regularisationSubmitSchema = z.object({
  workDate: z.string().trim().min(1, 'Work date is required.'),
  checkInTime: z.string().trim(),
  checkOutTime: z.string().trim(),
  requestedStatus: z.enum(['PRESENT', 'HALF_DAY', 'WFH']),
  reason: z.string().trim().min(3, 'Reason must be at least 3 characters.'),
})

const regularisationReviewSchema = z.object({
  reviewComment: z.string().trim().max(500),
})

type RegularisationSubmitValues = z.infer<typeof regularisationSubmitSchema>
type RegularisationReviewValues = z.infer<typeof regularisationReviewSchema>

export function RegularisationPanel({
  role,
  employeeId,
  windowDays = 7,
  previousMonthWindowDays,
  earliestAllowedDate,
  latestAllowedDate,
}: {
  role: string
  employeeId: string | null
  windowDays?: number
  previousMonthWindowDays?: number
  earliestAllowedDate?: string
  latestAllowedDate?: string
}) {
  const router = useRouter()
  const isManager = MANAGEMENT_ROLES.includes(role)

  const [myRequests, setMyRequests] = useState<RegularisationItem[]>([])
  const [myLoading, setMyLoading] = useState<boolean>(!!employeeId)
  const [myError, setMyError] = useState<string | null>(null)

  const [pendingRequests, setPendingRequests] = useState<RegularisationItem[]>([])
  const [pendingLoading, setPendingLoading] = useState<boolean>(isManager)
  const [pendingError, setPendingError] = useState<string | null>(null)

  // Submit dialog state
  const [submitOpen, setSubmitOpen] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const submitForm = useForm<RegularisationSubmitValues>({
    resolver: zodResolver(regularisationSubmitSchema),
    defaultValues: { workDate: '', checkInTime: '', checkOutTime: '', requestedStatus: 'PRESENT', reason: '' },
  })
  const submitAlert = Object.values(submitForm.formState.errors)[0]?.message || submitError

  // Review confirm dialog state
  const [reviewTarget, setReviewTarget] = useState<{
    item: RegularisationItem
    action: 'APPROVE' | 'REJECT'
  } | null>(null)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const reviewForm = useForm<RegularisationReviewValues>({
    resolver: zodResolver(regularisationReviewSchema),
    defaultValues: { reviewComment: '' },
  })
  const reviewAlert = Object.values(reviewForm.formState.errors)[0]?.message || reviewError

  const fetchMyRequests = useCallback(async () => {
    if (!employeeId) {
      setMyRequests([])
      setMyLoading(false)
      return
    }
    setMyLoading(true)
    setMyError(null)
    try {
      const url = isManager
        ? `/api/attendance/regularisation?employeeId=${encodeURIComponent(employeeId)}&pageSize=100`
        : '/api/attendance/regularisation?pageSize=100'
      const res = await fetch(url)
      const json = await res.json()
      if (!res.ok) {
        setMyError(json.error || 'Failed to load regularisation requests.')
      } else {
        setMyRequests(Array.isArray(json.data) ? json.data : [])
      }
    } catch {
      setMyError('Failed to load regularisation requests.')
    } finally {
      setMyLoading(false)
    }
  }, [employeeId, isManager])

  const fetchPendingRequests = useCallback(async () => {
    if (!isManager) {
      setPendingRequests([])
      setPendingLoading(false)
      return
    }
    setPendingLoading(true)
    setPendingError(null)
    try {
      const res = await fetch('/api/attendance/regularisation?status=PENDING&pageSize=100')
      const json = await res.json()
      if (!res.ok) {
        setPendingError(json.error || 'Failed to load pending approvals.')
      } else {
        setPendingRequests(Array.isArray(json.data) ? json.data : [])
      }
    } catch {
      setPendingError('Failed to load pending approvals.')
    } finally {
      setPendingLoading(false)
    }
  }, [isManager])

  useEffect(() => {
    void fetchMyRequests()
    void fetchPendingRequests()
  }, [fetchMyRequests, fetchPendingRequests])

  function resetSubmitForm() {
    submitForm.reset({ workDate: '', checkInTime: '', checkOutTime: '', requestedStatus: 'PRESENT', reason: '' })
    submitForm.clearErrors()
    setSubmitError(null)
  }

  async function handleSubmit(values: RegularisationSubmitValues) {
    setSubmitError(null)

    const payload: Record<string, string> = {
      workDate: values.workDate,
      requestedStatus: values.requestedStatus,
      reason: values.reason.trim(),
    }
    const isoIn = toIsoFromDateAndTime(values.workDate, values.checkInTime)
    const isoOut = toIsoFromDateAndTime(values.workDate, values.checkOutTime)
    if (isoIn) payload.requestedCheckIn = isoIn
    if (isoOut) payload.requestedCheckOut = isoOut

    try {
      const res = await fetch('/api/attendance/regularisation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to submit regularisation request.'
        const matched = /^(workDate|requestedStatus|reason):\s*(.+)$/i.exec(msg)
        if (matched) submitForm.setError(matched[1] as keyof RegularisationSubmitValues, { message: matched[2] })
        setSubmitError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      setSubmitOpen(false)
      resetSubmitForm()
      await Promise.all([fetchMyRequests(), fetchPendingRequests()])
    } catch {
      setSubmitError('Network error while submitting request.')
      toast({ title: 'Error', description: 'Network error while submitting request.', variant: 'destructive' })
    }
  }

  async function handleReviewConfirm(values: RegularisationReviewValues) {
    if (!reviewTarget) return
    setReviewError(null)
    try {
      const res = await fetch(`/api/attendance/regularisation/${reviewTarget.item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: reviewTarget.action,
          reviewComment: values.reviewComment.trim() || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || 'Failed to process regularisation request.'
        setReviewError(msg)
        toast({ title: 'Error', description: msg, variant: 'destructive' })
        return
      }
      setReviewTarget(null)
      reviewForm.reset({ reviewComment: '' })
      await Promise.all([fetchMyRequests(), fetchPendingRequests()])
      router.refresh()
    } catch {
      setReviewError('Network error while updating request.')
      toast({ title: 'Error', description: 'Network error while updating request.', variant: 'destructive' })
    }
  }

  return (
    <div className="space-y-6">
      {employeeId && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-base font-semibold text-foreground">Regularisation</h2>
            <Button
              type="button"
              onClick={() => {
                setSubmitError(null)
                setSubmitOpen(true)
              }}
              className="min-h-11"
            >
              Request regularisation
            </Button>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">My requests</h3>
            {myLoading ? (
              <div
                aria-busy="true"
                className="rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground flex items-center gap-2"
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading regularisation requests...</span>
              </div>
            ) : myError ? (
              <div
                role="alert"
                aria-live="polite"
                className="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-sm text-destructive flex items-center justify-between gap-3 flex-wrap"
              >
                <span>{myError}</span>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void fetchMyRequests()}
                  className="min-h-11"
                >
                  Retry
                </Button>
              </div>
            ) : myRequests.length === 0 ? (
              <div className="rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground text-center">
                No regularisation requests yet.
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-card divide-y divide-border">
                {myRequests.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-3 flex items-start justify-between gap-4 flex-wrap text-sm"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-3 flex-wrap">
                        <span className="font-medium tabular-nums">{fmtDate(item.date)}</span>
                        <span className="text-xs text-muted-foreground">
                          {item.requestedStatus.replaceAll('_', ' ')}
                        </span>
                        {(item.requestedCheckIn || item.requestedCheckOut) && (
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {fmtTime(item.requestedCheckIn)} / {fmtTime(item.requestedCheckOut)}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground break-words">{item.reason}</p>
                      {item.reviewer && (
                        <p className="text-xs text-muted-foreground">
                          Reviewer: {item.reviewer.name}
                          {item.reviewComment ? ` (${item.reviewComment})` : ''}
                        </p>
                      )}
                    </div>
                    <StatusBadge value={item.status} size="sm" className="shrink-0" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {isManager && (
        <section className="space-y-2" aria-label="Regularisation approvals">
          <h2 className="text-base font-semibold text-foreground">Regularisation approvals</h2>
          {pendingLoading ? (
            <div
              aria-busy="true"
              className="rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground flex items-center gap-2"
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading pending approvals...</span>
            </div>
          ) : pendingError ? (
            <div
              role="alert"
              aria-live="polite"
              className="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-sm text-destructive flex items-center justify-between gap-3 flex-wrap"
            >
              <span>{pendingError}</span>
              <Button
                type="button"
                variant="outline"
                onClick={() => void fetchPendingRequests()}
                className="min-h-11"
              >
                Retry
              </Button>
            </div>
          ) : pendingRequests.length === 0 ? (
            <div className="rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground text-center">
              No pending regularisation requests.
            </div>
          ) : (
            <div className="rounded-lg border border-border bg-card divide-y divide-border">
              {pendingRequests.map((item) => (
                <div
                  key={item.id}
                  className="px-4 py-3 flex items-center justify-between gap-4 flex-wrap text-sm"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{item.employee?.user.name ?? 'Employee'}</span>
                      {item.employee?.employeeCode && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {item.employee.employeeCode}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {fmtDate(item.date)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {item.requestedStatus.replaceAll('_', ' ')}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground break-words">{item.reason}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      onClick={() => {
                        setReviewError(null)
                        reviewForm.reset({ reviewComment: '' })
                        setReviewTarget({ item, action: 'APPROVE' })
                      }}
                      className="bg-success hover:bg-success/90 text-success-foreground min-h-11"
                    >
                      Approve
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setReviewError(null)
                        reviewForm.reset({ reviewComment: '' })
                        setReviewTarget({ item, action: 'REJECT' })
                      }}
                      className="border-destructive text-destructive hover:bg-destructive/10 min-h-11"
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Submit Regularisation Dialog */}
      <Dialog
        open={submitOpen}
        onOpenChange={(next) => {
          setSubmitOpen(next)
          if (!next) resetSubmitForm()
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request regularisation</DialogTitle>
          </DialogHeader>
          <form onSubmit={submitForm.handleSubmit(handleSubmit)} className="space-y-4">
            {submitAlert && (
              <div
                role="alert"
                aria-live="polite"
                className="rounded-lg border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {submitAlert}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="reg-work-date">Work date</Label>
              <Input
                id="reg-work-date"
                type="date"
                autoFocus
                min={earliestAllowedDate}
                max={latestAllowedDate}
                aria-invalid={Boolean(submitForm.formState.errors.workDate)}
                className="min-h-11"
                {...submitForm.register('workDate')}
              />
              <p className="text-xs text-muted-foreground">
                Correction deadline: within{' '}
                <span className="font-mono font-medium text-foreground">{windowDays} calendar days</span>
                {previousMonthWindowDays !== undefined && previousMonthWindowDays !== windowDays ? (
                  <>
                    {' '}(previous month:{' '}
                    <span className="font-mono font-medium text-foreground">{previousMonthWindowDays} calendar days</span>)
                  </>
                ) : null}
                {earliestAllowedDate ? (
                  <>
                    {' '}(earliest allowed:{' '}
                    <span className="font-mono font-medium text-foreground">{earliestAllowedDate}</span>)
                  </>
                ) : null}
                . Each date is validated against the policy effective for its own month. Locked, processed, and paid payroll periods cannot be regularised.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="reg-check-in">Check-in time (optional)</Label>
                <Input
                  id="reg-check-in"
                  type="time"
                  className="min-h-11"
                  {...submitForm.register('checkInTime')}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reg-check-out">Check-out time (optional)</Label>
                <Input
                  id="reg-check-out"
                  type="time"
                  className="min-h-11"
                  {...submitForm.register('checkOutTime')}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reg-status">Requested status</Label>
              <select
                id="reg-status"
                {...submitForm.register('requestedStatus')}
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="PRESENT">PRESENT</option>
                <option value="HALF_DAY">HALF DAY</option>
                <option value="WFH">WFH</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reg-reason">Reason</Label>
              <textarea
                id="reg-reason"
                rows={3}
                aria-invalid={Boolean(submitForm.formState.errors.reason)}
                placeholder="Explain missed punch or attendance correction"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                {...submitForm.register('reason')}
              />
            </div>
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSubmitOpen(false)}
                disabled={submitForm.formState.isSubmitting}
                className="min-h-11"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitForm.formState.isSubmitting}
                className="min-h-11"
              >
                {submitForm.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Submit request
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Review Confirm Dialog */}
      <Dialog
        open={reviewTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setReviewTarget(null)
            reviewForm.reset({ reviewComment: '' })
            reviewForm.clearErrors()
            setReviewError(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {reviewTarget?.action === 'APPROVE'
                ? 'Approve regularisation request'
                : 'Reject regularisation request'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={reviewForm.handleSubmit(handleReviewConfirm)} className="space-y-4">
            {reviewTarget && (
              <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs space-y-1">
                <div className="font-medium text-foreground">
                  {reviewTarget.item.employee?.user.name ?? 'Employee'} (
                  <span className="font-mono">{reviewTarget.item.employee?.employeeCode ?? '-'}</span>)
                </div>
                <div className="text-muted-foreground tabular-nums">
                  {fmtDate(reviewTarget.item.date)} ·{' '}
                  {reviewTarget.item.requestedStatus.replaceAll('_', ' ')}
                </div>
                <div className="text-muted-foreground">{reviewTarget.item.reason}</div>
              </div>
            )}
            {reviewAlert && (
              <div
                role="alert"
                aria-live="polite"
                className="rounded-lg border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {reviewAlert}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="reg-review-comment">Review comment (optional)</Label>
              <textarea
                id="reg-review-comment"
                rows={2}
                autoFocus
                placeholder="Optional note for employee"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                {...reviewForm.register('reviewComment')}
              />
            </div>
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setReviewTarget(null)}
                disabled={reviewForm.formState.isSubmitting}
                className="min-h-11"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={reviewForm.formState.isSubmitting}
                variant={reviewTarget?.action === 'REJECT' ? 'destructive' : 'default'}
                className={
                  reviewTarget?.action === 'APPROVE'
                    ? 'bg-success hover:bg-success/90 text-success-foreground min-h-11'
                    : 'min-h-11'
                }
              >
                {reviewForm.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                {reviewTarget?.action === 'APPROVE' ? 'Confirm approval' : 'Confirm rejection'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
