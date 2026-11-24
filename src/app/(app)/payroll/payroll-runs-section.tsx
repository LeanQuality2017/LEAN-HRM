'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { toast } from '@/hooks/use-toast'
import { fmtMoney } from '@/lib/constants'
import { AlertTriangle, RotateCcw, CheckCircle2, Loader2, Play } from 'lucide-react'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface AttendanceExceptionItem {
  employeeId: string
  date: string
  type?: string
  employeeCode?: string
  employeeName?: string
}

export interface PayrollRunData {
  id: string
  companyId: string
  companyName: string
  month: number
  year: number
  status: string
  totalNet: number
  totalGross: number
  totalDeductions: number
  exceptions: AttendanceExceptionItem[]
}

export function PayrollRunsSection({
  runs: initialRuns,
  isSuperAdmin,
  isCompanyAdmin,
}: {
  runs: PayrollRunData[]
  isSuperAdmin: boolean
  isCompanyAdmin: boolean
}) {
  const router = useRouter()
  const [runs, setRuns] = useState<PayrollRunData[]>(initialRuns)
  const [loadingRunId, setLoadingRunId] = useState<string | null>(null)
  const [revertDialogOpen, setRevertDialogOpen] = useState<Record<string, boolean>>({})
  const [revertReasons, setRevertReasons] = useState<Record<string, string>>({})
  const [resolvingKey, setResolvingKey] = useState<string | null>(null)

  function statusBadge(s: string) {
    const map: Record<string, string> = {
      DRAFT: 'bg-gray-100 text-gray-700',
      PROCESSED: 'bg-amber-100 text-amber-800',
      PAID: 'bg-emerald-100 text-emerald-800',
    }
    return <Badge className={`${map[s] || 'bg-muted'} text-[10px] border-0`}>{s}</Badge>
  }

  // F1: Resolve an attendance exception
  async function resolveException(
    runId: string,
    item: AttendanceExceptionItem,
    action: 'MARK_LOP' | 'REGULARIZE' | 'REGULARIZE_HALF_DAY'
  ) {
    const key = `${runId}-${item.employeeId}-${item.date}`
    setResolvingKey(key)

    try {
      const res = await fetch(`/api/payroll/${runId}/exceptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: item.employeeId,
          date: item.date,
          action,
        }),
      })

      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Resolution failed', description: json.error, variant: 'destructive' })
      } else {
        toast({
          title: 'Exception resolved',
          description: `Resolved as ${action.replace('_', ' ')} on ${item.date}`,
        })

        // Remove from local list
        setRuns((prev) =>
          prev.map((r) => {
            if (r.id !== runId) return r
            return {
              ...r,
              exceptions: r.exceptions.filter(
                (e) => !(e.employeeId === item.employeeId && e.date === item.date)
              ),
            }
          })
        )
        router.refresh()
      }
    } catch {
      toast({ title: 'Error', description: 'Network error resolving exception', variant: 'destructive' })
    } finally {
      setResolvingKey(null)
    }
  }

  // Process a draft run
  async function processRun(runId: string) {
    setLoadingRunId(runId)
    try {
      const res = await fetch(`/api/payroll?runId=${runId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PROCESSED' }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Processing failed', description: json.error, variant: 'destructive' })
      } else {
        toast({ title: 'Payroll processed', description: 'Run is now in PROCESSED status.' })
        router.refresh()
      }
    } catch {
      toast({ title: 'Error', description: 'Network error processing run', variant: 'destructive' })
    } finally {
      setLoadingRunId(null)
    }
  }

  // F2: Revert a processed run
  async function handleRevert(runId: string) {
    const reason = revertReasons[runId] || ''
    if (reason.trim().length < 5) {
      toast({ title: 'Reason required', description: 'Revert reason must be at least 5 characters.', variant: 'destructive' })
      return
    }

    setLoadingRunId(runId)
    try {
      const res = await fetch(`/api/payroll/${runId}/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Revert failed', description: json.error, variant: 'destructive' })
      } else {
        toast({ title: 'Run reverted to DRAFT', description: 'Attendance unlocked and adjustments released.' })
        setRevertDialogOpen((prev) => ({ ...prev, [runId]: false }))
        router.refresh()
      }
    } catch {
      toast({ title: 'Error', description: 'Network error reverting run', variant: 'destructive' })
    } finally {
      setLoadingRunId(null)
    }
  }

  // Mark run as PAID
  async function markPaid(runId: string) {
    setLoadingRunId(runId)
    try {
      const res = await fetch(`/api/payroll?runId=${runId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PAID' }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Finalization failed', description: json.error, variant: 'destructive' })
      } else {
        toast({ title: 'Run marked as PAID', description: 'Payroll run is now finalized and immutable.' })
        router.refresh()
      }
    } catch {
      toast({ title: 'Error', description: 'Network error finalizing run', variant: 'destructive' })
    } finally {
      setLoadingRunId(null)
    }
  }

  if (!runs.length) return null

  return (
    <div className="space-y-3">
      <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
        Active Payroll Batches
      </div>

      <div className="space-y-3">
        {runs.map((run) => {
          const exceptionCount = run.exceptions.length
          const isDraft = run.status === 'DRAFT'
          const isProcessed = run.status === 'PROCESSED'
          const canRevert = isSuperAdmin && isProcessed

          return (
            <Card key={run.id} className="border shadow-sm">
              <CardHeader className="py-3 px-4 flex flex-row items-center justify-between space-y-0 border-b">
                <div className="flex items-center gap-3">
                  <div className="font-semibold text-sm">
                    {run.companyName} — {MONTHS[run.month - 1]} {run.year}
                  </div>
                  {statusBadge(run.status)}
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-xs text-muted-foreground">
                    Net: <span className="font-bold text-foreground">{fmtMoney(run.totalNet)}</span>
                  </div>

                  {/* Actions for Run */}
                  <div className="flex items-center gap-2">
                    {isDraft && (
                      <Button
                        size="sm"
                        disabled={loadingRunId === run.id || exceptionCount > 0}
                        onClick={() => processRun(run.id)}
                        className="h-7 text-xs bg-teal-700 hover:bg-teal-800 disabled:opacity-50"
                        title={exceptionCount > 0 ? `Cannot process: ${exceptionCount} unresolved attendance exception(s)` : 'Process run'}
                      >
                        {loadingRunId === run.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                        ) : (
                          <Play className="h-3.5 w-3.5 mr-1" />
                        )}
                        Process Run
                      </Button>
                    )}

                    {/* F2: Revert modal for Super Admin */}
                    {canRevert && (
                      <Dialog
                        open={revertDialogOpen[run.id] || false}
                        onOpenChange={(open) => setRevertDialogOpen((prev) => ({ ...prev, [run.id]: open }))}
                      >
                        <DialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={loadingRunId === run.id}
                            className="h-7 text-xs text-amber-700 border-amber-300 hover:bg-amber-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5 mr-1" /> Revert
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="sm:max-w-sm">
                          <DialogHeader>
                            <DialogTitle>Revert Payroll Run to Draft</DialogTitle>
                          </DialogHeader>
                          <p className="text-xs text-muted-foreground">
                            Reverting unlocks attendance for {MONTHS[run.month - 1]} {run.year} and releases any applied adjustments back to PENDING.
                          </p>
                          <div className="space-y-3 mt-2">
                            <div className="space-y-1.5">
                              <Label className="text-xs">Reason for Revert (Minimum 5 characters)</Label>
                              <Input
                                value={revertReasons[run.id] || ''}
                                onChange={(e) =>
                                  setRevertReasons((prev) => ({ ...prev, [run.id]: e.target.value }))
                                }
                                placeholder="e.g. Revised attendance received from branch"
                                className="text-xs"
                              />
                            </div>
                            <Button
                              disabled={loadingRunId === run.id || (revertReasons[run.id] || '').trim().length < 5}
                              onClick={() => handleRevert(run.id)}
                              className="w-full bg-amber-700 hover:bg-amber-800 text-white text-xs"
                            >
                              {loadingRunId === run.id && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
                              Confirm Revert to Draft
                            </Button>
                          </div>
                        </DialogContent>
                      </Dialog>
                    )}

                    {isProcessed && isSuperAdmin && (
                      <Button
                        size="sm"
                        disabled={loadingRunId === run.id}
                        onClick={() => markPaid(run.id)}
                        className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        {loadingRunId === run.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                        )}
                        Mark Paid
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>

              {/* F1: Exceptions Panel */}
              {isDraft && exceptionCount > 0 && (
                <CardContent className="p-3 bg-amber-50/50 border-t border-amber-200/60">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-amber-200/50">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                      Attendance Exceptions ({exceptionCount} missing attendance records)
                    </div>
                    <span className="text-[11px] text-amber-700 font-medium">
                      Process action disabled until all exceptions are resolved
                    </span>
                  </div>

                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {run.exceptions.map((item) => {
                      const itemKey = `${run.id}-${item.employeeId}-${item.date}`
                      const isItemResolving = resolvingKey === itemKey

                      return (
                        <div
                          key={itemKey}
                          className="flex items-center justify-between gap-3 p-2 bg-white rounded border border-amber-200 text-xs shadow-2xs"
                        >
                          <div>
                            <span className="font-semibold text-foreground">
                              {item.employeeName || item.employeeId}
                            </span>{' '}
                            {item.employeeCode && (
                              <span className="text-muted-foreground font-mono">({item.employeeCode})</span>
                            )}
                            <span className="ml-2 text-amber-800 font-medium">Date: {item.date}</span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isItemResolving}
                              onClick={() => resolveException(run.id, item, 'MARK_LOP')}
                              className="h-6 px-2 text-[11px] text-red-700 border-red-200 hover:bg-red-50 hover:text-red-800"
                            >
                              Mark LOP
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isItemResolving}
                              onClick={() => resolveException(run.id, item, 'REGULARIZE')}
                              className="h-6 px-2 text-[11px] text-emerald-700 border-emerald-200 hover:bg-emerald-50 hover:text-emerald-800"
                            >
                              Regularize
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isItemResolving}
                              onClick={() => resolveException(run.id, item, 'REGULARIZE_HALF_DAY')}
                              className="h-6 px-2 text-[11px] text-teal-700 border-teal-200 hover:bg-teal-50 hover:text-teal-800"
                            >
                              Half Day
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </CardContent>
              )}
            </Card>
          )
        })}
      </div>
    </div>
  )
}
