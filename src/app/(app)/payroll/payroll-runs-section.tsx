'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import { fmtMoney, PAYROLL_PAYMENT_MODES, PAYROLL_REASON_MIN, type PayrollPaymentMode } from '@/lib/constants'
import { AlertTriangle, RotateCcw, CheckCircle2, Loader2, Play, RefreshCw } from 'lucide-react'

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
  totalNet: string
  totalGross: string
  totalDeductions: string
  paymentMode?: string | null
  paymentReference?: string | null
  paidByName?: string | null
  exceptions: AttendanceExceptionItem[]
}

function getPaymentReferenceMeta(mode: PayrollPaymentMode): { label: string; hint: string; placeholder: string } {
  if (mode === 'CASH') {
    return {
      label: 'Cash voucher no.',
      hint: 'Enter the signed cash disbursement voucher number.',
      placeholder: 'e.g. CV-2026-0042',
    }
  }
  if (mode === 'UPI') {
    return {
      label: 'UPI transaction id',
      hint: 'Enter the 12-digit UPI / NPCI transaction reference.',
      placeholder: 'e.g. 432198765432',
    }
  }
  return {
    label: 'Bank UTR / Cheque no.',
    hint: 'Enter the bank UTR, NEFT/RTGS/IMPS ref, or cheque number.',
    placeholder: 'e.g. HDFC261120001234',
  }
}

