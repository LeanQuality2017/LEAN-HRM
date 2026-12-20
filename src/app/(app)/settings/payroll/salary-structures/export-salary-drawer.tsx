'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Download, Loader2, ShieldAlert } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  ALL_SALARY_EXPORT_COLUMNS,
  DEFAULT_SALARY_EXPORT_COLUMNS,
  SALARY_EXPORT_COLUMN_GROUPS,
  SALARY_EXPORT_COLUMN_LABELS,
  type SalaryExportColumnKey,
  type SalaryExportFormat,
  type SalaryExportScope,
  type SalaryExportVersion,
} from '@/lib/payroll/salary-export-config'

interface ReviewSummary {
  company: { id: string; code: string; name: string; timezone: string }
  format: SalaryExportFormat
  version: SalaryExportVersion
  employeeCount: number
  recordCount: number
  selectedColumns: SalaryExportColumnKey[]
  appliedFilters: {
    scope: SalaryExportScope
    version: SalaryExportVersion
    search: string | null
    statusFilter: string | null
    dateFrom: string | null
    dateTo: string | null
    selectedCount: number | null
  }
  reason: string | null
  snapshotHash: string
  businessDateKey: string
}

const VERSION_LABELS: Record<SalaryExportVersion, string> = {
  ACTIVE: 'Currently Active (Approved)',
  SCHEDULED: 'Scheduled (Approved Future)',
  HISTORICAL: 'Historical (Superseded Approved)',
}

const FORMAT_LABELS: Record<SalaryExportFormat, string> = {
  xlsx: 'Excel Workbook (.xlsx)',
  csv: 'CSV (.csv)',
}

