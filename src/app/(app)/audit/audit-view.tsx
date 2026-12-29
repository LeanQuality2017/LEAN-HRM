'use client'

import { useState, useEffect, useRef } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import { Archive, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'

interface AuditItem {
  id: string
  userId: string | null
  companyId: string | null
  action: string
  entity: string
  entityId: string | null
  outcome: string | null
  meta: string | null
  archivedAt: string | null
  archiveReason: string | null
  createdAt: string
  user: {
    id: string
    name: string
    email: string
    role: string
  } | null
  company: {
    id: string
    name: string
    code: string
  } | null
}

function OutcomeBadge({ outcome }: { outcome: string | null }) {
  if (outcome === 'SUCCESS') {
    return (
      <Badge variant="outline" className="border-emerald-600/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 text-[10px]">
        Success
      </Badge>
    )
  }
  if (outcome === 'FAILURE') {
    return (
      <Badge variant="destructive" className="text-[10px]">
        Failure
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="text-[10px]">
      Unknown
    </Badge>
  )
}

export function AuditView({
  initialLogs,
  initialTotal = 0,
  users,
  companies,
  actions,
  canArchive = false,
}: {
  initialLogs: AuditItem[]
  initialTotal?: number
  users: { id: string; name: string; email: string }[]
  companies: { id: string; name: string; code: string }[]
  actions: string[]
  canArchive?: boolean
}) {
  const [logs, setLogs] = useState<AuditItem[]>(initialLogs)
  const [total, setTotal] = useState<number>(initialTotal)
  const [page, setPage] = useState<number>(1)
  const pageSize = 25
  const [selectedCompany, setSelectedCompany] = useState<string>('all')
  const [selectedUser, setSelectedUser] = useState<string>('all')
  const [selectedAction, setSelectedAction] = useState<string>('all')
  const [selectedOutcome, setSelectedOutcome] = useState<string>('all')
  const [selectedArchive, setSelectedArchive] = useState<string>('active')
  const [fromDate, setFromDate] = useState<string>('')
  const [toDate, setToDate] = useState<string>('')
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState<number>(0)

  // Archive dialog state (SUPER_ADMIN only)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [archiveBeforeDate, setArchiveBeforeDate] = useState('')
  const [archiveCompany, setArchiveCompany] = useState('all')
  const [archiveReason, setArchiveReason] = useState('')
  const [archiving, setArchiving] = useState(false)

  const isInitialMountRef = useRef(true)

  useEffect(() => {
    if (isInitialMountRef.current) {
      isInitialMountRef.current = false
      return
    }
    const controller = new AbortController()
    async function fetchFiltered() {
      setLoading(true)
      setErrorMessage(null)
      const params = new URLSearchParams()
      if (selectedCompany !== 'all') params.set('companyId', selectedCompany)
      if (selectedUser !== 'all') params.set('userId', selectedUser)
      if (selectedAction !== 'all') params.set('action', selectedAction)
      if (selectedOutcome !== 'all') params.set('outcome', selectedOutcome)
      if (selectedArchive) params.set('archive', selectedArchive)
      if (fromDate) params.set('from', fromDate)
      if (toDate) params.set('to', toDate)
      params.set('page', String(page))
      params.set('pageSize', String(pageSize))

      try {
        const res = await fetch(`/api/audit?${params.toString()}`, {
          signal: controller.signal,
        })
        const json = await res.json()
        if (controller.signal.aborted) return
        if (!res.ok) {
          setErrorMessage(typeof json?.error === 'string' ? json.error : 'Failed to load audit logs')
          return
        }
        if (json.ok && Array.isArray(json.data)) {
          setLogs(json.data)
          if (typeof json.total === 'number') {
            setTotal(json.total)
          }
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return
        console.error('Failed to fetch audit logs:', err instanceof Error ? err.name : 'unknown')
        setErrorMessage('Failed to load audit logs')
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    fetchFiltered()
    return () => controller.abort()
  }, [selectedCompany, selectedUser, selectedAction, selectedOutcome, selectedArchive, fromDate, toDate, page, refreshTick])

  const resetPage = () => setPage(1)

  async function handleArchiveSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!archiveBeforeDate || archiveReason.trim().length < 5) {
      toast({
        title: 'Missing details',
        description: 'Choose a cutoff date and enter a reason (at least 5 characters).',
        variant: 'destructive',
      })
      return
    }
    setArchiving(true)
    try {
      const res = await fetch('/api/audit/archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beforeDate: archiveBeforeDate,
          companyId: archiveCompany === 'all' ? undefined : archiveCompany,
          reason: archiveReason.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({
          title: 'Archive failed',
          description: typeof json?.error === 'string' ? json.error : 'Unable to archive audit logs.',
          variant: 'destructive',
        })
        return
      }
      toast({
        title: 'Audit logs archived',
        description: `${json.data?.archivedCount ?? 0} record(s) moved to Archived view. No records were deleted.`,
      })
      setArchiveOpen(false)
      setArchiveReason('')
      setRefreshTick((t) => t + 1)
    } catch {
      toast({
        title: 'Archive failed',
        description: 'Network error while archiving audit logs.',
        variant: 'destructive',
      })
    } finally {
      setArchiving(false)
    }
  }

  const totalPages = Math.ceil(total / pageSize)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3 flex flex-row items-center justify-between gap-3">
          <CardTitle className="text-sm font-semibold">Filter Logs</CardTitle>
          {canArchive && (
            <Dialog open={archiveOpen} onOpenChange={setArchiveOpen}>
              <DialogTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="min-h-10 gap-1.5">
                  <Archive className="h-4 w-4" />
                  Archive logs
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Archive audit logs</DialogTitle>
                  <DialogDescription>
                    Archiving hides records from the default Active view. Records remain permanently stored and viewable under Archived — nothing is deleted.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleArchiveSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="archive-before-date">Archive records on or before</Label>
                    <Input
                      id="archive-before-date"
                      type="date"
                      required
                      value={archiveBeforeDate}
                      onChange={(e) => setArchiveBeforeDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="archive-company">Company scope</Label>
                    <Select value={archiveCompany} onValueChange={setArchiveCompany}>
                      <SelectTrigger id="archive-company">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All companies</SelectItem>
                        <SelectItem value="legacy">Unassigned / Legacy</SelectItem>
                        {companies.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.code} — {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="archive-reason">Reason</Label>
                    <Textarea
                      id="archive-reason"
                      required
                      minLength={5}
                      maxLength={300}
                      placeholder="e.g. Quarterly audit log archival"
                      value={archiveReason}
                      onChange={(e) => setArchiveReason(e.target.value)}
                    />
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setArchiveOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={archiving}>
                      {archiving ? 'Archiving...' : 'Confirm archive'}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          )}
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="audit-company" className="text-xs text-muted-foreground">Company</Label>
            <Select value={selectedCompany} onValueChange={(v) => { setSelectedCompany(v); resetPage() }}>
              <SelectTrigger id="audit-company" name="companyId" className="min-h-11">
                <SelectValue placeholder="All companies" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All companies</SelectItem>
                <SelectItem value="legacy">Unassigned / Legacy</SelectItem>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="audit-user" className="text-xs text-muted-foreground">User</Label>
            <Select value={selectedUser} onValueChange={(v) => { setSelectedUser(v); resetPage() }}>
              <SelectTrigger id="audit-user" name="userId" className="min-h-11">
                <SelectValue placeholder="All users" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All users</SelectItem>
                {users.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name} ({u.email})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="audit-action" className="text-xs text-muted-foreground">Action</Label>
            <Select value={selectedAction} onValueChange={(v) => { setSelectedAction(v); resetPage() }}>
              <SelectTrigger id="audit-action" name="action" className="min-h-11">
                <SelectValue placeholder="All actions" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All actions</SelectItem>
                {actions.map((act) => (
                  <SelectItem key={act} value={act}>
                    {act}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="audit-outcome" className="text-xs text-muted-foreground">Outcome</Label>
            <Select value={selectedOutcome} onValueChange={(v) => { setSelectedOutcome(v); resetPage() }}>
              <SelectTrigger id="audit-outcome" name="outcome" className="min-h-11">
                <SelectValue placeholder="All outcomes" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All outcomes</SelectItem>
                <SelectItem value="SUCCESS">Success</SelectItem>
                <SelectItem value="FAILURE">Failure</SelectItem>
                <SelectItem value="UNKNOWN">Unknown (Legacy)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="audit-archive" className="text-xs text-muted-foreground">Status</Label>
            <Select value={selectedArchive} onValueChange={(v) => { setSelectedArchive(v); resetPage() }}>
              <SelectTrigger id="audit-archive" name="archive" className="min-h-11">
                <SelectValue placeholder="Active" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="archived">Archived</SelectItem>
                <SelectItem value="all">All</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="audit-from" className="text-xs text-muted-foreground">From date</Label>
            <Input
              id="audit-from"
              type="date"
              className="min-h-11"
              value={fromDate}
              onChange={(e) => { setFromDate(e.target.value); resetPage() }}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="audit-to" className="text-xs text-muted-foreground">To date</Label>
            <Input
              id="audit-to"
              type="date"
              className="min-h-11"
              value={toDate}
              onChange={(e) => { setToDate(e.target.value); resetPage() }}
            />
          </div>
        </CardContent>
      </Card>

      {errorMessage && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {errorMessage}
        </div>
      )}

      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold tabular-nums">
              Events ({total})
            </CardTitle>
            {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10">
                <tr className="border-b border-border text-muted-foreground">
                  <th scope="col" className="p-3 font-medium">Time</th>
                  <th scope="col" className="p-3 font-medium">Company</th>
                  <th scope="col" className="p-3 font-medium">User</th>
                  <th scope="col" className="p-3 font-medium">Action</th>
                  <th scope="col" className="p-3 font-medium">Outcome</th>
                  <th scope="col" className="p-3 font-medium">Entity</th>
                  <th scope="col" className="p-3 font-medium">Entity ID</th>
                  <th scope="col" className="p-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-muted-foreground">
                      No audit events found.
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="hover:bg-muted/20">
                      <td className="p-3 whitespace-nowrap text-muted-foreground tabular-nums">
                        {new Date(log.createdAt).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {log.archivedAt && (
                          <div className="mt-0.5">
                            <Badge variant="outline" className="text-[10px]" title={log.archiveReason ?? ''}>
                              Archived
                            </Badge>
                          </div>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        {log.company ? (
                          <span className="font-medium text-foreground">{log.company.code}</span>
                        ) : (
                          <span className="text-muted-foreground">Legacy / Global</span>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <div className="font-medium text-foreground">{log.user?.name ?? 'Unknown'}</div>
                        <div className="text-[10px] text-muted-foreground">{log.user?.email ?? log.userId}</div>
                      </td>
                      <td className="p-3 whitespace-nowrap font-mono text-xs text-foreground">
                        {log.action}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <OutcomeBadge outcome={log.outcome} />
                      </td>
                      <td className="p-3 whitespace-nowrap font-medium text-foreground">
                        {log.entity}
                      </td>
                      <td className="p-3 whitespace-nowrap font-mono text-xs text-muted-foreground tabular-nums">
                        {log.entityId || '-'}
                      </td>
                      <td className="p-3 text-xs text-muted-foreground max-w-xs truncate" title={log.meta || ''}>
                        {log.meta || '-'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between gap-4 py-3 px-3 border-t border-border bg-muted/20 text-xs text-muted-foreground">
            <div className="tabular-nums">
              Showing {total === 0 ? 0 : (page - 1) * pageSize + 1} to {Math.min(page * pageSize, total)} of {total} records
            </div>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 text-xs"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4 mr-1" /> Prev
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 text-xs"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next <ChevronRight className="h-4 w-4 ml-1" />
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
