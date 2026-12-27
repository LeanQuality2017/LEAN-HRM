'use client'

import { useCallback, useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Search,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import type {
  SalaryDirectoryResult,
  SalaryDirectoryRow,
  SalaryDirectoryStatus,
  SalaryDirectoryTab,
  SalaryTemplateOption,
} from '@/lib/payroll/salary-directory'
const ConfigureSalaryDrawer = dynamic(
  () => import('./configure-salary-drawer').then((m) => m.ConfigureSalaryDrawer),
  { ssr: false }
)
const ExportSalaryDrawer = dynamic(
  () => import('./export-salary-drawer').then((m) => m.ExportSalaryDrawer),
  { ssr: false }
)
const ReviewSalaryDrawer = dynamic(
  () => import('./review-salary-drawer').then((m) => m.ReviewSalaryDrawer),
  { ssr: false }
)
const SalaryHistoryDrawer = dynamic(
  () => import('./salary-history-drawer').then((m) => m.SalaryHistoryDrawer),
  { ssr: false }
)
const SalaryTemplatesDrawer = dynamic(
  () => import('./salary-templates-drawer').then((m) => m.SalaryTemplatesDrawer),
  { ssr: false }
)

interface CompanyOption {
  id: string
  code: string
  name: string
}

const MASK_TEXT = '••••••'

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

const STATUS_LABELS: Record<SalaryDirectoryStatus, string> = {
  NOT_CONFIGURED: 'Not Configured',
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Pending Approval',
  SCHEDULED: 'Scheduled',
  ACTIVE: 'Active',
  REJECTED: 'Rejected',
}

function statusTextClass(status: SalaryDirectoryStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'text-success font-medium'
    case 'SCHEDULED':
      return 'text-info font-medium'
    case 'PENDING_APPROVAL':
      return 'text-warning font-medium'
    case 'REJECTED':
      return 'text-destructive font-medium'
    case 'DRAFT':
      return 'text-foreground font-medium'
    case 'NOT_CONFIGURED':
    default:
      return 'text-muted-foreground'
  }
}

function actionLabelForRow(row: SalaryDirectoryRow): string | null {
  if (row.pendingProposal && !row.editableProposal) return null
  if (row.editableProposal?.status === 'DRAFT') return 'Edit Draft'
  if (row.editableProposal?.status === 'REJECTED') return 'Revise'
  if (row.hasApprovedActive) return 'New Revision'
  return 'Configure'
}

