'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, CheckCircle2, Loader2, MailPlus, Plus, RefreshCw, Search, ShieldCheck, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { StatusBadge } from '@/components/status-badge'
import { toast } from '@/hooks/use-toast'
import { fmtDate } from '@/lib/constants'

export interface ActivationRequestRow {
  id: string
  employeeId: string
  companyId: string
  employeeName: string
  employeeCode: string
  employeeEmail: string
  designation: string
  companyCode: string
  companyName: string
  status: string
  version: number
  notes: string | null
  decisionReason: string | null
  requestedById: string
  requestedByName: string
  reviewedByName: string | null
  submittedAt: string | null
  reviewedAt: string | null
  createdAt: string
  latestInvitation: {
    id: string
    status: string
    expiresAt: string
    deliveryError: string | null
  } | null
}

export interface EligibleEmployeeOpt {
  id: string
  code: string
  name: string
  email: string
  companies: Array<{ id: string; code: string; name: string }>
}

const STATUS_OPTIONS = ['ALL', 'DRAFT', 'PENDING', 'RETURNED', 'APPROVED', 'REJECTED', 'CANCELLED'] as const

export function ActivationRequestsClient({
  rows,
  eligibleEmployees,
  isSuperAdmin,
  currentUserId,
  page,
  pageSize,
  total,
  initialStatus,
  initialQuery,
}: {
  rows: ActivationRequestRow[]
  eligibleEmployees: EligibleEmployeeOpt[]
  isSuperAdmin: boolean
  currentUserId: string
  page: number
  pageSize: number
  total: number
  initialStatus: string
  initialQuery: string
}) {
  const router = useRouter()
  const [isRefreshing, startTransition] = useTransition()
  const [search, setSearch] = useState(initialQuery)
  const [statusFilter, setStatusFilter] = useState(initialStatus || 'ALL')
  const [createOpen, setCreateOpen] = useState(false)
  const [directOpen, setDirectOpen] = useState(false)
  const [selectedRow, setSelectedRow] = useState<ActivationRequestRow | null>(null)

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  function refreshRows() {
    startTransition(() => {
      router.refresh()
    })
  }

  function applyFilters(nextQ: string, nextStatus: string, nextPage = 1) {
    const params = new URLSearchParams()
    if (nextQ.trim()) params.set('q', nextQ.trim())
    if (nextStatus && nextStatus !== 'ALL') params.set('status', nextStatus)
    if (nextPage > 1) params.set('page', String(nextPage))
    const qs = params.toString()
    router.push(qs ? `/employees/activation-requests?${qs}` : '/employees/activation-requests')
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            applyFilters(search, statusFilter, 1)
          }}
          className="flex flex-col gap-2 sm:flex-row sm:items-end flex-1"
        >
          <div className="space-y-1 flex-1 max-w-sm">
            <Label htmlFor="activation-search" className="text-xs">Search</Label>
            <div className="relative">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <Input
                id="activation-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, code, or email"
                className="min-h-11 pl-9"
              />
            </div>
          </div>
          <div className="space-y-1 w-full sm:w-44">
            <Label htmlFor="activation-status" className="text-xs">Status</Label>
            <Select
              value={statusFilter}
              onValueChange={(val) => {
                setStatusFilter(val)
                applyFilters(search, val, 1)
              }}
            >
              <SelectTrigger id="activation-status" className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((st) => (
                  <SelectItem key={st} value={st}>{st === 'ALL' ? 'All statuses' : st}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" variant="outline" className="min-h-11">Filter</Button>
        </form>

        <div className="flex flex-wrap gap-2">
          {isSuperAdmin && (
            <DirectInviteDialog
              open={directOpen}
              onOpenChange={setDirectOpen}
              eligibleEmployees={eligibleEmployees}
              onDone={refreshRows}
            />
          )}
          <CreateRequestDialog
            open={createOpen}
            onOpenChange={setCreateOpen}
            eligibleEmployees={eligibleEmployees}
            onDone={refreshRows}
          />
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          No activation requests found.
        </div>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {rows.map((row) => (
            <div key={row.id} className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">{row.employeeName}</span>
                  <span className="font-mono text-xs text-muted-foreground">{row.employeeCode}</span>
                  <span className="font-mono text-xs border border-border rounded px-1.5 py-0.5">{row.companyCode}</span>
                  <StatusBadge value={row.status} />
                  {row.latestInvitation && (
                    <StatusBadge value={row.latestInvitation.status} />
                  )}
                </div>
                <p className="text-xs text-muted-foreground break-all">
                  {row.employeeEmail} · Requested by {row.requestedByName} · {fmtDate(row.createdAt)}
                </p>
                {row.decisionReason && (
                  <p className="text-xs text-foreground">
                    <span className="text-muted-foreground">Reason: </span>{row.decisionReason}
                  </p>
                )}
                {row.latestInvitation?.deliveryError && (
                  <p className="text-xs text-destructive">{row.latestInvitation.deliveryError}</p>
                )}
              </div>

              <div className="flex flex-wrap gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={isRefreshing}
                  aria-busy={isRefreshing || undefined}
                  onClick={() => {
                    if (isRefreshing) return
                    setSelectedRow(row)
                  }}
                >
                  {isSuperAdmin && row.status === 'PENDING' ? (
                    <>
                      <ShieldCheck className="h-4 w-4 mr-1.5" aria-hidden="true" />
                      Review
                    </>
                  ) : (
                    'Details'
                  )}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">Page {page} of {totalPages} ({total} total)</span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={page <= 1}
              className="min-h-11"
              onClick={() => applyFilters(search, statusFilter, page - 1)}
            >
              Prev
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={page >= totalPages}
              className="min-h-11"
              onClick={() => applyFilters(search, statusFilter, page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {selectedRow && (
        <ReviewRequestDialog
          row={selectedRow}
          isSuperAdmin={isSuperAdmin}
          currentUserId={currentUserId}
          onClose={() => setSelectedRow(null)}
          onDone={() => {
            setSelectedRow(null)
            refreshRows()
          }}
        />
      )}
    </div>
  )
}

function CreateRequestDialog({
  open,
  onOpenChange,
  eligibleEmployees,
  onDone,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  eligibleEmployees: EligibleEmployeeOpt[]
  onDone: () => void
}) {
  const [employeeId, setEmployeeId] = useState('')
  const [companyId, setCompanyId] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedEmployee = eligibleEmployees.find((e) => e.id === employeeId) ?? null

  async function submit(e: FormEvent, submitNow: boolean) {
    e.preventDefault()
    setError(null)
    if (!employeeId || !companyId) {
      setError('Select an employee and company.')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/activation-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId, companyId, notes, submit: submitNow }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Failed to create request.')
        return
      }
      toast({ title: submitNow ? 'Activation request submitted' : 'Draft saved' })
      setEmployeeId('')
      setCompanyId('')
      setNotes('')
      onOpenChange(false)
      onDone()
    } catch {
      setError('Network error.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" className="min-h-11">
          <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
          New Request
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Request Account Activation</DialogTitle>
          <DialogDescription>Submit an unprovisioned employee for Super Admin approval.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e, true)} className="space-y-4">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive bg-destructive/10 p-2.5 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="req-employee">Employee</Label>
            <Select
              value={employeeId}
              onValueChange={(val) => {
                setEmployeeId(val)
                const emp = eligibleEmployees.find((item) => item.id === val)
                setCompanyId(emp?.companies[0]?.id ?? '')
              }}
            >
              <SelectTrigger id="req-employee" className="min-h-11 w-full">
                <SelectValue placeholder="Select employee" />
              </SelectTrigger>
              <SelectContent>
                {eligibleEmployees.map((emp) => (
                  <SelectItem key={emp.id} value={emp.id}>{emp.code} · {emp.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {selectedEmployee && (
            <div className="space-y-1.5">
              <Label htmlFor="req-company">Company</Label>
              <Select value={companyId} onValueChange={setCompanyId}>
                <SelectTrigger id="req-company" className="min-h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {selectedEmployee.companies.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.code} · {c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="req-notes">Notes (optional)</Label>
            <Input id="req-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-11" />
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <Button type="button" variant="outline" disabled={saving} onClick={(e) => void submit(e, false)} className="min-h-11">
              Save Draft
            </Button>
            <Button type="submit" disabled={saving} className="flex-1 min-h-11">
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" />}
              Submit for Review
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function DirectInviteDialog({
  open,
  onOpenChange,
  eligibleEmployees,
  onDone,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  eligibleEmployees: EligibleEmployeeOpt[]
  onDone: () => void
}) {
  const [employeeId, setEmployeeId] = useState('')
  const [companyId, setCompanyId] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedEmployee = eligibleEmployees.find((e) => e.id === employeeId) ?? null

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!employeeId || !companyId) {
      setError('Select an employee and company.')
      return
    }
    setSending(true)
    try {
      const res = await fetch('/api/activation-invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId, companyId }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string; data?: { status?: string } }
      if (!res.ok) {
        setError(json.error || 'Failed to send invitation.')
        return
      }
      toast({
        title: json.data?.status === 'SENT' ? 'Direct invitation sent' : 'Invitation recorded (delivery failed)',
      })
      setEmployeeId('')
      setCompanyId('')
      onOpenChange(false)
      onDone()
    } catch {
      setError('Network error.')
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="min-h-11">
          <MailPlus className="h-4 w-4 mr-2" aria-hidden="true" />
          Direct Invite
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Send Direct Invitation</DialogTitle>
          <DialogDescription>Super Admin flow: send a 24-hour single-use setup link without a request.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive bg-destructive/10 p-2.5 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="direct-employee">Employee</Label>
            <Select
              value={employeeId}
              onValueChange={(val) => {
                setEmployeeId(val)
                const emp = eligibleEmployees.find((item) => item.id === val)
                setCompanyId(emp?.companies[0]?.id ?? '')
              }}
            >
              <SelectTrigger id="direct-employee" className="min-h-11 w-full">
                <SelectValue placeholder="Select employee" />
              </SelectTrigger>
              <SelectContent>
                {eligibleEmployees.map((emp) => (
                  <SelectItem key={emp.id} value={emp.id}>{emp.code} · {emp.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {selectedEmployee && (
            <div className="space-y-1.5">
              <Label htmlFor="direct-company">Company</Label>
              <Select value={companyId} onValueChange={setCompanyId}>
                <SelectTrigger id="direct-company" className="min-h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {selectedEmployee.companies.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.code} · {c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Button type="submit" disabled={sending} className="w-full min-h-11">
            {sending && <Loader2 className="h-4 w-4 animate-spin mr-2" aria-hidden="true" />}
            Send Invitation
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ReviewRequestDialog({
  row,
  isSuperAdmin,
  currentUserId,
  onClose,
  onDone,
}: {
  row: ActivationRequestRow
  isSuperAdmin: boolean
  currentUserId: string
  onClose: () => void
  onDone: () => void
}) {
  const [notes, setNotes] = useState(row.notes ?? '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canEdit = row.status === 'DRAFT' || row.status === 'RETURNED'
  const canCancel = (isSuperAdmin || row.requestedById === currentUserId) && ['DRAFT', 'PENDING', 'RETURNED'].includes(row.status)
  const canReview = isSuperAdmin && row.status === 'PENDING'

  async function runAction(action: 'EDIT' | 'SUBMIT' | 'CANCEL' | 'APPROVE' | 'REJECT' | 'RETURN') {
    setError(null)
    if ((action === 'REJECT' || action === 'RETURN') && !reason.trim()) {
      setError(`Enter a reason to ${action === 'REJECT' ? 'reject' : 'return'} this request.`)
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`/api/activation-requests/${row.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          version: row.version,
          notes: canEdit ? notes : undefined,
          decisionReason: reason.trim() || undefined,
        }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Action failed.')
        return
      }
      toast({ title: `Request ${action.toLowerCase()} completed` })
      onDone()
    } catch {
      setError('Network error.')
    } finally {
      setBusy(false)
    }
  }

  async function runInviteAction(kind: 'RESEND' | 'REVOKE') {
    setError(null)
    setBusy(true)
    try {
      const res =
        kind === 'REVOKE' && row.latestInvitation
          ? await fetch(`/api/activation-invitations/${row.latestInvitation.id}/revoke`, { method: 'POST' })
          : await fetch('/api/activation-invitations', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                employeeId: row.employeeId,
                companyId: row.companyId,
                requestId: row.id,
                isResend: true,
              }),
            })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(json.error || 'Invitation action failed.')
        return
      }
      toast({ title: kind === 'REVOKE' ? 'Invitation revoked' : 'Invitation resent' })
      onDone()
    } catch {
      setError('Network error.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{row.employeeName}</DialogTitle>
          <DialogDescription>
            <span className="font-mono">{row.employeeCode}</span> · {row.companyCode} · {row.designation}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive bg-destructive/10 p-2.5 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <dl className="rounded-lg border border-border divide-y divide-border text-xs">
            <div className="px-3 py-2 flex justify-between gap-2">
              <dt className="text-muted-foreground">Status</dt>
              <dd><StatusBadge value={row.status} /></dd>
            </div>
            <div className="px-3 py-2 flex justify-between gap-2">
              <dt className="text-muted-foreground">Requested by</dt>
              <dd>{row.requestedByName}</dd>
            </div>
            <div className="px-3 py-2 flex justify-between gap-2">
              <dt className="text-muted-foreground">Submitted</dt>
              <dd className="tabular-nums">{row.submittedAt ? fmtDate(row.submittedAt) : '-'}</dd>
            </div>
            {row.reviewedByName && (
              <div className="px-3 py-2 flex justify-between gap-2">
                <dt className="text-muted-foreground">Reviewed by</dt>
                <dd>{row.reviewedByName} ({row.reviewedAt ? fmtDate(row.reviewedAt) : '-'})</dd>
              </div>
            )}
            {row.latestInvitation && (
              <div className="px-3 py-2 flex justify-between gap-2">
                <dt className="text-muted-foreground">Invitation</dt>
                <dd className="flex items-center gap-2">
                  <StatusBadge value={row.latestInvitation.status} />
                  <span className="tabular-nums text-muted-foreground">
                    exp {fmtDate(row.latestInvitation.expiresAt)}
                  </span>
                </dd>
              </div>
            )}
          </dl>

          {canEdit && (
            <div className="space-y-1.5">
              <Label htmlFor="edit-req-notes">Request Notes</Label>
              <Input id="edit-req-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-11" />
            </div>
          )}

          {canReview && (
            <div className="space-y-1.5">
              <Label htmlFor="review-reason">Decision Reason (required for Reject / Return)</Label>
              <Input
                id="review-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for rejection or correction"
                className="min-h-11"
              />
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
            {canEdit && (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={() => void runAction('EDIT')} className="min-h-11">
                  Save Notes
                </Button>
                <Button type="button" disabled={busy} onClick={() => void runAction('SUBMIT')} className="min-h-11">
                  Submit for Review
                </Button>
              </>
            )}

            {canReview && (
              <>
                <Button type="button" disabled={busy} onClick={() => void runAction('APPROVE')} className="min-h-11">
                  <CheckCircle2 className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Approve & Invite
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => void runAction('RETURN')} className="min-h-11">
                  Return
                </Button>
                <Button type="button" variant="destructive" disabled={busy} onClick={() => void runAction('REJECT')} className="min-h-11">
                  <XCircle className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Reject
                </Button>
              </>
            )}

            {isSuperAdmin && row.status === 'APPROVED' && row.latestInvitation?.status !== 'USED' && (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={() => void runInviteAction('RESEND')} className="min-h-11">
                  <RefreshCw className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Resend Invitation
                </Button>
                {row.latestInvitation && ['PENDING', 'SENT', 'FAILED'].includes(row.latestInvitation.status) && (
                  <Button type="button" variant="destructive" disabled={busy} onClick={() => void runInviteAction('REVOKE')} className="min-h-11">
                    Revoke Invitation
                  </Button>
                )}
              </>
            )}

            {canCancel && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => void runAction('CANCEL')} className="min-h-11 ml-auto">
                Cancel Request
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
