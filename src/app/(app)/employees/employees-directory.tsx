'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Columns3,
  Download,
  FileText,
  Loader2,
  Pencil,
  Search,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react'
import {
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  PROBATION_STATUS_LABELS,
  PROBATION_STATUSES,
  WORK_MODE_LABELS,
  WORK_MODES,
  type EmploymentType,
  type ProbationStatus,
  type WorkMode,
} from '@/lib/constants'
import {
  buildEmployeeDirectorySearchParams,
  countActiveDirectoryFilters,
  DEFAULT_EMPLOYEE_DIRECTORY_QUERY,
  DEFAULT_VISIBLE_EMPLOYEE_COLUMNS,
  EMPLOYEE_DIRECTORY_COLUMN_CATALOG,
  EMPLOYEE_DIRECTORY_COLUMN_KEYS,
  EMPLOYEE_DIRECTORY_COLUMN_STORAGE_KEY,
  EMPLOYEE_DIRECTORY_PAGE_SIZES,
  getEmployeeDirectoryQueryKey,
  parseEmployeeDirectorySearchParams,
  shouldApplyEmployeeDirectoryRefresh,
  type EmployeeDirectoryColumnKey,
  type EmployeeDirectoryCompletionFilter,
  type EmployeeDirectoryLoginFilter,
  type EmployeeDirectoryPageSize,
  type EmployeeDirectoryQueryInput,
  type EmployeeDirectorySortField,
  type EmployeeDirectoryStatusFilter,
} from '@/lib/employees/directory-policy'
import type {
  EmployeeDirectoryResponse,
  EmployeeDirectoryRow,
} from '@/lib/employees/directory'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { StatusBadge } from '@/components/status-badge'
import {
  ManagerSearchCombobox,
  type ManagerOption,
} from '@/components/employees/manager-search-combobox'
import { toast } from '@/hooks/use-toast'

const EmployeeQuickProfileButton = dynamic(
  () =>
    import('@/components/employee-quick-profile-dialog').then(
      (m) => m.EmployeeQuickProfileButton
    ),
  { ssr: false }
)
const EmployeeDocumentsButton = dynamic(
  () => import('./actions').then((m) => m.EmployeeDocumentsButton),
  { ssr: false }
)
const EditEmployeeButton = dynamic(
  () => import('./actions').then((m) => m.EditEmployeeButton),
  { ssr: false }
)

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