export function ExportSalaryDrawer({
  open,
  companyId,
  companyCode,
  companyName,
  isSuperAdmin,
  selectedEmployeeIds,
  initialScope,
  search,
  statusFilter,
  onClose,
}: {
  open: boolean
  companyId: string
  companyCode: string
  companyName: string
  isSuperAdmin: boolean
  selectedEmployeeIds: string[]
  initialScope: SalaryExportScope
  search: string
  statusFilter: string
  onClose: () => void
}) {
  const [step, setStep] = useState<'configure' | 'confirm'>('configure')
  const [format, setFormat] = useState<SalaryExportFormat>('xlsx')
  const [scope, setScope] = useState<SalaryExportScope>(initialScope)
  const [version, setVersion] = useState<SalaryExportVersion>('ACTIVE')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [selectedCols, setSelectedCols] = useState<SalaryExportColumnKey[]>([
    ...DEFAULT_SALARY_EXPORT_COLUMNS,
  ])
  const [reason, setReason] = useState('')
  const [review, setReview] = useState<ReviewSummary | null>(null)
  const [loadingReview, setLoadingReview] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [downloadDone, setDownloadDone] = useState<string | null>(null)
  const inFlightRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setStep('configure')
    setFormat('xlsx')
    setScope(selectedEmployeeIds.length > 0 && initialScope === 'selected' ? 'selected' : 'filtered')
    setVersion('ACTIVE')
    setDateFrom('')
    setDateTo('')
    setSelectedCols([...DEFAULT_SALARY_EXPORT_COLUMNS])
    setReason('')
    setReview(null)
    setError(null)
    setDownloadDone(null)
    inFlightRef.current = false
  }, [open, companyId, initialScope, selectedEmployeeIds.length])

  const selectedColSet = useMemo(() => new Set(selectedCols), [selectedCols])

  const toggleColumn = useCallback((key: SalaryExportColumnKey) => {
    setSelectedCols((prev) =>
      prev.includes(key) ? prev.filter((c) => c !== key) : [...prev, key]
    )
    setError(null)
  }, [])

  const buildPayload = useCallback(
    (mode: 'review' | 'download', expectedSnapshotHash?: string) => {
      const effectiveStatusFilter =
        statusFilter === 'ACTIVE' || statusFilter === 'SCHEDULED' ? statusFilter : undefined
      return {
        mode,
        companyId,
        format,
        scope,
        ...(scope === 'selected' ? { selectedEmployeeIds } : {}),
        version,
        ...(version === 'HISTORICAL' && dateFrom ? { dateFrom } : {}),
        ...(version === 'HISTORICAL' && dateTo ? { dateTo } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(effectiveStatusFilter ? { statusFilter: effectiveStatusFilter } : {}),
        columns: ALL_SALARY_EXPORT_COLUMNS.filter((c) => selectedColSet.has(c)),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(expectedSnapshotHash ? { expectedSnapshotHash } : {}),
      }
    },
    [
      companyId,
      dateFrom,
      dateTo,
      format,
      reason,
      scope,
      search,
      selectedColSet,
      selectedEmployeeIds,
      statusFilter,
      version,
    ]
  )

  const handleReview = async () => {
    if (selectedCols.length === 0) {
      setError('Select at least one column to export.')
      return
    }
    if (scope === 'selected' && selectedEmployeeIds.length === 0) {
      setError('No employees are selected. Choose "All filtered records" or select employees first.')
      return
    }
    if (inFlightRef.current) return
    inFlightRef.current = true
    setLoadingReview(true)
    setError(null)
    setDownloadDone(null)

    try {
      const res = await fetch('/api/salary-structures/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload('review')),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Could not prepare export summary.')
        return
      }
      setReview(json.data as ReviewSummary)
      setStep('confirm')
    } catch {
      setError('Network error while preparing export summary.')
    } finally {
      setLoadingReview(false)
      inFlightRef.current = false
    }
  }

  const handleConfirmDownload = async () => {
    if (!review || inFlightRef.current) return
    inFlightRef.current = true
    setDownloading(true)
    setError(null)

    try {
      const res = await fetch('/api/salary-structures/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload('download', review.snapshotHash)),
      })

      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        if (res.status === 409) {
          setStep('configure')
          setReview(null)
        }
        setError(json.error || 'Could not generate salary export file.')
        return
      }

      const blob = await res.blob()
      const headerName = res.headers.get('X-Export-Filename')
      const disposition = res.headers.get('Content-Disposition') || ''
      const match = /filename="([^"]+)"/.exec(disposition)
      const filename =
        headerName || match?.[1] || `LEAN-CUBE_Salary_${companyCode}_${version}.${format}`

      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)

      setDownloadDone(`Export generated: ${filename}`)
    } catch {
      setError('Network error while generating salary export file.')
    } finally {
      setDownloading(false)
      inFlightRef.current = false
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next && !downloading && !loadingReview) onClose() }}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-[520px] [&>button]:flex [&>button]:h-11 [&>button]:w-11 [&>button]:items-center [&>button]:justify-center [&>button]:right-2 [&>button]:top-2 data-[state=open]:duration-150 data-[state=closed]:duration-150 motion-reduce:transition-none motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none"
      >
        <SheetHeader className="shrink-0 border-b border-border px-5 py-4 pr-14 text-left">
          <SheetTitle className="text-lg font-semibold text-foreground">
            {step === 'confirm' ? 'Confirm Salary Export' : 'Export Salary Structures'}
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            <span className="font-mono text-foreground">{companyCode}</span>
            {' · '}
            <span>{companyName}</span>
            {' · Approved salary records only.'}
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-[6px] border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {downloadDone && (
            <div role="status" className="flex items-start gap-2 rounded-[6px] border border-success/40 bg-success/10 px-3.5 py-2.5 text-sm text-success">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{downloadDone}. Check your browser downloads to confirm the file was saved.</span>
            </div>
          )}

          {step === 'configure' ? (
            <div className="space-y-5">
              {/* Company */}
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-foreground">Company</Label>
                <div className="flex h-11 items-center rounded-[6px] border border-input bg-muted/40 px-3 text-sm text-foreground">
                  <span className="font-mono font-medium">{companyCode}</span>
                  <span className="mx-2 text-muted-foreground">·</span>
                  <span className="truncate">{companyName}</span>
                </div>
              </div>

              {/* Format & Scope */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="export-format" className="text-xs font-medium text-foreground">
                    Export Format
                  </Label>
                  <select
                    id="export-format"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as SalaryExportFormat)}
                    className="h-11 w-full rounded-[6px] border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="xlsx">Excel Workbook (.xlsx)</option>
                    <option value="csv">CSV (.csv)</option>
                  </select>
                  {format === 'csv' && (
                    <p className="text-[11px] text-muted-foreground">
                      XLSX is recommended to preserve leading-zero employee IDs across apps.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="export-scope" className="text-xs font-medium text-foreground">
                    Export Scope
                  </Label>
                  <select
                    id="export-scope"
                    value={scope}
                    onChange={(e) => setScope(e.target.value as SalaryExportScope)}
                    className="h-11 w-full rounded-[6px] border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="filtered">All filtered records</option>
                    <option value="selected" disabled={selectedEmployeeIds.length === 0}>
                      Selected employees ({selectedEmployeeIds.length})
                    </option>
                  </select>
                </div>
              </div>

              {/* Salary Version */}
              <div className="space-y-1.5">
                <Label htmlFor="export-version" className="text-xs font-medium text-foreground">
                  Salary Version
                </Label>
                <select
                  id="export-version"
                  value={version}
                  onChange={(e) => setVersion(e.target.value as SalaryExportVersion)}
                  className="h-11 w-full rounded-[6px] border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="ACTIVE">Currently active</option>
                  <option value="SCHEDULED">Scheduled (approved future)</option>
                  {isSuperAdmin && (
                    <option value="HISTORICAL">Historical (superseded versions)</option>
                  )}
                </select>
                <p className="text-[11px] text-muted-foreground">
                  Draft, pending approval, and rejected proposals are always excluded.
                </p>
              </div>

              {version === 'HISTORICAL' && isSuperAdmin && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="export-date-from" className="text-xs font-medium text-foreground">
                      Effective From (optional)
                    </Label>
                    <Input
                      id="export-date-from"
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="h-11 rounded-[6px] bg-card text-foreground"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="export-date-to" className="text-xs font-medium text-foreground">
                      Effective To (optional)
                    </Label>
                    <Input
                      id="export-date-to"
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="h-11 rounded-[6px] bg-card text-foreground"
                    />
                  </div>
                </div>
              )}

              {/* Column Customization */}
              <section className="space-y-3 border-t border-border pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Include Columns</h3>
                    <p className="text-[11px] text-muted-foreground">
                      {selectedCols.length} of {ALL_SALARY_EXPORT_COLUMNS.length} selected
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedCols([...ALL_SALARY_EXPORT_COLUMNS])}
                      className="h-9 rounded-[6px] px-2.5 text-xs text-foreground"
                    >
                      Select All
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedCols([...DEFAULT_SALARY_EXPORT_COLUMNS])}
                      className="h-9 rounded-[6px] px-2.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Restore Defaults
                    </Button>
                  </div>
                </div>

                <div className="space-y-4">
                  {SALARY_EXPORT_COLUMN_GROUPS.map((group) => (
                    <div key={group.id} className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">{group.label}</p>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {group.columns.map((col) => {
                          const checked = selectedColSet.has(col.key)
                          const id = `export-col-${col.key}`
                          return (
                            <label
                              key={col.key}
                              htmlFor={id}
                              className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[6px] border border-border bg-card px-3 py-2 text-sm text-foreground transition-colors duration-150 hover:bg-muted/50 motion-reduce:transition-none"
                            >
                              <Checkbox
                                id={id}
                                checked={checked}
                                onCheckedChange={() => toggleColumn(col.key)}
                              />
                              <span className="leading-tight">{col.label}</span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Export Reason */}
              <div className="space-y-1.5 border-t border-border pt-4">
                <Label htmlFor="export-reason" className="text-xs font-medium text-foreground">
                  Export Reason (Optional)
                </Label>
                <Input
                  id="export-reason"
                  value={reason}
                  maxLength={300}
                  placeholder="e.g. Monthly leadership compensation review"
                  onChange={(e) => setReason(e.target.value)}
                  className="h-11 rounded-[6px] bg-card text-foreground"
                />
                <p className="text-[11px] text-muted-foreground">
                  Recorded in the protected financial audit log without storing salary values.
                </p>
              </div>
            </div>
          ) : review ? (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-[6px] border border-warning/40 bg-warning/10 px-3.5 py-3 text-xs text-foreground">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                <p>
                  <strong>Confidential financial information.</strong> This export contains authorized employee compensation records. Salary amounts are intentionally hidden in this confirmation screen.
                </p>
              </div>

              <dl className="divide-y divide-border rounded-[6px] border border-border bg-card text-sm">
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <dt className="text-muted-foreground">Company</dt>
                  <dd className="text-right font-medium text-foreground">
                    <span className="font-mono">{review.company.code}</span> · {review.company.name}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <dt className="text-muted-foreground">File Format</dt>
                  <dd className="font-medium text-foreground">{FORMAT_LABELS[review.format]}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <dt className="text-muted-foreground">Salary Version</dt>
                  <dd className="text-right font-medium text-foreground">{VERSION_LABELS[review.version]}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <dt className="text-muted-foreground">Eligible Employees</dt>
                  <dd className="font-mono font-semibold tabular-nums text-foreground">{review.employeeCount}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <dt className="text-muted-foreground">Salary Records</dt>
                  <dd className="font-mono font-semibold tabular-nums text-foreground">{review.recordCount}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <dt className="text-muted-foreground">Scope</dt>
                  <dd className="text-foreground">
                    {review.appliedFilters.scope === 'selected'
                      ? `Selected employees (${review.appliedFilters.selectedCount ?? review.employeeCount})`
                      : 'All filtered records'}
                  </dd>
                </div>
                {(review.appliedFilters.search || review.appliedFilters.statusFilter || review.appliedFilters.dateFrom || review.appliedFilters.dateTo) && (
                  <div className="px-4 py-2.5">
                    <dt className="text-xs text-muted-foreground">Applied Filters</dt>
                    <dd className="mt-1 text-xs text-foreground">
                      {[
                        review.appliedFilters.search ? `Search: "${review.appliedFilters.search}"` : null,
                        review.appliedFilters.statusFilter ? `Status: ${review.appliedFilters.statusFilter}` : null,
                        review.appliedFilters.dateFrom ? `From: ${review.appliedFilters.dateFrom}` : null,
                        review.appliedFilters.dateTo ? `To: ${review.appliedFilters.dateTo}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  </div>
                )}
                <div className="px-4 py-2.5">
                  <dt className="text-xs text-muted-foreground">Selected Columns ({review.selectedColumns.length})</dt>
                  <dd className="mt-1 text-xs leading-relaxed text-foreground">
                    {review.selectedColumns.map((c) => SALARY_EXPORT_COLUMN_LABELS[c]).join(', ')}
                  </dd>
                </div>
                {review.reason && (
                  <div className="px-4 py-2.5">
                    <dt className="text-xs text-muted-foreground">Export Reason</dt>
                    <dd className="mt-1 text-xs text-foreground">{review.reason}</dd>
                  </div>
                )}
              </dl>

              {review.recordCount === 0 && (
                <p className="text-xs text-muted-foreground">
                  No approved salary records match your criteria. Go back to adjust filters or version scope.
                </p>
              )}
            </div>
          ) : null}
        </div>

        <div className="shrink-0 border-t border-border bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {step === 'configure' ? (
            <div className="flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                disabled={loadingReview}
                onClick={onClose}
                className="h-11 rounded-[6px] text-foreground"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={loadingReview || selectedCols.length === 0}
                onClick={() => void handleReview()}
                className="h-11 rounded-[6px] bg-foreground text-background transition-transform duration-150 hover:bg-foreground/90 active:scale-[0.98] motion-reduce:transition-none"
              >
                {loadingReview && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
                Review Export
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2.5">
              <Button
                type="button"
                variant="ghost"
                disabled={downloading}
                onClick={() => { setStep('configure'); setError(null) }}
                className="h-11 rounded-[6px] text-foreground"
              >
                Back
              </Button>
              <div className="flex items-center gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  disabled={downloading}
                  onClick={onClose}
                  className="h-11 rounded-[6px] text-foreground"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={downloading || !review || review.recordCount === 0}
                  onClick={() => void handleConfirmDownload()}
                  className="h-11 gap-1.5 rounded-[6px] bg-foreground text-background transition-transform duration-150 hover:bg-foreground/90 active:scale-[0.98] motion-reduce:transition-none"
                >
                  {downloading ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                  Confirm Export
                </Button>
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
