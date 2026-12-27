'use client'

import { useState, useEffect, useRef } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'

interface AuditItem {
  id: string
  userId: string | null
  action: string
  entity: string
  entityId: string | null
  meta: string | null
  createdAt: string
  user: {
    id: string
    name: string
    email: string
    role: string
  } | null
}

export function AuditView({
  initialLogs,
  initialTotal = 0,
  users,
  actions,
}: {
  initialLogs: AuditItem[]
  initialTotal?: number
  users: { id: string; name: string; email: string }[]
  actions: string[]
}) {
  const [logs, setLogs] = useState<AuditItem[]>(initialLogs)
  const [total, setTotal] = useState<number>(initialTotal)
  const [page, setPage] = useState<number>(1)
  const pageSize = 25
  const [selectedUser, setSelectedUser] = useState<string>('all')
  const [selectedAction, setSelectedAction] = useState<string>('all')
  const [loading, setLoading] = useState<boolean>(false)

  // When filters change, reset to page 1
  const handleUserChange = (val: string) => {
    setSelectedUser(val)
    setPage(1)
  }

  const handleActionChange = (val: string) => {
    setSelectedAction(val)
    setPage(1)
  }

  const isInitialMountRef = useRef(true)

  useEffect(() => {
    if (isInitialMountRef.current) {
      isInitialMountRef.current = false
      return
    }
    const controller = new AbortController()
    async function fetchFiltered() {
      setLoading(true)
      const params = new URLSearchParams()
      if (selectedUser !== 'all') params.set('userId', selectedUser)
      if (selectedAction !== 'all') params.set('action', selectedAction)
      params.set('page', String(page))
      params.set('pageSize', String(pageSize))

      try {
        const res = await fetch(`/api/audit?${params.toString()}`, {
          signal: controller.signal,
        })
        const json = await res.json()
        if (controller.signal.aborted) return
        if (json.ok && Array.isArray(json.data)) {
          setLogs(json.data)
          if (typeof json.total === 'number') {
            setTotal(json.total)
          }
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return
        console.error('Failed to fetch audit logs:', err)
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    fetchFiltered()
    return () => controller.abort()
  }, [selectedUser, selectedAction, page])

  const totalPages = Math.ceil(total / pageSize)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">Filter Logs</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="audit-user" className="text-xs text-muted-foreground">User</Label>
            <Select value={selectedUser} onValueChange={handleUserChange}>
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
            <Select value={selectedAction} onValueChange={handleActionChange}>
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
        </CardContent>
      </Card>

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
                  <th scope="col" className="p-3 font-medium">User</th>
                  <th scope="col" className="p-3 font-medium">Action</th>
                  <th scope="col" className="p-3 font-medium">Entity</th>
                  <th scope="col" className="p-3 font-medium">Entity ID</th>
                  <th scope="col" className="p-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-muted-foreground">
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
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <div className="font-medium text-foreground">{log.user?.name ?? 'Unknown'}</div>
                        <div className="text-[10px] text-muted-foreground">{log.user?.email ?? log.userId}</div>
                      </td>
                      <td className="p-3 whitespace-nowrap font-mono text-xs text-foreground">
                        {log.action}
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