export function PayrollRunsSection({
  runs: initialRuns,
  isSuperAdmin,
  isCompanyAdmin,
  userEmail = '',
}: {
  runs: PayrollRunData[]
  isSuperAdmin: boolean
  isCompanyAdmin: boolean
  userEmail?: string
}) {
  const router = useRouter()
  const [resolvedExceptionKeys, setResolvedExceptionKeys] = useState<Record<string, boolean>>({})
  const [loadingRunId, setLoadingRunId] = useState<string | null>(null)
  const [recalcDialogOpen, setRecalcDialogOpen] = useState<Record<string, boolean>>({})
  const [recalcError, setRecalcError] = useState<Record<string, string | null>>({})
  const recalcInFlightRef = useRef<string | null>(null)
  const [revertDialogOpen, setRevertDialogOpen] = useState<Record<string, boolean>>({})
  const [revertReasons, setRevertReasons] = useState<Record<string, string>>({})
  const [resolvingKey, setResolvingKey] = useState<string | null>(null)
  const [paidDialogRunId, setPaidDialogRunId] = useState<string | null>(null)
  const [paidPassword, setPaidPassword] = useState('')
  const [paidPaymentMode, setPaidPaymentMode] = useState<PayrollPaymentMode>('BANK_TRANSFER')
  const [paidPaymentReference, setPaidPaymentReference] = useState('')
  const [paidError, setPaidError] = useState<string | null>(null)

  useEffect(() => {
    setResolvedExceptionKeys({})
  }, [initialRuns])

  const runs = initialRuns.map((r) => ({
    ...r,
    exceptions: r.exceptions.filter((e) => !resolvedExceptionKeys[`${r.id}-${e.employeeId}-${e.date}`]),
  }))

  function closePaidDialog() {
    setPaidDialogRunId(null)
    setPaidPassword('')
    setPaidPaymentMode('BANK_TRANSFER')
    setPaidPaymentReference('')
    setPaidError(null)
  }

  function statusText(s: string) {
    const map: Record<string, string> = {
      DRAFT: 'text-muted-foreground',
      LOCKED: 'text-foreground font-medium',
      PROCESSED: 'text-amber-700 font-medium',
      PAID: 'text-success font-medium',
    }
    return <span className={`text-xs font-medium ${map[s] || 'text-muted-foreground'}`}>{s}</span>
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

        setResolvedExceptionKeys((prev) => ({ ...prev, [key]: true }))
        router.refresh()
      }
    } catch {
      toast({ title: 'Error', description: 'Network error resolving exception', variant: 'destructive' })
    } finally {
      setResolvingKey(null)
    }
  }

  // Process a draft or locked run (adjacent forward transitions: DRAFT -> LOCKED -> PROCESSED)
  async function processRun(runId: string, currentStatus: string) {
    setLoadingRunId(runId)
    try {
      if (currentStatus === 'DRAFT') {
        const lockRes = await fetch(`/api/payroll?runId=${runId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'LOCKED' }),
        })
        const lockJson = await lockRes.json()
        if (!lockRes.ok) {
          toast({ title: 'Processing failed', description: lockJson.error, variant: 'destructive' })
          return
        }
      }

      const res = await fetch(`/api/payroll?runId=${runId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PROCESSED' }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Processing failed', description: json.error, variant: 'destructive' })
        router.refresh()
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

  // Recalculate a DRAFT run atomically from authoritative current inputs
  async function handleRecalculate(runId: string) {
    if (recalcInFlightRef.current) return
    recalcInFlightRef.current = runId
    setRecalcError((prev) => ({ ...prev, [runId]: null }))
    setLoadingRunId(runId)
    try {
      const res = await fetch(`/api/payroll/${runId}/recalculate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const json = (await res.json()) as {
        error?: string
        data?: {
          recalculatedCount?: number
          createdCount?: number
          removedCount?: number
          manualLinesPreserved?: number
        }
      }
      if (!res.ok) {
        const msg = json.error || 'Recalculation failed'
        setRecalcError((prev) => ({ ...prev, [runId]: msg }))
        toast({ title: 'Recalculation failed', description: msg, variant: 'destructive' })
      } else {
        const d = json.data
        const parts: string[] = []
        if (d?.recalculatedCount) parts.push(`${d.recalculatedCount} updated`)
        if (d?.createdCount) parts.push(`${d.createdCount} added`)
        if (d?.removedCount) parts.push(`${d.removedCount} removed`)
        if (d?.manualLinesPreserved) parts.push(`${d.manualLinesPreserved} manual preserved`)
        toast({
          title: 'Draft payroll recalculated',
          description: parts.length > 0 ? parts.join(', ') + '.' : 'Totals refreshed from current inputs.',
        })
        setRecalcDialogOpen((prev) => ({ ...prev, [runId]: false }))
        router.refresh()
      }
    } catch {
      const msg = 'Network error recalculating draft payroll'
      setRecalcError((prev) => ({ ...prev, [runId]: msg }))
      toast({ title: 'Error', description: msg, variant: 'destructive' })
    } finally {
      recalcInFlightRef.current = null
      setLoadingRunId(null)
    }
  }

  // F2: Revert a processed run
  async function handleRevert(runId: string) {
    const reason = revertReasons[runId] || ''
    if (reason.trim().length < PAYROLL_REASON_MIN) {
      toast({ title: 'Reason required', description: `Revert reason must be at least ${PAYROLL_REASON_MIN} characters.`, variant: 'destructive' })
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

  // Mark run as PAID with Super Admin step-up password confirmation
  async function submitMarkPaid(e: React.FormEvent) {
    e.preventDefault()
    if (!paidDialogRunId) return
    const targetRunId = paidDialogRunId
    const submittedPassword = paidPassword
    setPaidPassword('')
    setPaidError(null)
    setLoadingRunId(targetRunId)

    try {
      const res = await fetch(`/api/payroll?runId=${targetRunId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'PAID',
          paymentMode: paidPaymentMode,
          paymentReference: paidPaymentReference.trim(),
          email: userEmail,
          password: submittedPassword,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        const msg = json.error || 'Finalization failed'
        setPaidError(msg)
        toast({ title: 'Finalization failed', description: msg, variant: 'destructive' })
      } else {
        closePaidDialog()
        toast({ title: 'Run marked as PAID', description: 'Payroll run is now finalized and immutable.' })
        router.refresh()
      }
    } catch {
      setPaidError('Network error finalizing run')
      toast({ title: 'Error', description: 'Network error finalizing run', variant: 'destructive' })
    } finally {
      setLoadingRunId(null)
    }
  }

  if (!runs.length) return null

  const activePaidRun = paidDialogRunId ? runs.find((r) => r.id === paidDialogRunId) : null

  return (
    <div className="space-y-3">
      <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
        Active Payroll Batches
      </div>

      <div className="space-y-3">
        {runs.map((run) => {
          const exceptionCount = run.exceptions.length
          const isDraft = run.status === 'DRAFT'
          const isLocked = run.status === 'LOCKED'
          const isProcessed = run.status === 'PROCESSED'
          const canRecalculate = (isSuperAdmin || isCompanyAdmin) && isDraft
          const canRevert = (isSuperAdmin || isCompanyAdmin) && (isLocked || isProcessed)

          return (
            <Card key={run.id} className="border">
              <CardHeader className="py-3 px-4 flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b">
                <div className="flex items-center gap-3">
                  <div className="font-semibold text-sm">
                    {run.companyName} ({MONTHS[run.month - 1]} {run.year})
                  </div>
                  {statusText(run.status)}
                  {run.status === 'PAID' && (run.paymentMode || run.paymentReference || run.paidByName) && (
                    <span className="text-xs text-muted-foreground break-words">
                      {[
                        run.paymentMode ? `Paid via ${run.paymentMode}` : 'Paid',
                        run.paymentReference ? `Ref ${run.paymentReference}` : null,
                        run.paidByName ? `by ${run.paidByName}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                  <div className="text-xs text-muted-foreground tabular-nums">
                    Net: <span className="font-bold text-foreground">{fmtMoney(run.totalNet)}</span>
                  </div>

                  {/* Actions for Run */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {canRecalculate && (
                      <Dialog
                        open={recalcDialogOpen[run.id] || false}
                        onOpenChange={(open) => {
                          setRecalcDialogOpen((prev) => ({ ...prev, [run.id]: open }))
                          if (!open) setRecalcError((prev) => ({ ...prev, [run.id]: null }))
                        }}
                      >
                        <DialogTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={loadingRunId === run.id}
                            className="min-h-11 text-xs"
                          >
                            {loadingRunId === run.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5 mr-1" />
                            )}
                            Recalculate
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="sm:max-w-sm">
                          <DialogHeader>
                            <DialogTitle>Recalculate Draft Payroll</DialogTitle>
                            <DialogDescription>
                              Recalculate {run.companyName} ({MONTHS[run.month - 1]} {run.year}) from current attendance, leave, salary, and pending adjustments. Authorized manual line overrides will be preserved.
                            </DialogDescription>
                          </DialogHeader>
                          {recalcError[run.id] && (
                            <p role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
                              {recalcError[run.id]}
                            </p>
                          )}
                          <DialogFooter className="gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setRecalcDialogOpen((prev) => ({ ...prev, [run.id]: false }))}
                              disabled={loadingRunId === run.id}
                              className="min-h-11 text-xs"
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              disabled={loadingRunId === run.id}
                              onClick={() => void handleRecalculate(run.id)}
                              className="min-h-11 text-xs"
                            >
                              {loadingRunId === run.id && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
                              Confirm Recalculate
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    )}

                    {(isDraft || isLocked) && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={loadingRunId === run.id || exceptionCount > 0}
                        onClick={() => processRun(run.id, run.status)}
                        className="min-h-11 text-xs disabled:opacity-50"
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
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={loadingRunId === run.id}
                            className="min-h-11 text-xs text-amber-700 border-amber-300 hover:bg-amber-50"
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
                          <form
                            onSubmit={(e) => {
                              e.preventDefault()
                              void handleRevert(run.id)
                            }}
                            className="space-y-3 mt-2"
                          >
                            <div className="space-y-1.5">
                              <Label htmlFor={`revert-reason-${run.id}`} className="text-xs">Reason for Revert (Minimum {PAYROLL_REASON_MIN} characters)</Label>
                              <Input
                                id={`revert-reason-${run.id}`}
                                name="reason"
                                autoFocus
                                value={revertReasons[run.id] || ''}
                                onChange={(e) =>
                                  setRevertReasons((prev) => ({ ...prev, [run.id]: e.target.value }))
                                }
                                placeholder="e.g. Revised attendance received from branch"
                                className="text-xs min-h-11"
                              />
                            </div>
                            <div className="flex gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => setRevertDialogOpen((prev) => ({ ...prev, [run.id]: false }))}
                                disabled={loadingRunId === run.id}
                                className="min-h-11 text-xs"
                              >
                                Cancel
                              </Button>
                              <Button
                                type="submit"
                                disabled={loadingRunId === run.id || (revertReasons[run.id] || '').trim().length < PAYROLL_REASON_MIN}
                                className="flex-1 bg-amber-700 hover:bg-amber-800 text-white text-xs min-h-11"
                              >
                                {loadingRunId === run.id && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
                                Confirm Revert to Draft
                              </Button>
                            </div>
                          </form>
                        </DialogContent>
                      </Dialog>
                    )}

                    {isProcessed && isSuperAdmin && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={loadingRunId === run.id}
                        onClick={() => {
                          setPaidPassword('')
                          setPaidPaymentMode('BANK_TRANSFER')
                          setPaidPaymentReference('')
                          setPaidError(null)
                          setPaidDialogRunId(run.id)
                        }}
                        className="min-h-11 text-xs"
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
                <CardContent className="p-3 bg-muted/30 border-t border-border">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-border">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                      Attendance Exceptions (<span className="tabular-nums">{exceptionCount}</span> missing attendance records)
                    </div>
                    <span className="text-[11px] text-muted-foreground font-medium">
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
                          className="flex flex-wrap items-center justify-between gap-3 p-2 bg-card rounded border border-border text-xs"
                        >
                          <div>
                            <span className="font-semibold text-foreground">
                              {item.employeeName || item.employeeId}
                            </span>{' '}
                            {item.employeeCode && (
                              <span className="text-muted-foreground font-mono">({item.employeeCode})</span>
                            )}
                            <span className="ml-2 text-muted-foreground font-medium tabular-nums">Date: {item.date}</span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isItemResolving}
                              onClick={() => resolveException(run.id, item, 'MARK_LOP')}
                              className="min-h-11 px-3 text-[11px] text-destructive border-border hover:bg-muted"
                            >
                              {isItemResolving && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                              Mark LOP
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isItemResolving}
                              onClick={() => resolveException(run.id, item, 'REGULARIZE')}
                              className="min-h-11 px-3 text-[11px] text-foreground border-border hover:bg-muted"
                            >
                              {isItemResolving && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
                              Regularize
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isItemResolving}
                              onClick={() => resolveException(run.id, item, 'REGULARIZE_HALF_DAY')}
                              className="min-h-11 px-3 text-[11px] text-foreground border-border hover:bg-muted"
                            >
                              {isItemResolving && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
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

      <Dialog
        open={Boolean(paidDialogRunId)}
        onOpenChange={(open) => {
          if (!open) closePaidDialog()
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirm with password</DialogTitle>
            <DialogDescription>
              {activePaidRun
                ? `Finalize ${activePaidRun.companyName} (${MONTHS[activePaidRun.month - 1]} ${activePaidRun.year}) as PAID. Paid payroll runs are immutable.`
                : 'Enter your Super Admin password to mark this payroll run as PAID.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitMarkPaid} className="space-y-3">
            {userEmail && (
              <p className="text-xs text-muted-foreground">
                Signing as <span className="font-medium text-foreground">{userEmail}</span>
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="confirm-paid-mode">Payment mode</Label>
              <select
                id="confirm-paid-mode"
                name="paymentMode"
                value={paidPaymentMode}
                onChange={(e) => {
                  setPaidPaymentMode(e.target.value as PayrollPaymentMode)
                  if (paidError) setPaidError(null)
                }}
                className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {PAYROLL_PAYMENT_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-paid-reference">
                {getPaymentReferenceMeta(paidPaymentMode).label}
              </Label>
              <Input
                id="confirm-paid-reference"
                name="paymentReference"
                type="text"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                maxLength={120}
                value={paidPaymentReference}
                onChange={(e) => {
                  setPaidPaymentReference(e.target.value)
                  if (paidError) setPaidError(null)
                }}
                aria-describedby="confirm-paid-reference-hint"
                placeholder={getPaymentReferenceMeta(paidPaymentMode).placeholder}
                className="min-h-11"
              />
              <p id="confirm-paid-reference-hint" className="text-[11px] text-muted-foreground">
                {getPaymentReferenceMeta(paidPaymentMode).hint}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-paid-password">Password</Label>
              <Input
                id="confirm-paid-password"
                name="password"
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                value={paidPassword}
                onChange={(e) => {
                  setPaidPassword(e.target.value)
                  if (paidError) setPaidError(null)
                }}
                aria-invalid={Boolean(paidError)}
                aria-describedby={paidError ? 'confirm-paid-error' : undefined}
                placeholder="Enter your password"
                className="min-h-11"
              />
            </div>
            {paidError && (
              <p id="confirm-paid-error" role="alert" aria-live="polite" className="text-xs font-medium text-destructive">
                {paidError}
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={closePaidDialog} disabled={loadingRunId !== null} className="min-h-11">
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={loadingRunId !== null || !paidPassword || !paidPaymentMode || !paidPaymentReference.trim()}
                className="bg-success text-success-foreground hover:bg-success/90 min-h-11"
              >
                {loadingRunId !== null && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />}
                Confirm Paid
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
