'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, Eye, EyeOff, Loader2, RefreshCw } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'

interface ComparisonResponse {
  proposalId: string
  companyId: string
  employeeId: string
  company: { id: string; code: string; name: string }
  employee: { id: string; employeeCode: string; designation: string; name: string }
  status: string
  version: number
  isDraftComplete: boolean
  isInitialSetup: boolean
  previousStructureId: string | null
  previousEffectiveFrom: string | null
  effectiveFrom: string | null
  changeReason: string | null
  preparedByName: string | null
  submittedByName: string | null
  submittedAt: string | null
  reviewedByName: string | null
  reviewedAt: string | null
  reviewComment: string | null
  canReview: boolean
  reviewBlockedReason: string | null
  detailedComparison: {
    isInitialSetup: boolean
    isReduction: boolean
    isRedistribution: boolean
    previousMonthlyBasic: string | null
    proposedMonthlyBasic: string
    previousMonthlyGross: string | null
    proposedMonthlyGross: string
    monthlyDifference: string | null
    previousAnnualizedGross: string | null
    proposedAnnualizedGross: string
    annualizedDifference: string | null
    incrementPercentage: string | null
    previousFixedDeductions: string | null
    proposedFixedDeductions: string
    previousPreStatutoryBalance: string | null
    proposedPreStatutoryBalance: string
    componentRows: Array<{
      code: string
      displayName: string
      type: 'EARNING' | 'DEDUCTION'
      status: 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED'
      previousAmount: string | null
      proposedAmount: string | null
      difference: string
      calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
      percentageValue: string | null
      percentageBasis: string | null
    }>
  }
}

function formatInr(amountStr: string | null | undefined): string {
  if (!amountStr || amountStr.trim() === '') return '—'
  const isNeg = amountStr.startsWith('-')
  const unsigned = isNeg ? amountStr.slice(1) : amountStr
  const [intRaw, decRaw = '00'] = unsigned.split('.')
  const intPart = intRaw || '0'
  const lastThree = intPart.slice(-3)
  const leading = intPart.slice(0, -3)
  const grouped = leading
    ? `${leading.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${lastThree}`
    : lastThree
  return `${isNeg ? '-' : ''}₹${grouped}.${decRaw.padEnd(2, '0').slice(0, 2)}`
}

function formatSignedInr(amountStr: string | null | undefined): string {
  if (!amountStr || amountStr.trim() === '') return '—'
  if (amountStr.startsWith('-')) return formatInr(amountStr)
  if (amountStr === '0.00' || amountStr === '0') return formatInr('0.00')
  return `+${formatInr(amountStr)}`
}

function trimDecimalZeros(raw: string): string {
  return raw.includes('.') ? raw.replace(/\.?0+$/, '') : raw
}

const COMP_STATUS_LABEL: Record<string, string> = {
  ADDED: 'Added',
  REMOVED: 'Removed',
  CHANGED: 'Changed',
  UNCHANGED: 'Unchanged',
}

function compStatusClass(status: string): string {
  switch (status) {
    case 'ADDED':
      return 'text-success font-medium'
    case 'REMOVED':
      return 'text-destructive font-medium'
    case 'CHANGED':
      return 'text-warning font-medium'
    default:
      return 'text-muted-foreground'
  }
}

function formatDateDDMMMYYYY(iso: string | null | undefined): string {
  if (!iso) return '—'
  try {
    const datePart = iso.slice(0, 10)
    const [y, m, d] = datePart.split('-').map(Number)
    if (!y || !m || !d) return iso
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
      timeZone: 'UTC',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return iso.slice(0, 10)
  }
}

function deriveProposedPostApprovalStatus(effectiveFrom: string | null): string {
  if (!effectiveFrom) return 'Approved'
  const eff = new Date(`${effectiveFrom}T00:00:00.000Z`).getTime()
  const now = Date.now()
  return eff > now ? 'Scheduled' : 'Active'
}