function EmployeeAvatar({ row }: { row: EmployeeDirectoryRow }) {
  const [imgFailed, setImgFailed] = useState(false)
  if (row.hasPhoto && !imgFailed) {
    return (
      <img
        src={`/api/employees/${row.id}/photo`}
        alt=""
        width={32}
        height={32}
        decoding="async"
        onError={() => setImgFailed(true)}
        className="size-8 shrink-0 rounded-full border border-border object-cover bg-muted"
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-foreground"
    >
      {getInitials(row.name)}
    </span>
  )
}

function SortIcon({
  field,
  sortBy,
  sortDir,
}: {
  field: EmployeeDirectorySortField
  sortBy: EmployeeDirectorySortField
  sortDir: 'asc' | 'desc'
}) {
  if (sortBy !== field) {
    return <ArrowUpDown className="h-3.5 w-3.5 opacity-50" aria-hidden="true" />
  }
  return sortDir === 'asc' ? (
    <ArrowUp className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
  ) : (
    <ArrowDown className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
  )
}

function buildPageNumbers(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const pages: Array<number | 'ellipsis'> = [1]
  const start = Math.max(2, currentPage - 1)
  const end = Math.min(totalPages - 1, currentPage + 1)
  if (start > 2) pages.push('ellipsis')
  for (let p = start; p <= end; p++) pages.push(p)
  if (end < totalPages - 1) pages.push('ellipsis')
  pages.push(totalPages)
  return pages
}

export function EmployeeDirectoryClient({
  initialData,
  initialQuery,
  canExport,
  canManageRole,
  canAssignSuperAdmin,
}: {
  initialData: EmployeeDirectoryResponse
  initialQuery: EmployeeDirectoryQueryInput
  canExport: boolean
  canManageRole: boolean
  canAssignSuperAdmin: boolean
}) {
  const [data, setData] = useState<EmployeeDirectoryResponse>(initialData)
  const [query, setQuery] = useState<EmployeeDirectoryQueryInput>(initialQuery)
  const [searchInput, setSearchInput] = useState(initialQuery.search ?? '')
  const [loading, setLoading] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(() =>
    countActiveDirectoryFilters(initialQuery) > 0
  )
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [visibleColumns, setVisibleColumns] = useState<EmployeeDirectoryColumnKey[]>([
    ...DEFAULT_VISIBLE_EMPLOYEE_COLUMNS,
  ])
  const [selectedManagerOpt, setSelectedManagerOpt] = useState<ManagerOption | null>(
    initialData.filterOptions.selectedManager
  )
  const [quickProfileTarget, setQuickProfileTarget] = useState<EmployeeDirectoryRow | null>(null)
  const [documentsTarget, setDocumentsTarget] = useState<EmployeeDirectoryRow | null>(null)
  const [editTarget, setEditTarget] = useState<EmployeeDirectoryRow | null>(null)
  const [isMobile, setIsMobile] = useState<boolean | null>(null)

  const columnsRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const activeRequestIdRef = useRef(0)
  const inFlightRequestIdRef = useRef<number | null>(null)
  const hasMountedInitialSyncRef = useRef(false)
  const isFirstRender = useRef(true)
  const queryRef = useRef(query)

  useEffect(() => {
    queryRef.current = query
  }, [query])

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  // Hydrate column visibility preference from localStorage
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(EMPLOYEE_DIRECTORY_COLUMN_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((k): k is EmployeeDirectoryColumnKey =>
          (EMPLOYEE_DIRECTORY_COLUMN_KEYS as ReadonlyArray<string>).includes(k)
        )
        if (valid.length > 0) setVisibleColumns(valid)
      }
    } catch {
      // Ignore storage parse failures
    }
  }, [])

  // Close columns popover on outside click
  useEffect(() => {
    if (!columnsOpen) return
    function handleOutside(e: MouseEvent) {
      if (columnsRef.current && !columnsRef.current.contains(e.target as Node)) {
        setColumnsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [columnsOpen])

  // Sync with server refresh (e.g. after AddEmployee / EditEmployee router.refresh())
  // only when the server payload matches the active client query and no newer request is in flight.
  useEffect(() => {
    if (!hasMountedInitialSyncRef.current) {
      hasMountedInitialSyncRef.current = true
      return
    }
    const initialQueryKey = getEmployeeDirectoryQueryKey(initialQuery)
    const activeQueryKey = getEmployeeDirectoryQueryKey(queryRef.current)
    if (
      !shouldApplyEmployeeDirectoryRefresh({
        initialQueryKey,
        activeQueryKey,
        hasInFlightRequest: inFlightRequestIdRef.current !== null,
      })
    ) {
      return
    }
    setData(initialData)
    setSelectedManagerOpt(initialData.filterOptions.selectedManager)
  }, [initialData, initialQuery])

  const fetchDirectory = useCallback(
    async (
      nextQuery: EmployeeDirectoryQueryInput,
      options?: { updateHistory?: boolean }
    ) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const requestId = activeRequestIdRef.current + 1
      activeRequestIdRef.current = requestId
      inFlightRequestIdRef.current = requestId

      const sp = buildEmployeeDirectorySearchParams(nextQuery)
      const qs = sp.toString()
      const nextUrl = qs ? `/employees?${qs}` : '/employees'
      if (options?.updateHistory !== false && typeof window !== 'undefined') {
        window.history.replaceState(null, '', nextUrl)
      }

      setLoading(true)
      setFetchError(null)
      try {
        const res = await fetch(`/api/employees/directory${qs ? `?${qs}` : ''}`, {
          signal: controller.signal,
          cache: 'no-store',
        })
        const json = await res.json().catch(() => ({}))
        if (controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        if (!res.ok) {
          throw new Error(json.error || 'Failed to load employee directory')
        }
        const nextData = json.data as EmployeeDirectoryResponse
        setData((prev) => ({
          ...nextData,
          filterOptions:
            nextData.filterOptions.companies.length > 0
              ? nextData.filterOptions
              : prev.filterOptions,
        }))
        if (nextData.page !== nextQuery.page) {
          setQuery((prev) => {
            const synced = { ...prev, page: nextData.page }
            queryRef.current = synced
            return synced
          })
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          activeRequestIdRef.current !== requestId ||
          (err as { name?: string })?.name === 'AbortError'
        ) {
          return
        }
        setFetchError(err instanceof Error ? err.message : 'Failed to load employee directory')
      } finally {
        if (activeRequestIdRef.current === requestId) {
          inFlightRequestIdRef.current = null
          if (!controller.signal.aborted) {
            setLoading(false)
          }
        }
      }
    },
    []
  )

  const applyQuery = useCallback(
    (updater: (prev: EmployeeDirectoryQueryInput) => EmployeeDirectoryQueryInput) => {
      const next = updater(queryRef.current)
      queryRef.current = next
      setQuery(next)
      void fetchDirectory(next)
    },
    [fetchDirectory]
  )

  // Reconcile URL search params on mount (e.g. browser Back returning to a
  // replaceState URL while Next.js restores cached initial SSR props).
  useEffect(() => {
    if (typeof window === 'undefined') return
    const urlParams = Object.fromEntries(new URLSearchParams(window.location.search).entries())
    const urlQuery = parseEmployeeDirectorySearchParams(urlParams)
    if (getEmployeeDirectoryQueryKey(urlQuery) !== getEmployeeDirectoryQueryKey(queryRef.current)) {
      queryRef.current = urlQuery
      setQuery(urlQuery)
      setSearchInput(urlQuery.search ?? '')
      if (countActiveDirectoryFilters(urlQuery) > 0) {
        setFiltersOpen(true)
      }
      void fetchDirectory(urlQuery, { updateHistory: false })
    }
  }, [fetchDirectory])

  // Debounced search (300ms)
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      return
    }
    const trimmed = searchInput.trim()
    const currentSearch = (query.search ?? '').trim()
    if (trimmed === currentSearch) return

    const timer = window.setTimeout(() => {
      applyQuery((prev) => ({
        ...prev,
        page: 1,
        search: trimmed || undefined,
      }))
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, query.search, applyQuery])

  const activeFilterCount = useMemo(() => countActiveDirectoryFilters(query), [query])
  const hasAnyFilterOrSearch = activeFilterCount > 0 || Boolean(query.search?.trim())

  const returnToUrl = useMemo(() => {
    const qs = buildEmployeeDirectorySearchParams(query).toString()
    return qs ? `/employees?${qs}` : '/employees'
  }, [query])

  const scopedDepartments = useMemo(() => {
    const all = data.filterOptions.departments
    return query.companyId ? all.filter((d) => d.companyId === query.companyId) : all
  }, [data.filterOptions.departments, query.companyId])

  const scopedDesignations = useMemo(() => {
    const all = data.filterOptions.designations
    return query.companyId ? all.filter((d) => d.companyId === query.companyId) : all
  }, [data.filterOptions.designations, query.companyId])

  const scopedLocations = useMemo(() => {
    const all = data.filterOptions.locations
    return query.companyId ? all.filter((l) => l.companyId === query.companyId) : all
  }, [data.filterOptions.locations, query.companyId])

  function toggleColumn(key: EmployeeDirectoryColumnKey) {
    setVisibleColumns((prev) => {
      const exists = prev.includes(key)
      const next = exists
        ? prev.length > 1
          ? prev.filter((k) => k !== key)
          : prev
        : [...prev, key]
      try {
        window.localStorage.setItem(EMPLOYEE_DIRECTORY_COLUMN_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage write errors
      }
      return next
    })
  }

  function handleSort(field: EmployeeDirectorySortField) {
    applyQuery((prev) => {
      if (prev.sortBy !== field) {
        return { ...prev, page: 1, sortBy: field, sortDir: 'asc' }
      }
      if (prev.sortDir === 'asc') {
        return { ...prev, page: 1, sortBy: field, sortDir: 'desc' }
      }
      return { ...prev, page: 1, sortBy: 'employeeCode', sortDir: 'asc' }
    })
  }

  function handleClearAll() {
    setSearchInput('')
    setSelectedManagerOpt(null)
    applyQuery(() => ({
      ...DEFAULT_EMPLOYEE_DIRECTORY_QUERY,
      pageSize: query.pageSize,
    }))
  }

  async function handleExportExcel() {
    if (!canExport || exporting) return
    setExporting(true)
    try {
      const sp = buildEmployeeDirectorySearchParams({
        ...query,
        page: 1,
        pageSize: 25,
      })
      const qs = sp.toString()
      const res = await fetch(`/api/employees/export${qs ? `?${qs}` : ''}`, {
        cache: 'no-store',
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        throw new Error(json.error || 'Failed to export employees')
      }
      const blob = await res.blob()
      const headerName = res.headers.get('X-Export-Filename')
      const filename =
        headerName || `employees-directory-${new Date().toISOString().slice(0, 10)}.xlsx`
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      toast({
        title: 'Export downloaded',
        description: `Exported ${res.headers.get('X-Export-Record-Count') ?? data.total} employee record(s).`,
      })
    } catch (err) {
      toast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to export employees.',
        variant: 'destructive',
      })
    } finally {
      setExporting(false)
    }
  }

  const isColVisible = (key: EmployeeDirectoryColumnKey) => visibleColumns.includes(key)
  const startItem = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1
  const endItem = Math.min(data.total, data.page * data.pageSize)
  const pageNumbers = useMemo(
    () => buildPageNumbers(data.page, data.totalPages),
    [data.page, data.totalPages]
  )

  return (
    <div className="space-y-4">
      {/* Primary Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search ID, name, email, mobile, designation..."
            aria-label="Search employees"
            className="flex min-h-11 w-full rounded-lg border border-border bg-card pl-9 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quick Status Selector */}
          <Select
            value={query.status}
            onValueChange={(val) =>
              applyQuery((prev) => ({
                ...prev,
                page: 1,
                status: val as EmployeeDirectoryStatusFilter,
              }))
            }
          >
            <SelectTrigger aria-label="Employment status filter" className="min-h-11 w-[140px] bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ACTIVE">Active only</SelectItem>
              <SelectItem value="INACTIVE">Inactive only</SelectItem>
              <SelectItem value="ALL">All statuses</SelectItem>
            </SelectContent>
          </Select>

          {/* Filters Toggle */}
          <Button
            type="button"
            variant={filtersOpen || activeFilterCount > 0 ? 'secondary' : 'outline'}
            onClick={() => setFiltersOpen((prev) => !prev)}
            aria-expanded={filtersOpen}
            className="min-h-11 gap-2"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 font-mono text-[11px] font-semibold text-primary-foreground tabular-nums">
                {activeFilterCount}
              </span>
            )}
          </Button>

          {/* Columns Visibility */}
          <div ref={columnsRef} className="relative">
            <Button
              type="button"
              variant="outline"
              onClick={() => setColumnsOpen((prev) => !prev)}
              aria-expanded={columnsOpen}
              className="min-h-11 gap-2"
            >
              <Columns3 className="h-4 w-4" aria-hidden="true" />
              <span>Columns</span>
            </Button>
            {columnsOpen && (
              <div
                role="dialog"
                aria-label="Toggle table columns"
                className="absolute right-0 z-50 mt-1.5 w-56 rounded-lg border border-border bg-card p-2 shadow-md"
              >
                <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  Visible columns
                </div>
                <div className="space-y-0.5">
                  {EMPLOYEE_DIRECTORY_COLUMN_CATALOG.map((col) => {
                    const checked = isColVisible(col.key)
                    return (
                      <label
                        key={col.key}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumn(col.key)}
                          className="h-4 w-4 rounded border-border accent-primary"
                        />
                        <span>{col.label}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Excel Export (SUPER_ADMIN & COMPANY_ADMIN only) */}
          {canExport && (
            <Button
              type="button"
              variant="outline"
              onClick={handleExportExcel}
              disabled={exporting}
              className="min-h-11 gap-2"
            >
              {exporting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Export Excel</span>
            </Button>
          )}

          {hasAnyFilterOrSearch && (
            <Button
              type="button"
              variant="ghost"
              onClick={handleClearAll}
              className="min-h-11 gap-1.5 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Clear All Filters</span>
            </Button>
          )}
        </div>
      </div>

      {/* Collapsible Advanced Filters */}
      {filtersOpen && (
        <section
          aria-label="Advanced employee filters"
          className="rounded-xl border border-border bg-card p-4 space-y-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* Company */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-company" className="text-xs">
                Company
              </Label>
              <Select
                value={query.companyId ?? '__all__'}
                onValueChange={(val) => {
                  const nextCompany = val === '__all__' ? undefined : val
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    companyId: nextCompany,
                    departmentId: undefined,
                    designationId: undefined,
                    locationId: undefined,
                  }))
                }}
              >
                <SelectTrigger id="dir-filter-company" className="min-h-11 w-full">
                  <SelectValue placeholder="All companies" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All companies</SelectItem>
                  {data.filterOptions.companies.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.code} · {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Department */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-dept" className="text-xs">
                Department
              </Label>
              <Select
                value={query.departmentId ?? '__all__'}
                onValueChange={(val) =>
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    departmentId: val === '__all__' ? undefined : val,
                  }))
                }
              >
                <SelectTrigger id="dir-filter-dept" className="min-h-11 w-full">
                  <SelectValue placeholder="All departments" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All departments</SelectItem>
                  {scopedDepartments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Designation */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-desig" className="text-xs">
                Designation
              </Label>
              <Select
                value={query.designationId ?? '__all__'}
                onValueChange={(val) =>
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    designationId: val === '__all__' ? undefined : val,
                  }))
                }
              >
                <SelectTrigger id="dir-filter-desig" className="min-h-11 w-full">
                  <SelectValue placeholder="All designations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All designations</SelectItem>
                  {scopedDesignations.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Reporting Manager (Independent Server Search) */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-manager" className="text-xs">
                Reporting Manager
              </Label>
              <ManagerSearchCombobox
                id="dir-filter-manager"
                value={query.managerId}
                selectedLabel={
                  selectedManagerOpt
                    ? `${selectedManagerOpt.employeeCode} · ${selectedManagerOpt.name}`
                    : undefined
                }
                companyId={query.companyId}
                onSelect={(mgr) => {
                  setSelectedManagerOpt(mgr)
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    managerId: mgr?.id,
                  }))
                }}
              />
            </div>

            {/* Employment Type */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-emptype" className="text-xs">
                Employment Type
              </Label>
              <Select
                value={query.employmentType ?? '__all__'}
                onValueChange={(val) =>
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    employmentType: val === '__all__' ? undefined : (val as EmploymentType),
                  }))
                }
              >
                <SelectTrigger id="dir-filter-emptype" className="min-h-11 w-full">
                  <SelectValue placeholder="All types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All types</SelectItem>
                  {EMPLOYMENT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {EMPLOYMENT_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Probation Status */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-probation" className="text-xs">
                Probation Status
              </Label>
              <Select
                value={query.probationStatus ?? '__all__'}
                onValueChange={(val) =>
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    probationStatus: val === '__all__' ? undefined : (val as ProbationStatus),
                  }))
                }
              >
                <SelectTrigger id="dir-filter-probation" className="min-h-11 w-full">
                  <SelectValue placeholder="All probation statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All probation statuses</SelectItem>
                  {PROBATION_STATUSES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {PROBATION_STATUS_LABELS[p]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Work Location */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-location" className="text-xs">
                Work Location
              </Label>
              <Select
                value={query.locationId ?? '__all__'}
                onValueChange={(val) =>
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    locationId: val === '__all__' ? undefined : val,
                  }))
                }
              >
                <SelectTrigger id="dir-filter-location" className="min-h-11 w-full">
                  <SelectValue placeholder="All locations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All locations</SelectItem>
                  {scopedLocations.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.name} ({l.city})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Work Mode */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-workmode" className="text-xs">
                Work Mode
              </Label>
              <Select
                value={query.workMode ?? '__all__'}
                onValueChange={(val) =>
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    workMode: val === '__all__' ? undefined : (val as WorkMode),
                  }))
                }
              >
                <SelectTrigger id="dir-filter-workmode" className="min-h-11 w-full">
                  <SelectValue placeholder="All work modes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All work modes</SelectItem>
                  {WORK_MODES.map((m) => (
                    <SelectItem key={m} value={m}>
                      {WORK_MODE_LABELS[m]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Joining Date From */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-joined-from" className="text-xs">
                Joined From
              </Label>
              <Input
                id="dir-filter-joined-from"
                type="date"
                value={query.joinedFrom ?? ''}
                onChange={(e) => {
                  const nextVal = e.target.value || undefined
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    joinedFrom: nextVal,
                  }))
                }}
                className="min-h-11"
              />
            </div>

            {/* Joining Date To */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-joined-to" className="text-xs">
                Joined To
              </Label>
              <Input
                id="dir-filter-joined-to"
                type="date"
                value={query.joinedTo ?? ''}
                onChange={(e) => {
                  const nextVal = e.target.value || undefined
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    joinedTo: nextVal,
                  }))
                }}
                className="min-h-11"
              />
            </div>

            {/* Login Activation Status */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-login" className="text-xs">
                Login Activation
              </Label>
              <Select
                value={query.loginStatus ?? '__all__'}
                onValueChange={(val) =>
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    loginStatus:
                      val === '__all__' ? undefined : (val as EmployeeDirectoryLoginFilter),
                  }))
                }
              >
                <SelectTrigger id="dir-filter-login" className="min-h-11 w-full">
                  <SelectValue placeholder="All login states" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All login states</SelectItem>
                  <SelectItem value="ACTIVE">Enabled</SelectItem>
                  <SelectItem value="DISABLED">Disabled</SelectItem>
                  <SelectItem value="NOT_PROVISIONED">Not provisioned</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Profile Completion Status */}
            <div className="space-y-1.5">
              <Label htmlFor="dir-filter-completion" className="text-xs">
                Profile Completion
              </Label>
              <Select
                value={query.profileCompletion ?? '__all__'}
                onValueChange={(val) =>
                  applyQuery((prev) => ({
                    ...prev,
                    page: 1,
                    profileCompletion:
                      val === '__all__'
                        ? undefined
                        : (val as EmployeeDirectoryCompletionFilter),
                  }))
                }
              >
                <SelectTrigger id="dir-filter-completion" className="min-h-11 w-full">
                  <SelectValue placeholder="All completion levels" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All completion levels</SelectItem>
                  <SelectItem value="COMPLETE">Complete (100%)</SelectItem>
                  <SelectItem value="INCOMPLETE">Incomplete (&lt;100%)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </section>
      )}

      {/* Fetch Error Banner */}
      {fetchError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <span>{fetchError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchDirectory(query)}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Desktop Table */}
      {isMobile !== true && (
      <div
        aria-busy={loading}
        className="hidden md:block rounded-xl border border-border bg-card overflow-x-auto"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <button
                  type="button"
                  onClick={() => handleSort('name')}
                  className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                >
                  <span>Employee</span>
                  <SortIcon field="name" sortBy={query.sortBy} sortDir={query.sortDir} />
                </button>
              </TableHead>
              {isColVisible('employeeCode') && (
                <TableHead>
                  <button
                    type="button"
                    onClick={() => handleSort('employeeCode')}
                    className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                  >
                    <span>Employee ID</span>
                    <SortIcon
                      field="employeeCode"
                      sortBy={query.sortBy}
                      sortDir={query.sortDir}
                    />
                  </button>
                </TableHead>
              )}
              {isColVisible('email') && (
                <TableHead>
                  <button
                    type="button"
                    onClick={() => handleSort('email')}
                    className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                  >
                    <span>Official Email</span>
                    <SortIcon field="email" sortBy={query.sortBy} sortDir={query.sortDir} />
                  </button>
                </TableHead>
              )}
              {isColVisible('phone') && <TableHead>Mobile</TableHead>}
              {isColVisible('company') && <TableHead>Company</TableHead>}
              {isColVisible('department') && <TableHead>Department</TableHead>}
              {isColVisible('designation') && (
                <TableHead>
                  <button
                    type="button"
                    onClick={() => handleSort('designation')}
                    className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                  >
                    <span>Designation</span>
                    <SortIcon
                      field="designation"
                      sortBy={query.sortBy}
                      sortDir={query.sortDir}
                    />
                  </button>
                </TableHead>
              )}
              {isColVisible('manager') && <TableHead>Reporting Manager</TableHead>}
              {isColVisible('joinedAt') && (
                <TableHead>
                  <button
                    type="button"
                    onClick={() => handleSort('joinedAt')}
                    className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                  >
                    <span>Joining Date</span>
                    <SortIcon
                      field="joinedAt"
                      sortBy={query.sortBy}
                      sortDir={query.sortDir}
                    />
                  </button>
                </TableHead>
              )}
              {isColVisible('status') && (
                <TableHead>
                  <button
                    type="button"
                    onClick={() => handleSort('status')}
                    className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                  >
                    <span>Status</span>
                    <SortIcon field="status" sortBy={query.sortBy} sortDir={query.sortDir} />
                  </button>
                </TableHead>
              )}
              <TableHead className="text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>

          <TableBody className={loading && data.rows.length > 0 ? 'opacity-60 pointer-events-none transition-opacity duration-150' : undefined}>
            {loading && data.rows.length === 0 &&
              Array.from({ length: Math.min(5, query.pageSize) }).map((_, idx) => (
                <TableRow key={`skeleton-${idx}`}>
                  <TableCell colSpan={visibleColumns.length + 2}>
                    <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
                  </TableCell>
                </TableRow>
              ))}

            {!loading && data.rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={visibleColumns.length + 2} className="py-12 text-center">
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-foreground">
                      {hasAnyFilterOrSearch
                        ? 'No employees match your current search or filters.'
                        : 'No employees found.'}
                    </p>
                    {hasAnyFilterOrSearch && (
                      <Button type="button" variant="outline" size="sm" onClick={handleClearAll}>
                        Clear All Filters
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            )}

            {data.rows.map((row) => {
                const detailHref = `/employees/${row.id}?returnTo=${encodeURIComponent(returnToUrl)}`
                return (
                  <TableRow key={row.id}>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <EmployeeAvatar row={row} />
                        <div className="min-w-0">
                          <Link
                            href={detailHref}
                            className="font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                          >
                            {row.name}
                          </Link>
                          <div className="text-[11px] text-muted-foreground">
                            {row.loginLabel} · {row.profileCompletionPct}% complete
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    {isColVisible('employeeCode') && (
                      <TableCell className="font-mono text-xs">{row.employeeCode}</TableCell>
                    )}
                    {isColVisible('email') && (
                      <TableCell className="text-xs text-muted-foreground">{row.email}</TableCell>
                    )}
                    {isColVisible('phone') && (
                      <TableCell className="font-mono text-xs tabular-nums">
                        {row.phone || '-'}
                      </TableCell>
                    )}
                    {isColVisible('company') && (
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {row.assignments.map((a) => (
                            <span
                              key={a.id}
                              className={
                                a.isPrimary
                                  ? 'inline-flex items-center gap-1 rounded-md border border-secondary bg-secondary/20 px-2 py-0.5 font-mono text-xs font-medium text-primary'
                                  : 'inline-flex items-center rounded-md border border-border px-2 py-0.5 font-mono text-xs text-foreground'
                              }
                            >
                              {a.code}
                            </span>
                          ))}
                        </div>
                      </TableCell>
                    )}
                    {isColVisible('department') && (
                      <TableCell className="text-xs">{row.departmentName || '-'}</TableCell>
                    )}
                    {isColVisible('designation') && (
                      <TableCell className="text-xs">{row.designation}</TableCell>
                    )}
                    {isColVisible('manager') && (
                      <TableCell className="text-xs">{row.managerName}</TableCell>
                    )}
                    {isColVisible('joinedAt') && (
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {row.joinedAtLabel}
                      </TableCell>
                    )}
                    {isColVisible('status') && (
                      <TableCell>
                        <StatusBadge value={row.status} />
                      </TableCell>
                    )}
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Quick profile for ${row.name}`}
                          title="Quick profile"
                          className="min-h-11 min-w-11"
                          onClick={() => setQuickProfileTarget(row)}
                        >
                          <User className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Documents for ${row.name}`}
                          title="Documents"
                          className="min-h-11 min-w-11"
                          onClick={() => setDocumentsTarget(row)}
                        >
                          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Edit employee"
                          className="min-h-11 min-w-11"
                          onClick={() => setEditTarget(row)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
          </TableBody>
        </Table>
      </div>
      )}

      {/* Mobile Cards */}
      {isMobile !== false && (
      <div
        aria-busy={loading}
        className={`space-y-3 md:hidden ${loading && data.rows.length > 0 ? 'opacity-60 pointer-events-none transition-opacity duration-150' : ''}`}
      >
        {loading && data.rows.length === 0 &&
          Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={`mob-skeleton-${idx}`}
              className="h-32 animate-pulse rounded-xl border border-border bg-card"
            />
          ))}

        {!loading && data.rows.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-6 text-center space-y-2">
            <p className="text-sm font-medium text-foreground">
              {hasAnyFilterOrSearch
                ? 'No employees match your current search or filters.'
                : 'No employees found.'}
            </p>
            {hasAnyFilterOrSearch && (
              <Button type="button" variant="outline" size="sm" onClick={handleClearAll}>
                Clear All Filters
              </Button>
            )}
          </div>
        )}

        {data.rows.map((row) => {
            const detailHref = `/employees/${row.id}?returnTo=${encodeURIComponent(returnToUrl)}`
            return (
              <article
                key={`mob-${row.id}`}
                className="rounded-xl border border-border bg-card p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <EmployeeAvatar row={row} />
                    <div className="min-w-0">
                      <Link
                        href={detailHref}
                        className="block truncate font-medium text-foreground hover:underline"
                      >
                        {row.name}
                      </Link>
                      <div className="font-mono text-xs text-muted-foreground">
                        {row.employeeCode}
                      </div>
                    </div>
                  </div>
                  <StatusBadge value={row.status} />
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <div className="truncate text-muted-foreground">
                    <span className="font-medium text-foreground">Designation:</span>{' '}
                    {row.designation}
                  </div>
                  <div className="truncate text-muted-foreground">
                    <span className="font-medium text-foreground">Dept:</span>{' '}
                    {row.departmentName || '-'}
                  </div>
                  <div className="col-span-2 truncate text-muted-foreground">
                    <span className="font-medium text-foreground">Email:</span> {row.email}
                  </div>
                  <div className="truncate text-muted-foreground font-mono tabular-nums">
                    <span className="font-sans font-medium text-foreground">Mobile:</span>{' '}
                    {row.phone || '-'}
                  </div>
                  <div className="truncate text-muted-foreground">
                    <span className="font-medium text-foreground">Manager:</span>{' '}
                    {row.managerName}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                  <div className="flex flex-wrap gap-1">
                    {row.assignments.map((a) => (
                      <span
                        key={a.id}
                        className="inline-flex items-center rounded-md border border-border px-2 py-0.5 font-mono text-[11px]"
                      >
                        {a.code}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Quick profile for ${row.name}`}
                      title="Quick profile"
                      className="min-h-11 min-w-11"
                      onClick={() => setQuickProfileTarget(row)}
                    >
                      <User className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Documents for ${row.name}`}
                      title="Documents"
                      className="min-h-11 min-w-11"
                      onClick={() => setDocumentsTarget(row)}
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Edit employee"
                      className="min-h-11 min-w-11"
                      onClick={() => setEditTarget(row)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </article>
            )
          })}
      </div>
      )}

      {/* Pagination Footer */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {data.total === 0
              ? 'Showing 0 of 0 employees'
              : `Showing ${startItem}–${endItem} of ${data.total} employees`}
          </span>

          <div className="flex items-center gap-1.5">
            <Label htmlFor="dir-page-size" className="text-xs text-muted-foreground">
              Rows per page
            </Label>
            <Select
              value={String(query.pageSize)}
              onValueChange={(val) =>
                applyQuery((prev) => ({
                  ...prev,
                  page: 1,
                  pageSize: Number(val) as EmployeeDirectoryPageSize,
                }))
              }
            >
              <SelectTrigger id="dir-page-size" className="h-9 w-[76px] bg-card text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EMPLOYEE_DIRECTORY_PAGE_SIZES.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <nav aria-label="Employee directory pagination" className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="First page"
            disabled={data.page <= 1 || loading}
            onClick={() => applyQuery((prev) => ({ ...prev, page: 1 }))}
            className="min-h-10 min-w-10"
          >
            <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Previous page"
            disabled={data.page <= 1 || loading}
            onClick={() => applyQuery((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))}
            className="min-h-10 min-w-10"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>

          <div className="hidden sm:flex items-center gap-1">
            {pageNumbers.map((item, idx) =>
              item === 'ellipsis' ? (
                <span key={`el-${idx}`} className="px-2 text-xs text-muted-foreground">
                  …
                </span>
              ) : (
                <Button
                  key={item}
                  type="button"
                  variant={item === data.page ? 'default' : 'outline'}
                  size="sm"
                  aria-label={`Page ${item}`}
                  aria-current={item === data.page ? 'page' : undefined}
                  disabled={loading}
                  onClick={() => applyQuery((prev) => ({ ...prev, page: item }))}
                  className="min-h-10 min-w-10 tabular-nums"
                >
                  {item}
                </Button>
              )
            )}
          </div>

          <span className="sm:hidden px-2 text-xs text-muted-foreground tabular-nums">
            Page {data.page} of {data.totalPages}
          </span>

          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Next page"
            disabled={data.page >= data.totalPages || loading}
            onClick={() =>
              applyQuery((prev) => ({ ...prev, page: Math.min(data.totalPages, prev.page + 1) }))
            }
            className="min-h-10 min-w-10"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Last page"
            disabled={data.page >= data.totalPages || loading}
            onClick={() => applyQuery((prev) => ({ ...prev, page: data.totalPages }))}
            className="min-h-10 min-w-10"
          >
            <ChevronsRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </nav>
      </div>

      {quickProfileTarget && (
        <EmployeeQuickProfileButton
          employee={{
            id: quickProfileTarget.id,
            name: quickProfileTarget.name,
            employeeCode: quickProfileTarget.employeeCode,
          }}
          open={true}
          hideTrigger
          onOpenChange={(next) => {
            if (!next) setQuickProfileTarget(null)
          }}
        />
      )}

      {documentsTarget && (
        <EmployeeDocumentsButton
          employee={{
            id: documentsTarget.id,
            name: documentsTarget.name,
            employeeCode: documentsTarget.employeeCode,
          }}
          open={true}
          hideTrigger
          onOpenChange={(next) => {
            if (!next) setDocumentsTarget(null)
          }}
        />
      )}

      {editTarget && (
        <EditEmployeeButton
          companies={data.filterOptions.companies}
          canManageRole={canManageRole}
          canAssignSuperAdmin={canAssignSuperAdmin}
          isPartialScopeAdmin={editTarget.isPartialScopeAdmin}
          employee={{
            id: editTarget.id,
            name: editTarget.name,
            phone: editTarget.phone,
            role: editTarget.role,
            designation: editTarget.designation,
            managerId: editTarget.managerId,
            managerName: editTarget.managerName,
            status: editTarget.status,
            companyIds: editTarget.companyIds,
          }}
          open={true}
          hideTrigger
          onOpenChange={(next) => {
            if (!next) setEditTarget(null)
          }}
        />
      )}
    </div>
  )
}
