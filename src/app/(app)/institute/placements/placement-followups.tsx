'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { BellRing, CalendarClock, CheckCircle2, Loader2, RotateCcw } from 'lucide-react'
import {
  formatPlacementDate,
  formatPlacementDateTime,
  placementRequestJson,
  type PaginatedResponse,
  type PlacementFollowUp,
} from './placement-types'

const PAGE_SIZE = 20

export function PlacementFollowupsPanel() {
  const [rows, setRows] = useState<PlacementFollowUp[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('open')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [dispatching, setDispatching] = useState(false)

  const [rescheduling, setRescheduling] = useState<PlacementFollowUp | null>(null)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleNote, setRescheduleNote] = useState('')
  const [savingReschedule, setSavingReschedule] = useState(false)
  const [rescheduleError, setRescheduleError] = useState<string | null>(null)

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(PAGE_SIZE),
          status: statusFilter,
        })
        const json = await placementRequestJson<PaginatedResponse<PlacementFollowUp>>(
          `/api/placements/followups?${params.toString()}`
        )
        if (!cancelled) {
          setRows(json.data)
          setTotal(json.total)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load follow-ups')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [page, statusFilter, refreshKey])

  async function toggleCompleted(followUp: PlacementFollowUp) {
    try {
      await placementRequestJson(`/api/placements/followups/${encodeURIComponent(followUp.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed: !followUp.completedAt }),
      })
      toast({
        title: followUp.completedAt ? 'Follow-up reopened' : 'Follow-up completed',
      })
      refresh()
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Failed to update follow-up',
        variant: 'destructive',
      })
    }
  }

  function openReschedule(followUp: PlacementFollowUp) {
    setRescheduling(followUp)
    setRescheduleDate(followUp.dueAt.slice(0, 10))
    setRescheduleNote(followUp.note ?? '')
    setRescheduleError(null)
  }

  async function saveReschedule(event: React.FormEvent) {
    event.preventDefault()
    if (!rescheduling) return
    setSavingReschedule(true)
    setRescheduleError(null)
    try {
      await placementRequestJson(`/api/placements/followups/${encodeURIComponent(rescheduling.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ dueAt: rescheduleDate, note: rescheduleNote || null }),
      })
      toast({ title: 'Follow-up rescheduled', description: formatPlacementDate(rescheduleDate) })
      setRescheduling(null)
      refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to reschedule follow-up'
      setRescheduleError(message)
      toast({ title: 'Error', description: message, variant: 'destructive' })
    } finally {
      setSavingReschedule(false)
    }
  }

  async function dispatchReminders() {
    setDispatching(true)
    try {
      const json = await placementRequestJson<{
        ok: true
        data: { reminders: number; notifications: number }
      }>('/api/placements/followups/reminders', { method: 'POST' })
      toast({
        title: 'Reminders dispatched',
        description: `${json.data.reminders} due follow-up(s), ${json.data.notifications} internal notification(s).`,
      })
      refresh()
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Failed to dispatch reminders',
        variant: 'destructive',
      })
    } finally {
      setDispatching(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <section aria-labelledby="placement-followups-heading" className="space-y-4 min-w-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="placement-followups-heading" className="text-base font-semibold">Internal follow-ups</h2>
          <p className="text-sm text-muted-foreground">
            Staff reminders only. No messages are sent to candidates or employers.
          </p>
        </div>
        <Button type="button" className="min-h-11 w-full sm:w-auto" onClick={() => void dispatchReminders()} disabled={dispatching}>
          {dispatching ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />}
          Dispatch Due Reminders
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setPage(1)
            setStatusFilter(value)
          }}
        >
          <SelectTrigger className="min-h-11 w-[180px]" aria-label="Follow-up filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="open">Open follow-ups</SelectItem>
            <SelectItem value="completed">Completed follow-ups</SelectItem>
            <SelectItem value="all">All follow-ups</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
          {error}
        </p>
      )}

      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left">
              <tr>
                <th scope="col" className="p-3 font-medium">Candidate</th>
                <th scope="col" className="p-3 font-medium">Employer</th>
                <th scope="col" className="p-3 font-medium">Role</th>
                <th scope="col" className="p-3 font-medium">Due</th>
                <th scope="col" className="p-3 font-medium">Note</th>
                <th scope="col" className="p-3 font-medium">State</th>
                <th scope="col" className="p-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto" aria-hidden="true" />
                  </td>
                </tr>
              )}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    No follow-ups found.
                  </td>
                </tr>
              )}
              {!loading && rows.map((followUp) => {
                const candidateName =
                  followUp.referral?.student?.name ??
                  followUp.referral?.externalCandidate?.name ??
                  'Candidate'
                const candidateCode =
                  followUp.referral?.student?.code ??
                  followUp.referral?.externalCandidate?.code ??
                  ''
                const employer =
                  followUp.referral?.hiringCompany?.name ??
                  followUp.referral?.companyName ??
                  '—'
                const overdue = !followUp.completedAt && new Date(followUp.dueAt).getTime() < Date.now()
                return (
                  <tr key={followUp.id} className="border-t border-border align-top">
                    <td className="p-3 min-w-[150px]">
                      <div className="font-medium">{candidateName}</div>
                      {candidateCode && <div className="text-xs text-muted-foreground font-mono">{candidateCode}</div>}
                    </td>
                    <td className="p-3 min-w-[140px]">{employer}</td>
                    <td className="p-3 min-w-[140px]">
                      {followUp.referral?.role ?? '—'}
                      {followUp.referral?.status && (
                        <div className="text-xs text-muted-foreground">{followUp.referral.status}</div>
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap tabular-nums">
                      <div className={overdue ? 'text-destructive font-medium' : ''}>
                        {formatPlacementDate(followUp.dueAt)}
                      </div>
                      {followUp.remindedAt && (
                        <div className="text-xs text-muted-foreground">
                          Reminded {formatPlacementDateTime(followUp.remindedAt)}
                        </div>
                      )}
                    </td>
                    <td className="p-3 min-w-[160px] text-xs text-muted-foreground">
                      {followUp.note || '—'}
                    </td>
                    <td className="p-3 text-xs">
                      {followUp.completedAt ? (
                        <span className="text-success font-medium">Completed</span>
                      ) : overdue ? (
                        <span className="text-destructive font-medium">Overdue</span>
                      ) : (
                        <span className="text-muted-foreground">Open</span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => toggleCompleted(followUp)}>
                          {followUp.completedAt ? (
                            <><RotateCcw className="h-3.5 w-3.5" /> Reopen</>
                          ) : (
                            <><CheckCircle2 className="h-3.5 w-3.5" /> Complete</>
                          )}
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => openReschedule(followUp)}>
                          <CalendarClock className="h-3.5 w-3.5" /> Reschedule
                        </Button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span>{total} follow-up{total === 1 ? '' : 's'}</span>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            Previous
          </Button>
          <span>Page {page} of {totalPages}</span>
          <Button type="button" size="sm" variant="outline" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      </div>

      <Dialog open={Boolean(rescheduling)} onOpenChange={(next) => { if (!next) setRescheduling(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Reschedule Follow-up</DialogTitle>
            <DialogDescription>
              {rescheduling?.referral?.role ?? 'Placement follow-up'}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={saveReschedule}>
            {rescheduleError && (
              <p role="alert" className="text-xs text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
                {rescheduleError}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="reschedule-date">Follow-up date</Label>
              <Input id="reschedule-date" type="date" className="min-h-11" value={rescheduleDate} onChange={(event) => setRescheduleDate(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reschedule-note">Note</Label>
              <Textarea id="reschedule-note" value={rescheduleNote} onChange={(event) => setRescheduleNote(event.target.value)} maxLength={500} rows={3} />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setRescheduling(null)} disabled={savingReschedule}>Cancel</Button>
              <Button type="submit" className="min-h-11" disabled={savingReschedule}>
                {savingReschedule && <Loader2 className="h-4 w-4 animate-spin" />} Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}