export function ReviewSalaryDrawer({
  open,
  proposalId,
  initialRevealed,
  onClose,
  onCompleted,
}: {
  open: boolean
  proposalId: string | null
  initialRevealed: boolean
  onClose: () => void
  onCompleted: () => void
}) {
  const [data, setData] = useState<ComparisonResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(initialRevealed)

  const [mode, setMode] = useState<'review' | 'confirm-approve' | 'confirm-reject'>('review')
  const [reviewComment, setReviewComment] = useState('')
  const [reductionConfirmed, setReductionConfirmed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)

  const fetchComparison = useCallback(async (id: string) => {
    setLoading(true)
    setLoadError(null)
    setActionError(null)
    try {
      const res = await fetch(`/api/salary-structures/${encodeURIComponent(id)}/compare`, {
        cache: 'no-store',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setData(null)
        setLoadError(json.error || 'Failed to load salary comparison.')
      } else {
        setData(json.data)
        setMode('review')
        setReductionConfirmed(false)
      }
    } catch {
      setLoadError('Network error while loading salary comparison.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open || !proposalId) return
    setRevealed(initialRevealed)
    setMode('review')
    setReviewComment('')
    setReductionConfirmed(false)
    setActionError(null)
    setActionSuccess(null)
    void fetchComparison(proposalId)
  }, [open, proposalId, initialRevealed, fetchComparison])

  const renderMoney = (val: string | null | undefined, signed = false) => {
    if (!val) return <span className="text-muted-foreground">—</span>
    if (!revealed) {
      return (
        <span aria-label="Hidden salary amount" className="tracking-widest text-muted-foreground">
          ••••••
        </span>
      )
    }
    return <span>{signed ? formatSignedInr(val) : formatInr(val)}</span>
  }

  const handleApprove = async () => {
    if (!data || submitting) return
    if (data.detailedComparison.isReduction && !reductionConfirmed) {
      setActionError('Confirm that you intend to approve this salary reduction.')
      return
    }
    setSubmitting(true)
    setActionError(null)
    try {
      const res = await fetch(`/api/salary-structures/${encodeURIComponent(data.proposalId)}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: data.version,
          expectedPreviousStructureId: data.previousStructureId,
          ...(data.detailedComparison.isReduction ? { confirmSalaryReduction: reductionConfirmed } : {}),
          reviewComment: reviewComment.trim() || null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setActionError(json.error || 'Could not approve salary proposal.')
        return
      }
      setActionSuccess('Salary proposal approved.')
      onCompleted()
      onClose()
    } catch {
      setActionError('Network error while approving salary proposal.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleReject = async () => {
    if (!data || submitting) return
    setSubmitting(true)
    setActionError(null)
    try {
      const res = await fetch(`/api/salary-structures/${encodeURIComponent(data.proposalId)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: data.version,
          reviewComment: reviewComment.trim() || null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setActionError(json.error || 'Could not reject salary proposal.')
        return
      }
      setActionSuccess('Salary proposal rejected.')
      onCompleted()
      onClose()
    } catch {
      setActionError('Network error while rejecting salary proposal.')
    } finally {
      setSubmitting(false)
    }
  }

  const cmp = data?.detailedComparison

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next && !submitting) onClose() }}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-[680px] data-[state=open]:duration-150 data-[state=closed]:duration-150 motion-reduce:transition-none motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none"
      >
        <SheetHeader className="shrink-0 border-b border-border px-5 py-4 pr-12 text-left">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <SheetTitle className="text-lg font-semibold text-foreground">
                {mode === 'confirm-approve'
                  ? 'Confirm Approval'
                  : mode === 'confirm-reject'
                    ? 'Confirm Rejection'
                    : 'Review Salary Revision'}
              </SheetTitle>
              <SheetDescription className="text-xs text-muted-foreground">
                {data ? (
                  <>
                    <span className="font-medium text-foreground">{data.employee.name}</span>
                    {' · '}
                    <span className="font-mono">{data.employee.employeeCode}</span>
                    {' · '}
                    <span>{data.company.code}</span>
                    {' · '}
                    <span>{data.employee.designation}</span>
                  </>
                ) : (
                  'Authoritative comparison against approved baseline.'
                )}
              </SheetDescription>
            </div>
            {data && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRevealed((p) => !p)}
                aria-pressed={revealed}
                aria-label={revealed ? 'Hide salary amounts' : 'Reveal salary amounts'}
                className="h-9 shrink-0 gap-1.5 rounded-[6px] border-border bg-card px-2.5 text-xs text-foreground transition-transform duration-150 hover:bg-muted active:scale-[0.98] motion-reduce:transition-none"
              >
                {revealed ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>{revealed ? 'Hide' : 'Show'}</span>
              </Button>
            )}
          </div>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-8 space-y-5">
          {loading && (
            <div aria-busy="true" className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading authoritative comparison...</span>
            </div>
          )}

          {loadError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              <span>{loadError}</span>
              {proposalId && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void fetchComparison(proposalId)}
                  className="h-9 gap-1 rounded-[6px] text-foreground"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </Button>
              )}
            </div>
          )}

          {actionError && (
            <div role="alert" className="flex items-start gap-2 rounded-[6px] border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-1">
                <p>{actionError}</p>
                {proposalId && /outdated|conflict|modified/i.test(actionError) && (
                  <button
                    type="button"
                    onClick={() => void fetchComparison(proposalId)}
                    className="text-xs font-medium underline underline-offset-2"
                  >
                    Reload updated comparison
                  </button>
                )}
              </div>
            </div>
          )}

          {actionSuccess && (
            <div role="status" className="flex items-center gap-2 rounded-[6px] border border-success/40 bg-success/10 px-3.5 py-2.5 text-sm text-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {data && cmp && !loading && (
            <>
              {/* Proposal Metadata */}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-b border-border pb-4 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Status</dt>
                  <dd className="mt-0.5 font-medium text-warning">Pending Approval</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Effective Date</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                    {formatDateDDMMMYYYY(data.effectiveFrom)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Prepared By</dt>
                  <dd className="mt-0.5 text-foreground">{data.preparedByName ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Submitted By</dt>
                  <dd className="mt-0.5 text-foreground">{data.submittedByName ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Submitted Date</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                    {formatDateDDMMMYYYY(data.submittedAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Baseline Effective</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                    {data.previousEffectiveFrom ? formatDateDDMMMYYYY(data.previousEffectiveFrom) : 'Initial setup'}
                  </dd>
                </div>
              </dl>

              {data.reviewBlockedReason && (
                <div className="flex items-start gap-2 rounded-[6px] border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-foreground">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                  <span>{data.reviewBlockedReason}</span>
                </div>
              )}

              {mode === 'review' && (
                <>
                  {/* Component-Level Comparison */}
                  <section className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">Salary Comparison</h3>
                      <span className="text-xs text-muted-foreground">
                        {cmp.isInitialSetup
                          ? 'Initial salary configuration'
                          : cmp.isRedistribution
                            ? 'Component redistribution (unchanged gross)'
                            : cmp.isReduction
                              ? 'Salary reduction'
                              : 'Salary revision'}
                      </span>
                    </div>

                    {/* Desktop 4-column table */}
                    <div className="hidden overflow-x-auto rounded-[6px] border border-border sm:block">
                      <table className="w-full border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-border bg-background/60 text-xs font-medium text-muted-foreground">
                            <th className="px-3.5 py-2.5">Component</th>
                            <th className="px-3.5 py-2.5 text-right">Current</th>
                            <th className="px-3.5 py-2.5 text-right">Proposed</th>
                            <th className="px-3.5 py-2.5 text-right">Difference</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {cmp.componentRows.map((row) => (
                            <tr key={`${row.type}:${row.code}`}>
                              <td className="px-3.5 py-2.5">
                                <div className="flex items-center gap-2">
                                  <span className="font-medium text-foreground">{row.displayName}</span>
                                  <span className={`text-[11px] ${compStatusClass(row.status)}`}>
                                    {COMP_STATUS_LABEL[row.status]}
                                  </span>
                                </div>
                                <div
                                  className="text-[11px] text-muted-foreground"
                                  aria-label={!revealed && row.calculationType === 'PERCENTAGE' ? 'Hidden calculation percentage' : undefined}
                                >
                                  {row.type === 'DEDUCTION' ? 'Deduction' : 'Earning'}
                                  {row.calculationType === 'PERCENTAGE' && row.percentageValue
                                    ? revealed
                                      ? ` · ${trimDecimalZeros(row.percentageValue)}% of ${row.percentageBasis ?? 'Basic'}`
                                      : ` · •••% of ${row.percentageBasis ?? 'Basic'}`
                                    : ' · Fixed'}
                                </div>
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                                {renderMoney(row.previousAmount)}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-foreground">
                                {renderMoney(row.proposedAmount)}
                              </td>
                              <td className={`px-3.5 py-2.5 text-right font-mono tabular-nums ${compStatusClass(row.status)}`}>
                                {renderMoney(row.difference, true)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile stacked comparison */}
                    <div className="divide-y divide-border rounded-[6px] border border-border sm:hidden">
                      {cmp.componentRows.map((row) => (
                        <div key={`${row.type}:${row.code}`} className="space-y-1.5 px-3.5 py-3 text-sm">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">{row.displayName}</span>
                            <span className={`text-[11px] ${compStatusClass(row.status)}`}>
                              {COMP_STATUS_LABEL[row.status]}
                            </span>
                          </div>
                          {row.calculationType === 'PERCENTAGE' && row.percentageValue && (
                            <p
                              className="text-[11px] text-muted-foreground"
                              aria-label={!revealed ? 'Hidden calculation percentage' : undefined}
                            >
                              {revealed
                                ? `${trimDecimalZeros(row.percentageValue)}% of ${row.percentageBasis ?? 'Basic'}`
                                : `•••% of ${row.percentageBasis ?? 'Basic'}`}
                            </p>
                          )}
                          <dl className="grid grid-cols-3 gap-2 pt-1 text-xs">
                            <div>
                              <dt className="text-muted-foreground">Current</dt>
                              <dd className="font-mono tabular-nums text-foreground">
                                {renderMoney(row.previousAmount)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">Proposed</dt>
                              <dd className="font-mono tabular-nums text-foreground">
                                {renderMoney(row.proposedAmount)}
                              </dd>
                            </div>
                            <div className="text-right">
                              <dt className="text-muted-foreground">Diff</dt>
                              <dd className={`font-mono tabular-nums ${compStatusClass(row.status)}`}>
                                {renderMoney(row.difference, true)}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Monthly & Annualized Summary */}
                  <section className="space-y-2 border-t border-border pt-4">
                    <h3 className="text-sm font-semibold text-foreground">Summary Comparison</h3>
                    <dl className="divide-y divide-border rounded-[6px] border border-border bg-background/60 px-3.5 text-sm">
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">Monthly Gross</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {renderMoney(cmp.previousMonthlyGross)}
                          {' → '}
                          <span className="font-semibold">{renderMoney(cmp.proposedMonthlyGross)}</span>
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">Monthly Difference</dt>
                        <dd className={`font-mono tabular-nums font-medium ${cmp.isReduction ? 'text-destructive' : cmp.monthlyDifference && cmp.monthlyDifference !== '0.00' ? 'text-success' : 'text-foreground'}`}>
                          {cmp.isInitialSetup ? (
                            <span className="font-sans text-xs text-muted-foreground">Initial salary configuration</span>
                          ) : (
                            renderMoney(cmp.monthlyDifference, true)
                          )}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">Annualized Gross (×12)</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {renderMoney(cmp.previousAnnualizedGross)}
                          {' → '}
                          {renderMoney(cmp.proposedAnnualizedGross)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">Annualized Difference</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {cmp.isInitialSetup ? '—' : renderMoney(cmp.annualizedDifference, true)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">Increment / Change</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {cmp.isInitialSetup || cmp.incrementPercentage === null ? (
                            <span className="font-sans text-xs text-muted-foreground">Initial salary configuration</span>
                          ) : revealed ? (
                            `${Number(cmp.incrementPercentage) > 0 ? '+' : ''}${cmp.incrementPercentage}%`
                          ) : (
                            <span aria-label="Hidden percentage" className="tracking-widest text-muted-foreground">••••</span>
                          )}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <dt className="text-muted-foreground">Fixed Deductions</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {renderMoney(cmp.previousFixedDeductions)}
                          {' → '}
                          {renderMoney(cmp.proposedFixedDeductions)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <dt className="font-medium text-foreground">Pre-statutory Balance</dt>
                        <dd className="font-mono font-semibold tabular-nums text-foreground">
                          {renderMoney(cmp.previousPreStatutoryBalance)}
                          {' → '}
                          {renderMoney(cmp.proposedPreStatutoryBalance)}
                        </dd>
                      </div>
                    </dl>
                    <p className="text-[11px] text-muted-foreground">
                      Annualized gross is Monthly Gross × 12 (not CTC). Pre-statutory balance excludes PF, ESI, PT, TDS, and attendance adjustments.
                    </p>
                  </section>

                  {/* Optional Change Reason (Preparer's note) */}
                  <section className="space-y-1 border-t border-border pt-4 text-sm">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      Preparer Change Reason (optional)
                    </h3>
                    <p className="text-foreground">
                      {data.changeReason?.trim() ? data.changeReason : 'No change reason provided.'}
                    </p>
                  </section>
                </>
              )}

              {mode === 'confirm-approve' && (
                <div className="space-y-4">
                  <p className="text-sm text-foreground">
                    Confirm approval of this salary revision. Once approved, it becomes immutable and cannot be edited.
                  </p>

                  <dl className="divide-y divide-border rounded-[6px] border border-border bg-background/60 px-3.5 text-sm">
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Employee</dt>
                      <dd className="font-medium text-foreground">{data.employee.name}</dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Company</dt>
                      <dd className="font-mono text-foreground">{data.company.code}</dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Effective Date</dt>
                      <dd className="font-mono tabular-nums text-foreground">{formatDateDDMMMYYYY(data.effectiveFrom)}</dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Proposed Monthly Gross</dt>
                      <dd className="font-mono font-semibold tabular-nums text-foreground">
                        {renderMoney(cmp.proposedMonthlyGross)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Revision Amount</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {cmp.isInitialSetup ? 'Initial salary configuration' : renderMoney(cmp.monthlyDifference, true)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Status After Approval</dt>
                      <dd className="font-medium text-foreground">
                        {deriveProposedPostApprovalStatus(data.effectiveFrom)}
                      </dd>
                    </div>
                  </dl>

                  {cmp.isReduction && (
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-[6px] border border-destructive/40 bg-destructive/5 p-3 text-sm text-foreground">
                      <input
                        type="checkbox"
                        checked={reductionConfirmed}
                        onChange={(e) => setReductionConfirmed(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-destructive"
                      />
                      <span>
                        I confirm this proposal reduces monthly gross salary and is intentionally approved.
                      </span>
                    </label>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="approve-review-comment" className="text-xs font-medium text-foreground">
                      Reviewer Note (optional)
                    </Label>
                    <textarea
                      id="approve-review-comment"
                      rows={2}
                      maxLength={500}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="Optional note recorded with approval"
                      className="w-full rounded-[6px] border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>
                </div>
              )}

              {mode === 'confirm-reject' && (
                <div className="space-y-4">
                  <p className="text-sm text-foreground">
                    Reject this proposal so the preparer can revise and resubmit. The proposal and audit history are preserved.
                  </p>
                  <div className="space-y-1.5">
                    <Label htmlFor="reject-review-comment" className="text-xs font-medium text-foreground">
                      Reviewer Rejection Feedback (optional)
                    </Label>
                    <textarea
                      id="reject-review-comment"
                      rows={3}
                      maxLength={500}
                      autoFocus
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="Optional feedback shown to the proposal preparer"
                      className="w-full rounded-[6px] border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 border-t border-border bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {data?.canReview ? (
            mode === 'review' ? (
              <div className="flex items-center justify-between gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setActionError(null)
                    setMode('confirm-reject')
                  }}
                  className="h-11 rounded-[6px] border-destructive/40 bg-card text-destructive transition-transform duration-150 hover:bg-destructive/10 active:scale-[0.98] motion-reduce:transition-none"
                >
                  Reject
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setActionError(null)
                    setMode('confirm-approve')
                  }}
                  className="h-11 rounded-[6px] bg-foreground text-background transition-transform duration-150 hover:bg-foreground/90 active:scale-[0.98] motion-reduce:transition-none"
                >
                  Approve Salary
                </Button>
              </div>
            ) : mode === 'confirm-approve' ? (
              <div className="flex items-center justify-between gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => setMode('review')}
                  className="h-11 rounded-[6px] text-foreground transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
                >
                  Back
                </Button>
                <Button
                  type="button"
                  disabled={submitting}
                  onClick={handleApprove}
                  className="h-11 rounded-[6px] bg-foreground text-background transition-transform duration-150 hover:bg-foreground/90 active:scale-[0.98] motion-reduce:transition-none"
                >
                  {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
                  Confirm Approval
                </Button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => setMode('review')}
                  className="h-11 rounded-[6px] text-foreground transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
                >
                  Back
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={submitting}
                  onClick={handleReject}
                  className="h-11 rounded-[6px] transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
                >
                  {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
                  Confirm Rejection
                </Button>
              </div>
            )
          ) : (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">
                {data?.reviewBlockedReason ?? 'Read-only view.'}
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="h-11 rounded-[6px] text-foreground"
              >
                Close
              </Button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
