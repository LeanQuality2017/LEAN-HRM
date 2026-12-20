'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Eye, EyeOff, Loader2, RefreshCw } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'

interface HistoryVersion {
  id: string
  versionNumber: number
  lifecycleState: 'SCHEDULED' | 'ACTIVE' | 'SUPERSEDED'
  effectiveFrom: string
  effectiveTo: string | null
  isInitialSetup: boolean
  monthlyBasic: string
  monthlyGross: string
  monthlyFixedDeductions: string
  annualizedGross: string
  preStatutoryBalance: string
  previousMonthlyGross: string | null
  incrementAmount: string | null
  incrementPercentage: string | null
  approvedByName: string | null
  approvedAt: string | null
  changeReason: string | null
  isLegacyUnscoped: boolean
  components: Array<{
    id: string
    code: string
    displayName: string
    type: 'EARNING' | 'DEDUCTION'
    calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
    percentageValue: string | null
    percentageBasis: string | null
    resolvedAmount: string
  }>
}

interface HistoryPayload {
  company: { id: string; code: string; name: string }
  employee: { id: string; employeeCode: string; designation: string; name: string }
  versions: HistoryVersion[]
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
  if (!amountStr) return '—'
  if (amountStr.startsWith('-')) return formatInr(amountStr)
  if (amountStr === '0.00' || amountStr === '0') return formatInr('0.00')
  return `+${formatInr(amountStr)}`
}

function trimDecimalZeros(raw: string): string {
  return raw.includes('.') ? raw.replace(/\.?0+$/, '') : raw
}