export function SalaryDirectoryClient({
  companies,
  selectedCompanyCode,
  isSuperAdmin = false,
  directory,
  templates,
  activeTab,
  initialSearch,
  initialStatus,
}: {
  companies: CompanyOption[]
  selectedCompanyCode: string
  isSuperAdmin?: boolean
  directory: SalaryDirectoryResult
  templates: SalaryTemplateOption[]
  activeTab: SalaryDirectoryTab
  initialSearch: string
  initialStatus: SalaryDirectoryStatus | ''
}) {
  const router = useRouter()
  const searchParams = useSearchParams()

  // Privacy invariant: always masked on initial load; re-masked whenever company changes.
  // Never persisted in browser storage, URLs, logs, tooltips, or aria-labels.
  const [revealed, setRevealed] = useState(false)
  const [searchInput, setSearchInput] = useState(initialSearch)
  const [drawerRow, setDrawerRow] = useState<SalaryDirectoryRow | null>(null)
  const [reviewProposalId, setReviewProposalId] = useState<string | null>(null)
  const [historyTarget, setHistoryTarget] = useState<{ companyId: string; employeeId: string } | null>(null)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportInitialScope, setExportInitialScope] = useState<'filtered' | 'selected'>('filtered')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectedTab, setSelectedTab] = useState<SalaryDirectoryTab>(activeTab)

  useEffect(() => {
    setSelectedTab(activeTab)
  }, [activeTab])

  useEffect(() => {
    setRevealed(false)
    setSelectedIds([])
  }, [selectedCompanyCode])

  useEffect(() => {
    setSelectedIds([])
  }, [activeTab, initialSearch, initialStatus])

  useEffect(() => {
    setSearchInput(initialSearch)
  }, [initialSearch])

  const selectedIdSet = new Set(selectedIds)
  const currentPageEmployeeIds = directory.rows.map((r) => r.employeeId)
  const allCurrentPageSelected =
    currentPageEmployeeIds.length > 0 &&
    currentPageEmployeeIds.every((id) => selectedIdSet.has(id))
  const someCurrentPageSelected =
    currentPageEmployeeIds.some((id) => selectedIdSet.has(id)) && !allCurrentPageSelected

  const toggleEmployeeSelection = useCallback((employeeId: string) => {
    setSelectedIds((prev) =>
      prev.includes(employeeId) ? prev.filter((id) => id !== employeeId) : [...prev, employeeId]
    )
  }, [])

  const toggleCurrentPageSelection = useCallback(() => {
    setSelectedIds((prev) => {
      const prevSet = new Set(prev)
      if (currentPageEmployeeIds.length > 0 && currentPageEmployeeIds.every((id) => prevSet.has(id))) {
        return prev.filter((id) => !currentPageEmployeeIds.includes(id))
      }
      const next = new Set(prev)
      for (const id of currentPageEmployeeIds) next.add(id)
      return Array.from(next)
    })
  }, [currentPageEmployeeIds])

  const pushQuery = useCallback(
    (updates: Record<string, string | null>) => {
      const base =
        typeof window !== 'undefined'
          ? window.location.search
          : (searchParams?.toString() ?? '')
      const next = new URLSearchParams(base)
      for (const [k, v] of Object.entries(updates)) {
        if (!v) next.delete(k)
        else next.set(k, v)
      }
      const qs = next.toString()
      router.push(
        qs
          ? `/settings/payroll/salary-structures?${qs}`
          : '/settings/payroll/salary-structures'
      )
    },
    [router, searchParams]
  )

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    pushQuery({ q: searchInput.trim() || null, page: '1' })
  }

  const tabs: Array<{ id: SalaryDirectoryTab; label: string; count: number }> = [
    { id: 'employees', label: 'Employees', count: directory.counts.employees },
    { id: 'drafts', label: 'Drafts', count: directory.counts.drafts },
    { id: 'pending', label: 'Pending Approval', count: directory.counts.pending },
    { id: 'scheduled', label: 'Scheduled', count: directory.counts.scheduled },
  ]

  const activateTab = useCallback(
    (tabId: SalaryDirectoryTab) => {
      setSelectedTab(tabId)
      pushQuery({ tab: tabId === 'employees' ? null : tabId, page: '1' })
    },
    [pushQuery]
  )

  const handleTabKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, currentId: SalaryDirectoryTab) => {
      const order: SalaryDirectoryTab[] = ['employees', 'drafts', 'pending', 'scheduled']
      const idx = order.indexOf(currentId)
      let target: SalaryDirectoryTab | null = null
      if (e.key === 'ArrowRight') target = order[(idx + 1) % order.length]
      else if (e.key === 'ArrowLeft') target = order[(idx - 1 + order.length) % order.length]
      else if (e.key === 'Home') target = order[0]
      else if (e.key === 'End') target = order[order.length - 1]
      if (!target) return
      e.preventDefault()
      activateTab(target)
      document.getElementById(`saldir-tab-${target}`)?.focus()
    },
    [activateTab]
  )

  const totalPages = Math.max(1, Math.ceil(directory.total / directory.pageSize))

  const renderMoney = (val: string | null, row?: SalaryDirectoryRow) => {
    if (val === null) {
      if (row && row.amountSource === 'DRAFT_PROPOSAL') {
        return <span className="font-sans text-xs text-muted-foreground">Not calculated</span>
      }
      return <span className="text-muted-foreground">—</span>
    }
    if (!revealed) {
      return (
        <span aria-label="Hidden salary amount" className="tracking-widest text-muted-foreground">
          {MASK_TEXT}
        </span>
      )
    }
    return <span>{formatInr(val)}</span>
  }

  const renderSignedMoney = (val: string | null | undefined) => {
    if (!val) return <span className="text-muted-foreground">—</span>
    if (!revealed) {
      return (
        <span aria-label="Hidden salary amount" className="tracking-widest text-muted-foreground">
          {MASK_TEXT}
        </span>
      )
    }
    const formatted = val.startsWith('-')
      ? formatInr(val)
      : val === '0.00' || val === '0'
        ? formatInr('0.00')
        : `+${formatInr(val)}`
    return <span>{formatted}</span>
  }

  const isPendingTab = activeTab === 'pending'

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <Link
            href={
              selectedCompanyCode
                ? `/settings/payroll?company=${encodeURIComponent(selectedCompanyCode)}`
                : '/settings/payroll'
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Payroll Settings
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Salary Structures
          </h1>
          <p className="text-sm text-muted-foreground">
            Prepare and manage employee salary structures before payroll execution is enabled.
          </p>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {companies.length > 0 && (
            <select
              aria-label="Select company"
              value={selectedCompanyCode}
              onChange={(e) => {
                setRevealed(false)
                pushQuery({ company: e.target.value, page: '1' })
              }}
              className="h-11 w-full min-w-0 max-w-full rounded-[6px] border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          )}

          <Button
            type="button"
            variant="outline"
            data-tour="salary-templates-button"
            onClick={() => setTemplatesOpen(true)}
            className="h-11 rounded-[6px] border-border bg-card px-3 text-sm text-foreground transition-transform duration-150 hover:bg-muted active:scale-[0.98] motion-reduce:transition-none"
          >
            Templates
          </Button>

          <Button
            type="button"
            variant="outline"
            data-tour="salary-export-button"
            onClick={() => {
              setExportInitialScope(selectedIds.length > 0 ? 'selected' : 'filtered')
              setExportOpen(true)
            }}
            className="h-11 gap-1.5 rounded-[6px] border-border bg-card px-3 text-sm text-foreground transition-transform duration-150 hover:bg-muted active:scale-[0.98] motion-reduce:transition-none"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Export</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => setRevealed((prev) => !prev)}
            aria-pressed={revealed}
            aria-label={revealed ? 'Hide salary amounts' : 'Reveal salary amounts'}
            className="h-11 gap-1.5 rounded-[6px] border-border bg-card px-3 text-sm text-foreground hover:bg-muted dark:bg-card dark:text-foreground dark:hover:bg-muted"
          >
            {revealed ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{revealed ? 'Hide' : 'Show'}</span>
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Salary directory views"
        className="flex min-w-0 max-w-full gap-1 overflow-x-auto border-b border-border"
      >
        {tabs.map((tab) => {
          const isActive = selectedTab === tab.id
          return (
            <button
              key={tab.id}
              id={`saldir-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls="saldir-panel"
              tabIndex={isActive ? 0 : -1}
              onClick={() => activateTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, tab.id)}
              className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring motion-reduce:transition-none -mb-px ${
                isActive
                  ? 'border-[#b77900] font-semibold text-foreground dark:border-brand-gold'
                  : 'border-transparent font-medium text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>{tab.label}</span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {tab.count}
              </span>
            </button>
          )
        })}
      </div>

      {/* Filters */}
      <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <form onSubmit={handleSearchSubmit} className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-sm">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search name or code"
              aria-label="Search employees by name or code"
              className="h-11 rounded-[6px] bg-card pl-9 text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <Button
            type="submit"
            variant="outline"
            className="h-11 rounded-[6px] border-border bg-card text-foreground hover:bg-muted"
          >
            Search
          </Button>
        </form>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select
            aria-label="Filter by status"
            value={initialStatus}
            onChange={(e) => pushQuery({ status: e.target.value || null, page: '1' })}
            className="h-11 min-w-0 max-w-full rounded-[6px] border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">All statuses</option>
            <option value="NOT_CONFIGURED">Not Configured</option>
            <option value="DRAFT">Draft</option>
            <option value="PENDING_APPROVAL">Pending Approval</option>
            <option value="SCHEDULED">Scheduled</option>
            <option value="ACTIVE">Active</option>
            <option value="REJECTED">Rejected</option>
          </select>
          {(initialSearch || initialStatus) && (
            <Button
              type="button"
              variant="ghost"
              className="h-11 rounded-[6px] text-sm text-foreground hover:bg-muted"
              onClick={() => {
                setSearchInput('')
                pushQuery({ q: null, status: null, page: '1' })
              }}
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* Selection bar */}
      {selectedIds.length > 0 && (
        <div
          role="region"
          aria-label="Selected employees actions"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-border bg-card px-4 py-2.5 text-sm"
        >
          <span className="font-medium text-foreground">
            <span className="font-mono tabular-nums">{selectedIds.length}</span>{' '}
            {selectedIds.length === 1 ? 'employee' : 'employees'} selected
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              ({currentPageEmployeeIds.filter((id) => selectedIdSet.has(id)).length} on this page · {directory.total} matching)
            </span>
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedIds([])}
              className="h-9 rounded-[6px] text-xs text-muted-foreground hover:text-foreground"
            >
              Clear selection
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setExportInitialScope('selected')
                setExportOpen(true)
              }}
              className="h-9 gap-1.5 rounded-[6px] bg-foreground text-xs text-background transition-transform duration-150 hover:bg-foreground/90 active:scale-[0.98] motion-reduce:transition-none"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export Selected
            </Button>
          </div>
        </div>
      )}

      {/* Directory Content */}
      <div
        id="saldir-panel"
        role="tabpanel"
        aria-labelledby={`saldir-tab-${selectedTab}`}
        className="min-w-0 space-y-5"
      >
      {directory.rows.length === 0 ? (
        <div className="rounded-[6px] border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
          No employees match the current filter.
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto rounded-[6px] border border-border bg-card md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                {isPendingTab ? (
                  <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                    <th className="w-10 px-3 py-3">
                      <Checkbox
                        aria-label="Select current page"
                        checked={allCurrentPageSelected ? true : someCurrentPageSelected ? 'indeterminate' : false}
                        onCheckedChange={toggleCurrentPageSelection}
                      />
                    </th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3 text-right">Current Gross</th>
                    <th className="px-4 py-3 text-right">Proposed Gross</th>
                    <th className="px-4 py-3 text-right">Difference</th>
                    <th className="px-4 py-3">Effective Date</th>
                    <th className="px-4 py-3">Submitted</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                ) : (
                  <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                    <th className="w-10 px-3 py-3">
                      <Checkbox
                        aria-label="Select current page"
                        checked={allCurrentPageSelected ? true : someCurrentPageSelected ? 'indeterminate' : false}
                        onCheckedChange={toggleCurrentPageSelection}
                      />
                    </th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Company</th>
                    <th className="px-4 py-3">Designation</th>
                    <th className="px-4 py-3 text-right">Monthly Basic</th>
                    <th className="px-4 py-3 text-right">Monthly Gross</th>
                    <th className="px-4 py-3">Effective Date</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                )}
              </thead>
              <tbody className="divide-y divide-border">
                {directory.rows.map((row) => {
                  const actionLabel = actionLabelForRow(row)
                  const pending = row.pendingProposal
                  const isSelected = selectedIdSet.has(row.employeeId)

                  if (isPendingTab && pending) {
                    const isNeg = pending.monthlyDifference?.startsWith('-')
                    return (
                      <tr
                        key={row.rowKey}
                        className="transition-colors duration-150 hover:bg-background/70"
                      >
                        <td className="px-3 py-3">
                          <Checkbox
                            aria-label={`Select ${row.employeeName}`}
                            checked={isSelected}
                            onCheckedChange={() => toggleEmployeeSelection(row.employeeId)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{row.employeeName}</div>
                          <div className="font-mono text-xs text-muted-foreground">
                            {row.employeeCode} · {row.companyCode}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground">
                          {pending.previousMonthlyGross ? renderMoney(pending.previousMonthlyGross, row) : (
                            <span className="font-sans text-xs">Initial</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-foreground">
                          {renderMoney(pending.monthlyGross, row)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          {pending.monthlyDifference === null ? (
                            <span className="font-sans text-muted-foreground">Initial setup</span>
                          ) : (
                            <div className={isNeg ? 'text-destructive font-medium' : 'text-success font-medium'}>
                              {renderSignedMoney(pending.monthlyDifference)}
                              {revealed && pending.incrementPercentage !== null && (
                                <div className="text-[11px] font-normal">
                                  {Number(pending.incrementPercentage) > 0 ? '+' : ''}{pending.incrementPercentage}%
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums text-foreground">
                          {pending.effectiveFrom ?? '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          <div>{pending.submittedByName ?? '—'}</div>
                          <div className="font-mono tabular-nums text-[11px]">
                            {pending.submittedAt ? pending.submittedAt.slice(0, 10) : '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setReviewProposalId(pending.id)}
                              className="h-8 rounded-[6px] border-border bg-card text-xs text-foreground transition-transform duration-150 hover:bg-muted active:scale-[0.98] motion-reduce:transition-none"
                            >
                              {row.canReviewPending ? 'Review' : 'View'}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setHistoryTarget({ companyId: row.companyId, employeeId: row.employeeId })}
                              className="h-8 rounded-[6px] text-xs text-muted-foreground hover:text-foreground"
                            >
                              History
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  }

                  return (
                    <tr
                      key={row.rowKey}
                      className="transition-colors duration-150 hover:bg-background/70"
                    >
                      <td className="px-3 py-3">
                        <Checkbox
                          aria-label={`Select ${row.employeeName}`}
                          checked={isSelected}
                          onCheckedChange={() => toggleEmployeeSelection(row.employeeId)}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{row.employeeName}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {row.employeeCode}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                        {row.companyCode}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{row.designation}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                        {renderMoney(row.monthlyBasic, row)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                        {renderMoney(row.monthlyGross, row)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-muted-foreground">
                        {row.effectiveDate ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className={statusTextClass(row.status)}>
                          {STATUS_LABELS[row.status]}
                        </div>
                        {row.secondaryNotes.length > 0 && (
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {row.secondaryNotes.join(' · ')}
                          </div>
                        )}
                        {row.hasAmbiguousLegacy && (
                          <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-warning">
                            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>Legacy ownership review</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {pending ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setReviewProposalId(pending.id)}
                              className="h-8 rounded-[6px] border-border bg-card text-xs text-foreground transition-transform duration-150 hover:bg-muted active:scale-[0.98] motion-reduce:transition-none"
                            >
                              {row.canReviewPending ? 'Review' : 'View'}
                            </Button>
                          ) : actionLabel ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setDrawerRow(row)}
                              className="h-8 rounded-[6px] border-border bg-card text-xs text-foreground transition-transform duration-150 hover:bg-muted active:scale-[0.98] motion-reduce:transition-none"
                            >
                              {actionLabel}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setHistoryTarget({ companyId: row.companyId, employeeId: row.employeeId })}
                            className="h-8 rounded-[6px] text-xs text-muted-foreground hover:text-foreground"
                          >
                            History
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Compact List */}
          <div className="divide-y divide-border rounded-[6px] border border-border bg-card md:hidden">
            {directory.rows.map((row) => {
              const actionLabel = actionLabelForRow(row)
              const isSelected = selectedIdSet.has(row.employeeId)
              return (
                <div key={row.rowKey} className="space-y-2.5 p-4 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Checkbox
                        aria-label={`Select ${row.employeeName}`}
                        checked={isSelected}
                        onCheckedChange={() => toggleEmployeeSelection(row.employeeId)}
                        className="mt-1"
                      />
                      <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{row.employeeName}</p>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{row.employeeCode}</span>
                        {' · '}
                        <span>{row.companyCode}</span>
                        {' · '}
                        <span>{row.designation}</span>
                      </p>
                    </div>
                    </div>
                    <span className={`shrink-0 text-xs ${statusTextClass(row.status)}`}>
                      {STATUS_LABELS[row.status]}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-muted-foreground">Basic: </span>
                      <span className="font-mono tabular-nums text-foreground">
                        {renderMoney(row.monthlyBasic, row)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-muted-foreground">Gross: </span>
                      <span className="font-mono tabular-nums text-foreground">
                        {renderMoney(row.monthlyGross, row)}
                      </span>
                    </div>
                  </div>

                  {row.secondaryNotes.length > 0 && (
                    <p className="text-[11px] text-muted-foreground">
                      {row.secondaryNotes.join(' · ')}
                    </p>
                  )}

                  {row.hasAmbiguousLegacy && (
                    <div className="flex items-center gap-1 text-[11px] text-warning">
                      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Unscoped legacy salary requires company assignment</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {row.effectiveDate ? `Effective ${row.effectiveDate}` : 'No effective date'}
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      {row.pendingProposal ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setReviewProposalId(row.pendingProposal!.id)}
                          className="h-11 rounded-[6px] border-border bg-card text-xs text-foreground"
                        >
                          {row.canReviewPending ? 'Review' : 'View'}
                        </Button>
                      ) : actionLabel ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setDrawerRow(row)}
                          className="h-11 rounded-[6px] border-border bg-card text-xs text-foreground"
                        >
                          {actionLabel}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setHistoryTarget({ companyId: row.companyId, employeeId: row.employeeId })}
                        className="h-11 rounded-[6px] text-xs text-muted-foreground hover:text-foreground"
                      >
                        History
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* Server-side Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-muted-foreground">
        <span className="font-mono tabular-nums">
          Page {directory.page} of {totalPages} · {directory.total} records
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={directory.page <= 1}
            onClick={() => pushQuery({ page: String(directory.page - 1) })}
            className="h-9 gap-1 rounded-[6px]"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Previous
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={directory.page >= totalPages}
            onClick={() => pushQuery({ page: String(directory.page + 1) })}
            className="h-9 gap-1 rounded-[6px]"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      </div>

      {/* Configure Salary Drawer */}
      {drawerRow !== null && (
        <ConfigureSalaryDrawer
          open={true}
          row={drawerRow}
          templates={templates}
          onClose={() => setDrawerRow(null)}
          onSaved={() => {
            router.refresh()
          }}
        />
      )}

      {/* Salary Review & Approval Drawer */}
      {reviewProposalId !== null && (
        <ReviewSalaryDrawer
          open={true}
          proposalId={reviewProposalId}
          initialRevealed={revealed}
          onClose={() => setReviewProposalId(null)}
          onCompleted={() => {
            router.refresh()
          }}
        />
      )}

      {/* Salary Revision History Drawer */}
      {historyTarget !== null && (
        <SalaryHistoryDrawer
          open={true}
          companyId={historyTarget.companyId}
          employeeId={historyTarget.employeeId}
          initialRevealed={revealed}
          onClose={() => setHistoryTarget(null)}
        />
      )}

      {/* Salary Templates Management Drawer & Export Drawer */}
      {(() => {
        const selectedCompany = companies.find((c) => c.code === selectedCompanyCode) ?? companies[0]
        if (!selectedCompany) return null
        return (
          <>
            {templatesOpen && (
              <SalaryTemplatesDrawer
                open={true}
                companyId={selectedCompany.id}
                companyCode={selectedCompany.code}
                companyName={selectedCompany.name}
                templates={templates}
                onClose={() => setTemplatesOpen(false)}
                onChanged={() => {
                  router.refresh()
                }}
              />
            )}
            {exportOpen && (
              <ExportSalaryDrawer
                open={true}
                companyId={selectedCompany.id}
                companyCode={selectedCompany.code}
                companyName={selectedCompany.name}
                isSuperAdmin={isSuperAdmin}
                selectedEmployeeIds={selectedIds}
                initialScope={exportInitialScope}
                search={initialSearch}
                statusFilter={initialStatus}
                onClose={() => setExportOpen(false)}
              />
            )}
          </>
        )
      })()}
    </div>
  )
}
