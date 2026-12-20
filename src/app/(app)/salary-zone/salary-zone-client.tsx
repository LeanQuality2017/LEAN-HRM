'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  Building2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Printer,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import type {
  EmployeeSafePayslipRowDto,
  EmployeeSafeRevisionEntryDto,
  EmployeeSafeSalaryComponent,
  EmployeeSafeSalaryStructureDto,
  FinancialYearOption,
} from '@/lib/payroll/salary-zone'

interface CompanyOption {
  id: string
  name: string
  code: string
  designation: string
  isPrimary: boolean
}

type ActiveTab = 'structure' | 'payslips' | 'history'

const MASKED_MONEY = '₹ ••••••'
const MASKED_PERCENT = '•••%'

function formatInr(amount: string): string {
  const isNeg = amount.startsWith('-')
  const clean = isNeg ? amount.slice(1) : amount
  const [intPart, decPart] = clean.split('.')
  // Use standard Indian digit grouping cleanly without floating point conversion
  const indianInt = formatIndianInteger(intPart)
  return `${isNeg ? '-' : ''}₹ ${indianInt}${decPart && decPart !== '00' ? `.${decPart}` : ''}`
}

function formatIndianInteger(digits: string): string {
  const sanitized = digits.replace(/\D/g, '') || '0'
  if (sanitized.length <= 3) return sanitized
  const lastThree = sanitized.slice(-3)
  const rest = sanitized.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')
  return `${rest},${lastThree}`
}

function formatDisplayDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  if (!y || !m || !d) return isoDate
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${String(d).padStart(2, '0')} ${months[m - 1] ?? ''} ${y}`
}

function formatCalcLabel(comp: EmployeeSafeSalaryComponent, amountsVisible: boolean): string {
  if (comp.calculationType === 'PERCENTAGE' && comp.percentageValue) {
    if (!amountsVisible) {
      return `${MASKED_PERCENT} of ${comp.percentageBasis || 'BASIC'}`
    }
    const pct = comp.percentageValue.replace(/\.?0+$/, '')
    return `${pct}% of ${comp.percentageBasis || 'BASIC'}`
  }
  return 'Fixed amount'
}

export function SalaryZoneClient({
  hasEmployeeProfile,
  companies,
  initialCompanyId,
  currentFyStartYear,
}: {
  hasEmployeeProfile: boolean
  companies: CompanyOption[]
  initialCompanyId: string | null
  currentFyStartYear: number
}) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('structure')
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(initialCompanyId)
  const [amountsVisible, setAmountsVisible] = useState(false)

  // Structure state
  const [structure, setStructure] = useState<EmployeeSafeSalaryStructureDto | null>(null)
  const [structureLoading, setStructureLoading] = useState(hasEmployeeProfile)
  const [structureError, setStructureError] = useState<string | null>(null)
  const [downloadingPdf, setDownloadingPdf] = useState(false)
  const [pdfError, setPdfError] = useState<string | null>(null)

  // Payslips state
  const [selectedFy, setSelectedFy] = useState<number>(currentFyStartYear)
  const [availableFys, setAvailableFys] = useState<FinancialYearOption[]>([
    { startYear: currentFyStartYear, label: `FY ${currentFyStartYear}–${String((currentFyStartYear + 1) % 100).padStart(2, '0')}` },
  ])
  const [payslips, setPayslips] = useState<EmployeeSafePayslipRowDto[]>([])
  const [payslipsLoading, setPayslipsLoading] = useState(false)
  const [payslipsError, setPayslipsError] = useState<string | null>(null)
  const [payslipsLoadedFor, setPayslipsLoadedFor] = useState<string | null>(null)

  // Revision history state
  const [revisions, setRevisions] = useState<EmployeeSafeRevisionEntryDto[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [historyLoadedFor, setHistoryLoadedFor] = useState<string | null>(null)
  const [expandedRevisionIdx, setExpandedRevisionIdx] = useState<number | null>(null)

  const structureAbortRef = useRef<AbortController | null>(null)
  const payslipsAbortRef = useRef<AbortController | null>(null)
  const historyAbortRef = useRef<AbortController | null>(null)

  const loadStructure = useCallback(async (companyId: string | null) => {
    if (!hasEmployeeProfile || !companyId) {
      setStructure(null)
      setStructureLoading(false)
      return
    }
    structureAbortRef.current?.abort()
    const controller = new AbortController()
    structureAbortRef.current = controller

    setStructureLoading(true)
    setStructureError(null)
    setPdfError(null)

    try {
      const res = await fetch(`/api/salary-zone?companyId=${encodeURIComponent(companyId)}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      })
      const json = (await res.json().catch(() => null)) as
        | { ok: boolean; error?: string; data?: { structure: EmployeeSafeSalaryStructureDto | null } }
        | null
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'Unable to load salary structure.')
      }
      setStructure(json.data?.structure ?? null)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setStructure(null)
      setStructureError(err instanceof Error ? err.message : 'Unable to load salary structure.')
    } finally {
      if (structureAbortRef.current === controller) {
        setStructureLoading(false)
      }
    }
  }, [hasEmployeeProfile])

  const loadPayslips = useCallback(async (companyId: string | null, fy: number) => {
    if (!hasEmployeeProfile || !companyId) {
      setPayslips([])
      setPayslipsLoading(false)
      return
    }
    payslipsAbortRef.current?.abort()
    const controller = new AbortController()
    payslipsAbortRef.current = controller

    setPayslipsLoading(true)
    setPayslipsError(null)

    try {
      const res = await fetch(
        `/api/salary-zone/payslips?companyId=${encodeURIComponent(companyId)}&fy=${encodeURIComponent(String(fy))}`,
        { method: 'GET', cache: 'no-store', signal: controller.signal }
      )
      const json = (await res.json().catch(() => null)) as
        | {
            ok: boolean
            error?: string
            data?: {
              availableFinancialYears: FinancialYearOption[]
              payslips: EmployeeSafePayslipRowDto[]
            }
          }
        | null
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'Unable to load payslips.')
      }
      setAvailableFys(json.data?.availableFinancialYears ?? [])
      setPayslips(json.data?.payslips ?? [])
      setPayslipsLoadedFor(`${companyId}:${fy}`)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setPayslips([])
      setPayslipsError(err instanceof Error ? err.message : 'Unable to load payslips.')
    } finally {
      if (payslipsAbortRef.current === controller) {
        setPayslipsLoading(false)
      }
    }
  }, [hasEmployeeProfile])

  const loadHistory = useCallback(async (companyId: string | null) => {
    if (!hasEmployeeProfile || !companyId) {
      setRevisions([])
      setHistoryLoading(false)
      return
    }
    historyAbortRef.current?.abort()
    const controller = new AbortController()
    historyAbortRef.current = controller

    setHistoryLoading(true)
    setHistoryError(null)

    try {
      const res = await fetch(`/api/salary-zone/history?companyId=${encodeURIComponent(companyId)}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      })
      const json = (await res.json().catch(() => null)) as
        | {
            ok: boolean
            error?: string
            data?: { revisions: EmployeeSafeRevisionEntryDto[] }
          }
        | null
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'Unable to load revision history.')
      }
      setRevisions(json.data?.revisions ?? [])
      setHistoryLoadedFor(companyId)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setRevisions([])
      setHistoryError(err instanceof Error ? err.message : 'Unable to load revision history.')
    } finally {
      if (historyAbortRef.current === controller) {
        setHistoryLoading(false)
      }
    }
  }, [hasEmployeeProfile])

  // Initial load and cleanup on unmount
  useEffect(() => {
    void loadStructure(selectedCompanyId)
    return () => {
      structureAbortRef.current?.abort()
      payslipsAbortRef.current?.abort()
      historyAbortRef.current?.abort()
    }
  }, [loadStructure, selectedCompanyId])

  useEffect(() => {
    if (activeTab === 'payslips' && selectedCompanyId) {
      const cacheKey = `${selectedCompanyId}:${selectedFy}`
      if (payslipsLoadedFor !== cacheKey) {
        void loadPayslips(selectedCompanyId, selectedFy)
      }
    }
  }, [activeTab, selectedCompanyId, selectedFy, payslipsLoadedFor, loadPayslips])

  useEffect(() => {
    if (activeTab === 'history' && selectedCompanyId && historyLoadedFor !== selectedCompanyId) {
      void loadHistory(selectedCompanyId)
    }
  }, [activeTab, selectedCompanyId, historyLoadedFor, loadHistory])

  function handleCompanyChange(nextCompanyId: string) {
    if (nextCompanyId === selectedCompanyId) return
    // Immediately abort any in-flight requests and re-mask amounts on company context change
    structureAbortRef.current?.abort()
    payslipsAbortRef.current?.abort()
    historyAbortRef.current?.abort()
    setAmountsVisible(false)
    setStructure(null)
    setPayslips([])
    setRevisions([])
    setPayslipsLoadedFor(null)
    setHistoryLoadedFor(null)
    setExpandedRevisionIdx(null)
    setPdfError(null)
    setSelectedCompanyId(nextCompanyId)
  }

  async function handleDownloadStructurePdf() {
    if (!selectedCompanyId || downloadingPdf) return
    setDownloadingPdf(true)
    setPdfError(null)
    try {
      const res = await fetch(
        `/api/salary-zone/structure/pdf?companyId=${encodeURIComponent(selectedCompanyId)}`,
        { method: 'GET', cache: 'no-store' }
      )
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(json?.error || 'Could not download salary structure PDF.')
      }
      const blob = await res.blob()
      const disposition = res.headers.get('Content-Disposition') || ''
      const match = disposition.match(/filename="([^"]+)"/)
      const filename = match?.[1] || 'salary-structure.pdf'

      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(objectUrl)
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Could not download salary structure PDF.')
    } finally {
      setDownloadingPdf(false)
    }
  }

  function renderMoney(amount: string | null): string {
    if (amount === null) return '—'
    return amountsVisible ? formatInr(amount) : MASKED_MONEY
  }

  function renderSignedMoney(amount: string | null): string {
    if (amount === null) return '—'
    if (!amountsVisible) return MASKED_MONEY
    const isNeg = amount.startsWith('-')
    const isZero = amount === '0.00' || amount === '-0.00'
    if (isZero) return formatInr('0.00')
    return isNeg ? formatInr(amount) : `+${formatInr(amount)}`
  }

  function renderPercent(pct: string | null): string {
    if (pct === null) return '—'
    if (!amountsVisible) return MASKED_PERCENT
    const num = Number(pct)
    const sign = num > 0 ? '+' : ''
    return `${sign}${pct.replace(/\.00$/, '')}%`
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, current: ActiveTab) {
    const order: ActiveTab[] = ['structure', 'payslips', 'history']
    const idx = order.indexOf(current)
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      const next = order[(idx + 1) % order.length]
      setActiveTab(next)
      document.getElementById(`sz-tab-${next}`)?.focus()
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      const prev = order[(idx - 1 + order.length) % order.length]
      setActiveTab(prev)
      document.getElementById(`sz-tab-${prev}`)?.focus()
    }
  }

  if (!hasEmployeeProfile) {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="border-b border-border pb-4">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">SalaryZone</h1>
          <p className="mt-1 text-sm text-muted-foreground">Personal compensation self-service</p>
        </div>

        <div className="rounded-lg border border-border bg-card p-8 text-center">
          <FileText className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <h2 className="mt-3 text-base font-medium text-foreground">
            Personal salary profile unavailable
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Your account is not linked to an employee profile. Administrative payroll work remains
            available from Payroll in the sidebar when enabled.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Page Header */}
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">SalaryZone</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Personal salary structure, paid payslips, and effective revision history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {companies.length > 1 && (
            <div className="relative flex items-center">
              <Building2
                className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              <select
                aria-label="Select company"
                value={selectedCompanyId ?? ''}
                onChange={(e) => handleCompanyChange(e.target.value)}
                className="min-h-11 appearance-none rounded-md border border-input bg-card pl-9 pr-8 text-sm font-medium text-foreground transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            onClick={() => setAmountsVisible((prev) => !prev)}
            aria-pressed={amountsVisible}
            className="min-h-11 gap-2 rounded-md border-border bg-card px-4 text-sm font-medium text-foreground transition-[colors,transform] duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none"
          >
            {amountsVisible ? (
              <>
                <EyeOff className="h-4 w-4" aria-hidden="true" />
                <span>Hide Amounts</span>
              </>
            ) : (
              <>
                <Eye className="h-4 w-4" aria-hidden="true" />
                <span>Show Amounts</span>
              </>
            )}
          </Button>
        </div>
      </header>

      {/* Horizontal Tabs with thin Amber underline */}
      <nav
        role="tablist"
        aria-label="SalaryZone sections"
        className="flex gap-6 overflow-x-auto border-b border-border"
      >
        {(
          [
            { id: 'structure', label: 'Salary Structure' },
            { id: 'payslips', label: 'Payslips' },
            { id: 'history', label: 'Revision History' },
          ] as const
        ).map((tab) => {
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              id={`sz-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`sz-panel-${tab.id}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, tab.id)}
              className={cn(
                'relative min-h-11 shrink-0 whitespace-nowrap pb-3 pt-2 text-sm font-medium transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring motion-reduce:transition-none',
                isActive
                  ? 'text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
              <span
                aria-hidden="true"
                className={cn(
                  'absolute inset-x-0 bottom-0 h-[2px] transition-opacity duration-150 ease-out motion-reduce:transition-none',
                  isActive ? 'bg-amber-600 opacity-100 dark:bg-brand-gold' : 'bg-transparent opacity-0'
                )}
              />
            </button>
          )
        })}
      </nav>

      {/* Tab 1: Salary Structure */}
      {activeTab === 'structure' && (
        <section
          id="sz-panel-structure"
          role="tabpanel"
          aria-labelledby="sz-tab-structure"
          className="space-y-6"
        >
          {structureLoading ? (
            <div className="rounded-lg border border-border bg-card p-6 space-y-5">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="space-y-2">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-5 w-28" />
                  </div>
                ))}
              </div>
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-44 w-full" />
            </div>
          ) : structureError ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-card p-6">
              <div className="flex items-center gap-2 text-sm font-medium text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{structureError}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11"
                onClick={() => void loadStructure(selectedCompanyId)}
              >
                Retry
              </Button>
            </div>
          ) : !structure ? (
            <div className="rounded-lg border border-border bg-card p-10 text-center">
              <FileText className="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-foreground">
                Your salary structure is not available yet.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Once an approved salary structure takes effect for this company, it will appear here.
              </p>
            </div>
          ) : (
            <article className="rounded-lg border border-border bg-card">
              {/* Employee Metadata Strip */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-b border-border p-5 sm:grid-cols-3 lg:grid-cols-5 sm:p-6">
                <div>
                  <p className="text-xs text-muted-foreground">Employee Name</p>
                  <p className="mt-1 text-sm font-medium text-foreground">{structure.employee.name}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Employee Code</p>
                  <p className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                    {structure.employee.employeeCode}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Designation</p>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    {structure.employee.designation}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Company</p>
                  <p className="mt-1 text-sm font-medium text-foreground">{structure.company.name}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Effective Date</p>
                  <p className="mt-1 font-mono text-sm font-medium tabular-nums text-foreground">
                    {formatDisplayDate(structure.effectiveFrom)}
                  </p>
                </div>
              </div>

              {/* Financial Summary Row (Monthly Gross & Annualized Gross — NOT CTC) */}
              <div className="flex flex-col gap-5 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                <div className="grid grid-cols-2 gap-8 sm:gap-12">
                  <div className="min-w-[140px]">
                    <p className="text-xs font-medium text-muted-foreground">Monthly Gross</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
                      {renderMoney(structure.summary.monthlyGross)}
                    </p>
                  </div>
                  <div className="min-w-[150px]">
                    <p className="text-xs font-medium text-muted-foreground">Annualized Gross</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
                      {renderMoney(structure.summary.annualizedGross)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col items-start gap-1.5 sm:items-end">
                  <Button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadStructurePdf()}
                    className="min-h-11 gap-2 rounded-md bg-zinc-950 px-4 text-sm font-medium text-white transition-[colors,transform] duration-150 ease-out hover:bg-zinc-800 active:scale-[0.98] dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200 motion-reduce:transition-none"
                  >
                    {downloadingPdf ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{downloadingPdf ? 'Preparing PDF…' : 'Download Salary Structure'}</span>
                  </Button>
                  {pdfError && (
                    <p role="alert" className="text-xs text-destructive">
                      {pdfError}
                    </p>
                  )}
                </div>
              </div>

              {/* Earnings Table */}
              <div className="p-5 sm:p-6">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Earnings
                </h2>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground">
                        <th scope="col" className="pb-2.5 pr-4 font-medium">
                          Component Name
                        </th>
                        <th scope="col" className="hidden pb-2.5 pr-4 font-medium sm:table-cell">
                          Calculation
                        </th>
                        <th scope="col" className="pb-2.5 text-right font-medium">
                          Monthly Amount
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {structure.earnings.map((item) => (
                        <tr key={item.code}>
                          <td className="py-3 pr-4">
                            <span className="font-medium text-foreground">{item.displayName}</span>
                            <span
                              className="mt-0.5 block text-xs text-muted-foreground sm:hidden"
                              aria-label={!amountsVisible && item.calculationType === 'PERCENTAGE' ? 'Hidden calculation percentage' : undefined}
                            >
                              {formatCalcLabel(item, amountsVisible)}
                            </span>
                          </td>
                          <td
                            className="hidden py-3 pr-4 text-muted-foreground sm:table-cell"
                            aria-label={!amountsVisible && item.calculationType === 'PERCENTAGE' ? 'Hidden calculation percentage' : undefined}
                          >
                            {formatCalcLabel(item, amountsVisible)}
                          </td>
                          <td className="min-w-[120px] whitespace-nowrap py-3 text-right font-mono tabular-nums text-foreground">
                            {renderMoney(item.monthlyAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Fixed Deductions Table */}
                <h2 className="mt-8 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Fixed Deductions
                </h2>
                <div className="mt-3 overflow-x-auto">
                  {structure.deductions.length === 0 ? (
                    <p className="border-t border-border/70 py-3 text-sm text-muted-foreground">
                      No fixed deductions configured.
                    </p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-muted-foreground">
                          <th scope="col" className="pb-2.5 pr-4 font-medium">
                            Component Name
                          </th>
                          <th scope="col" className="hidden pb-2.5 pr-4 font-medium sm:table-cell">
                            Calculation
                          </th>
                          <th scope="col" className="pb-2.5 text-right font-medium">
                            Monthly Amount
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {structure.deductions.map((item) => (
                          <tr key={item.code}>
                            <td className="py-3 pr-4">
                              <span className="font-medium text-foreground">{item.displayName}</span>
                              <span
                                className="mt-0.5 block text-xs text-muted-foreground sm:hidden"
                                aria-label={!amountsVisible && item.calculationType === 'PERCENTAGE' ? 'Hidden calculation percentage' : undefined}
                              >
                                {formatCalcLabel(item, amountsVisible)}
                              </span>
                            </td>
                            <td
                              className="hidden py-3 pr-4 text-muted-foreground sm:table-cell"
                              aria-label={!amountsVisible && item.calculationType === 'PERCENTAGE' ? 'Hidden calculation percentage' : undefined}
                            >
                              {formatCalcLabel(item, amountsVisible)}
                            </td>
                            <td className="min-w-[120px] whitespace-nowrap py-3 text-right font-mono tabular-nums text-foreground">
                              {renderMoney(item.monthlyAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Footer Summary */}
                <div className="mt-6 space-y-2 border-t border-border pt-4 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted-foreground">Total Monthly Earnings</span>
                    <span className="min-w-[120px] whitespace-nowrap text-right font-mono font-medium tabular-nums text-foreground">
                      {renderMoney(structure.summary.monthlyTotalEarnings)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-muted-foreground">Total Fixed Deductions</span>
                    <span className="min-w-[120px] whitespace-nowrap text-right font-mono font-medium tabular-nums text-foreground">
                      {renderMoney(structure.summary.monthlyFixedDeductions)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4 border-t border-border/70 pt-3">
                    <span className="font-semibold text-foreground">Pre-statutory Balance</span>
                    <span className="min-w-[120px] whitespace-nowrap text-right font-mono text-base font-semibold tabular-nums text-foreground">
                      {renderMoney(structure.summary.preStatutoryBalance)}
                    </span>
                  </div>
                </div>

                <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
                  {structure.disclaimer}
                </p>
              </div>
            </article>
          )}
        </section>
      )}

      {/* Tab 2: Payslips */}
      {activeTab === 'payslips' && (
        <section
          id="sz-panel-payslips"
          role="tabpanel"
          aria-labelledby="sz-tab-payslips"
          className="space-y-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Showing paid payslips for April to March financial year.
            </p>
            <div className="flex items-center gap-2">
              <label htmlFor="sz-fy-select" className="text-xs font-medium text-muted-foreground">
                Financial Year
              </label>
              <div className="relative">
                <select
                  id="sz-fy-select"
                  value={selectedFy}
                  onChange={(e) => setSelectedFy(Number(e.target.value))}
                  className="min-h-11 appearance-none rounded-md border border-input bg-card pl-3 pr-8 text-sm font-medium text-foreground transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
                >
                  {availableFys.map((fy) => (
                    <option key={fy.startYear} value={fy.startYear}>
                      {fy.label}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>

          {payslipsLoading ? (
            <div className="rounded-lg border border-border bg-card p-6 space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : payslipsError ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-card p-6">
              <div className="flex items-center gap-2 text-sm font-medium text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{payslipsError}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11"
                onClick={() => void loadPayslips(selectedCompanyId, selectedFy)}
              >
                Retry
              </Button>
            </div>
          ) : payslips.length === 0 ? (
            <div className="rounded-lg border border-border bg-card p-10 text-center">
              <FileText className="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-foreground">
                No paid payslips available for this financial year.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Only finalized and paid payroll periods appear in SalaryZone.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th scope="col" className="px-4 py-3 font-medium">
                      Payroll Month
                    </th>
                    <th scope="col" className="hidden px-4 py-3 text-right font-medium md:table-cell">
                      Gross Earnings
                    </th>
                    <th scope="col" className="hidden px-4 py-3 text-right font-medium md:table-cell">
                      Deductions
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">
                      Net Pay
                    </th>
                    <th scope="col" className="hidden px-4 py-3 font-medium lg:table-cell">
                      Payment Date
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {payslips.map((slip) => (
                    <tr key={slip.id} className="hover:bg-muted/30 transition-colors duration-150">
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-foreground">
                        {slip.monthLabel}
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums text-foreground md:table-cell">
                        {renderMoney(slip.grossEarnings)}
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 text-right font-mono tabular-nums text-foreground md:table-cell">
                        {renderMoney(slip.totalDeductions)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-medium tabular-nums text-foreground">
                        {renderMoney(slip.netPay)}
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums text-muted-foreground lg:table-cell">
                        {slip.paidAt ? formatDisplayDate(slip.paidAt) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <Button asChild variant="ghost" size="sm" className="min-h-11 gap-1.5 px-2.5">
                            <Link href={slip.viewUrl} aria-label={`View ${slip.monthLabel} payslip`}>
                              <ExternalLink className="h-4 w-4" aria-hidden="true" />
                              <span className="hidden sm:inline">View</span>
                            </Link>
                          </Button>
                          <Button asChild variant="ghost" size="sm" className="min-h-11 gap-1.5 px-2.5">
                            <a
                              href={slip.pdfUrl}
                              download
                              aria-label={`Download ${slip.monthLabel} payslip PDF`}
                            >
                              <Download className="h-4 w-4" aria-hidden="true" />
                              <span className="hidden sm:inline">PDF</span>
                            </a>
                          </Button>
                          <Button asChild variant="ghost" size="sm" className="min-h-11 gap-1.5 px-2.5">
                            <Link
                              href={`${slip.printUrl}?autoprint=1`}
                              aria-label={`Print ${slip.monthLabel} payslip`}
                            >
                              <Printer className="h-4 w-4" aria-hidden="true" />
                              <span className="hidden sm:inline">Print</span>
                            </Link>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 3: Revision History */}
      {activeTab === 'history' && (
        <section
          id="sz-panel-history"
          role="tabpanel"
          aria-labelledby="sz-tab-history"
          className="space-y-4"
        >
          {historyLoading ? (
            <div className="rounded-lg border border-border bg-card p-6 space-y-4">
              {Array.from({ length: 2 }).map((_, i) => (
                <Skeleton key={i} className="h-20 w-full" />
              ))}
            </div>
          ) : historyError ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-card p-6">
              <div className="flex items-center gap-2 text-sm font-medium text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{historyError}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11"
                onClick={() => void loadHistory(selectedCompanyId)}
              >
                Retry
              </Button>
            </div>
          ) : revisions.length === 0 ? (
            <div className="rounded-lg border border-border bg-card p-10 text-center">
              <FileText className="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-foreground">
                No effective salary revision history available yet.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Approved salary changes appear here on or after their effective date.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border bg-card">
              {revisions.map((rev, idx) => {
                const isExpanded = expandedRevisionIdx === idx
                return (
                  <div key={`${rev.effectiveFrom}-${idx}`} className="p-5 sm:p-6">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                            {formatDisplayDate(rev.effectiveFrom)}
                          </span>
                          <span className="text-xs font-medium text-muted-foreground">
                            {rev.isInitialSetup
                              ? 'Initial salary configuration'
                              : rev.isReduction
                                ? 'Revision (reduction)'
                                : rev.isUnchanged
                                  ? 'Structure revision (unchanged gross)'
                                  : 'Salary revision'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-x-8 gap-y-1 pt-1 text-sm sm:grid-cols-2">
                          <p className="text-muted-foreground">
                            Monthly Gross:{' '}
                            <span className="font-mono font-medium tabular-nums text-foreground">
                              {renderMoney(rev.revisedMonthlyGross)}
                            </span>
                          </p>
                          {!rev.isInitialSetup && (
                            <p className="text-muted-foreground">
                              Previous Gross:{' '}
                              <span className="font-mono tabular-nums text-foreground">
                                {renderMoney(rev.previousMonthlyGross)}
                              </span>
                            </p>
                          )}
                          {!rev.isInitialSetup && (
                            <p className="text-muted-foreground sm:col-span-2">
                              {rev.isReduction
                                ? 'Decrease'
                                : rev.isUnchanged
                                  ? 'Difference'
                                  : 'Increase'}
                              :{' '}
                              <span className="font-mono font-medium tabular-nums text-foreground">
                                {renderSignedMoney(rev.monthlyDifference)} ({renderPercent(rev.incrementPercentage)})
                              </span>
                            </p>
                          )}
                        </div>
                      </div>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedRevisionIdx(isExpanded ? null : idx)}
                        className="min-h-11 self-start gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                      >
                        <span>{isExpanded ? 'Hide Breakdown' : 'View Breakdown'}</span>
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        )}
                      </Button>
                    </div>

                    {isExpanded && (
                      <div className="mt-4 border-t border-border/70 pt-4">
                        <div className="grid gap-6 sm:grid-cols-2">
                          <div>
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              Earnings
                            </h3>
                            <ul className="mt-2 divide-y divide-border/50 text-sm">
                              {rev.earnings.map((e) => (
                                <li key={e.code} className="flex items-center justify-between py-2 gap-4">
                                  <span className="text-foreground">{e.displayName}</span>
                                  <span className="font-mono tabular-nums text-foreground">
                                    {renderMoney(e.monthlyAmount)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              Fixed Deductions
                            </h3>
                            {rev.deductions.length === 0 ? (
                              <p className="mt-2 py-2 text-sm text-muted-foreground">
                                No fixed deductions configured.
                              </p>
                            ) : (
                              <ul className="mt-2 divide-y divide-border/50 text-sm">
                                {rev.deductions.map((d) => (
                                  <li key={d.code} className="flex items-center justify-between py-2 gap-4">
                                    <span className="text-foreground">{d.displayName}</span>
                                    <span className="font-mono tabular-nums text-foreground">
                                      {renderMoney(d.monthlyAmount)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