function formatDateDDMMMYYYY(iso: string | null | undefined): string {
  if (!iso) return 'Not recorded'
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

function lifecycleLabel(state: HistoryVersion['lifecycleState']): string {
  if (state === 'ACTIVE') return 'Active'
  if (state === 'SCHEDULED') return 'Scheduled'
  return 'Superseded'
}

function lifecycleClass(state: HistoryVersion['lifecycleState']): string {
  if (state === 'ACTIVE') return 'text-success font-medium'
  if (state === 'SCHEDULED') return 'text-info font-medium'
  return 'text-muted-foreground font-medium'
}

export function SalaryHistoryDrawer({
  open,
  companyId,
  employeeId,
  initialRevealed,
  onClose,
}: {
  open: boolean
  companyId: string | null
  employeeId: string | null
  initialRevealed: boolean
  onClose: () => void
}) {
  const [data, setData] = useState<HistoryPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [revealed, setRevealed] = useState(initialRevealed)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const fetchHistory = useCallback(async (cid: string, eid: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/salary-structures/history?companyId=${encodeURIComponent(cid)}&employeeId=${encodeURIComponent(eid)}`,
        { cache: 'no-store' }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setData(null)
        setError(json.error || 'Could not load salary revision history.')
      } else {
        setData(json.data)
        const firstId = json.data?.versions?.[0]?.id ?? null
        setExpandedId(firstId)
      }
    } catch {
      setError('Network error while loading salary revision history.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open || !companyId || !employeeId) return
    setRevealed(initialRevealed)
    void fetchHistory(companyId, employeeId)
  }, [open, companyId, employeeId, initialRevealed, fetchHistory])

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

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-[580px] data-[state=open]:duration-150 data-[state=closed]:duration-150 motion-reduce:transition-none motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none"
      >
        <SheetHeader className="shrink-0 border-b border-border px-5 py-4 pr-12 text-left">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <SheetTitle className="text-lg font-semibold text-foreground">
                Salary History
              </SheetTitle>
              <SheetDescription className="text-xs text-muted-foreground">
                {data ? (
                  <>
                    <span className="font-medium text-foreground">{data.employee.name}</span>
                    {' · '}
                    <span className="font-mono">{data.employee.employeeCode}</span>
                    {' · '}
                    <span>{data.company.code}</span>
                  </>
                ) : (
                  'Approved salary versions ordered chronologically.'
                )}
              </SheetDescription>
            </div>
            {data && data.versions.length > 0 && (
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

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 space-y-4">
          {loading && (
            <div aria-busy="true" className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading approved salary history...</span>
            </div>
          )}

          {error && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              <span>{error}</span>
              {companyId && employeeId && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void fetchHistory(companyId, employeeId)}
                  className="h-9 gap-1 rounded-[6px] text-foreground"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </Button>
              )}
            </div>
          )}

          {!loading && !error && data && data.versions.length === 0 && (
            <div className="rounded-[6px] border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
              No approved salary history exists yet for this employee in {data.company.code}.
            </div>
          )}

          {!loading && !error && data && data.versions.length > 0 && (
            <div className="divide-y divide-border rounded-[6px] border border-border bg-card">
              {data.versions.map((ver) => {
                const isOpen = expandedId === ver.id
                return (
                  <div key={ver.id} className="text-sm">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedId(isOpen ? null : ver.id)}
                      className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-background/60 motion-reduce:transition-none"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-medium tabular-nums text-foreground">
                            {formatDateDDMMMYYYY(ver.effectiveFrom)}
                          </span>
                          <span className={`text-xs ${lifecycleClass(ver.lifecycleState)}`}>
                            {lifecycleLabel(ver.lifecycleState)}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            v{ver.versionNumber}
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {ver.isInitialSetup ? (
                            'Initial salary configuration'
                          ) : (
                            <>
                              {renderMoney(ver.incrementAmount, true)}
                              {' · '}
                              {revealed && ver.incrementPercentage !== null
                                ? `${Number(ver.incrementPercentage) > 0 ? '+' : ''}${ver.incrementPercentage}%`
                                : <span aria-label="Hidden percentage">••••</span>}
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono font-semibold tabular-nums text-foreground">
                          {renderMoney(ver.monthlyGross)}
                        </span>
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="space-y-3 border-t border-border bg-background/40 px-4 py-3.5 text-xs">
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                          <div>
                            <dt className="text-muted-foreground">Approved By</dt>
                            <dd className="text-foreground">{ver.approvedByName ?? 'Not recorded'}</dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Approved Date</dt>
                            <dd className="font-mono tabular-nums text-foreground">
                              {formatDateDDMMMYYYY(ver.approvedAt)}
                            </dd>
                          </div>
                          {ver.changeReason && (
                            <div className="col-span-2">
                              <dt className="text-muted-foreground">Change Reason</dt>
                              <dd className="text-foreground">{ver.changeReason}</dd>
                            </div>
                          )}
                        </dl>

                        <div className="divide-y divide-border rounded-[6px] border border-border bg-card">
                          {ver.components.map((comp) => (
                            <div key={comp.id} className="flex items-center justify-between gap-2 px-3 py-2">
                              <div className="min-w-0">
                                <p className="font-medium text-foreground">{comp.displayName}</p>
                                <p
                                  className="text-[11px] text-muted-foreground"
                                  aria-label={!revealed && comp.calculationType === 'PERCENTAGE' ? 'Hidden calculation percentage' : undefined}
                                >
                                  {comp.type === 'DEDUCTION' ? 'Deduction' : 'Earning'}
                                  {comp.calculationType === 'PERCENTAGE' && comp.percentageValue
                                    ? revealed
                                      ? ` · ${trimDecimalZeros(comp.percentageValue)}% of ${comp.percentageBasis ?? 'Basic'}`
                                      : ` · •••% of ${comp.percentageBasis ?? 'Basic'}`
                                    : ' · Fixed'}
                                </p>
                              </div>
                              <span className="shrink-0 font-mono tabular-nums text-foreground">
                                {comp.type === 'DEDUCTION' ? '-' : ''}
                                {renderMoney(comp.resolvedAmount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-border bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="h-11 rounded-[6px] text-foreground"
            >
              Close
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
