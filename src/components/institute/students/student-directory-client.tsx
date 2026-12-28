'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Eye,
  Filter,
  Loader2,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { fmtDate } from '@/lib/constants'
import {
  DEFAULT_VISIBLE_DIRECTORY_COLUMNS,
  DIRECTORY_COLUMN_CATALOG,
  DIRECTORY_COLUMN_STORAGE_KEY,
  DIRECTORY_PAGE_SIZES,
  type DirectoryOptionalColumnKey,
  type StudentDirectoryFilters,
  type StudentDirectoryPageSize,
  type StudentDirectoryQueryInput,
  type StudentDirectoryResponse,
  type StudentDirectoryRow,
  type StudentDirectorySortField,
  type StudentDirectoryTab,
} from '@/lib/institute/student-directory-policy'
import type { StudentExportFormat } from '@/lib/institute/student-export'
import { buildStudentProfileHref } from '@/lib/institute/student-profile-view'
import { toast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { StudentAvatar } from './student-avatar'
import {
  DirectoryStatsStrip,
  type DirectoryStatMetricKey,
} from './directory-stats-strip'
import {
  DirectoryColumnsMenu,
  parseSafeStoredColumns,
  persistStoredColumns,
} from './directory-columns-menu'
import {
  ActiveFilterChips,
  DirectoryFiltersDrawer,
  countAppliedFilters,
} from './directory-filters-drawer'
import {
  StudentMobileList,
  StudentRowOverflowMenu,
  type StudentRowActionsCallbacks,
} from './student-mobile-list'

const ArchiveStudentButton = dynamic(
  () =>
    import('@/app/(app)/institute/students/actions').then((m) => m.ArchiveStudentButton),
  { ssr: false }
)
const RestoreStudentButton = dynamic(
  () =>
    import('@/app/(app)/institute/students/actions').then((m) => m.RestoreStudentButton),
  { ssr: false }
)
const StudentDetailsButton = dynamic(
  () =>
    import('@/app/(app)/institute/students/actions').then((m) => m.StudentDetailsButton),
  { ssr: false }
)
const StudentQuickPreviewDrawer = dynamic(
  () => import('./student-quick-preview-drawer').then((m) => m.StudentQuickPreviewDrawer),
  { ssr: false }
)
const StudentDraftList = dynamic(
  () => import('./student-draft-list').then((m) => m.StudentDraftList),
  { ssr: false }
)

const SOURCE_DISPLAY: Record<string, string> = {
  WALK_IN: 'Walk-in',
  REFERRAL: 'Referral',
  COLLEGE: 'College',
  SOCIAL_MEDIA: 'Social Media',
  WEBSITE: 'Website',
  PLACEMENT_DRIVE: 'Placement Drive',
  OTHER: 'Other',
}

function buildDirectoryApiParams(query: StudentDirectoryQueryInput): URLSearchParams {
  const sp = new URLSearchParams()
  sp.set('tab', query.tab)
  sp.set('page', String(query.page))
  sp.set('pageSize', String(query.pageSize))
  sp.set('sortBy', query.sortBy)
  sp.set('sortDir', query.sortDir)
  if (query.search?.trim()) sp.set('search', query.search.trim())
  if (query.courseId) sp.set('courseId', query.courseId)
  if (query.batchId) sp.set('batchId', query.batchId)
  if (query.trainingStatus) sp.set('trainingStatus', query.trainingStatus)
  if (query.registrationSource) sp.set('registrationSource', query.registrationSource)
  if (query.regDateFrom) sp.set('regDateFrom', query.regDateFrom)
  if (query.regDateTo) sp.set('regDateTo', query.regDateTo)
  if (query.qualification) sp.set('qualification', query.qualification)
  if (query.experienceType) sp.set('experienceType', query.experienceType)
  if (query.preferredLocation) sp.set('preferredLocation', query.preferredLocation)
  if (query.skill) sp.set('skill', query.skill)
  if (query.hasResume) sp.set('hasResume', query.hasResume)
  if (query.completionMin !== undefined) sp.set('completionMin', String(query.completionMin))
  if (query.completionMax !== undefined) sp.set('completionMax', String(query.completionMax))
  if (query.missing && query.missing.length > 0) sp.set('missing', query.missing.join(','))
  if (query.placedJoinedOnly) sp.set('placedJoinedOnly', '1')
  return sp
}

function buildSafeUrlParams(query: StudentDirectoryQueryInput): string {
  // Never place user-entered PII/search strings into URL query parameters
  const sp = new URLSearchParams()
  if (query.tab !== 'active') sp.set('tab', query.tab)
  if (query.page > 1) sp.set('page', String(query.page))
  if (query.pageSize !== 20) sp.set('pageSize', String(query.pageSize))
  if (query.sortBy !== 'registrationDate') sp.set('sortBy', query.sortBy)
  if (query.sortDir !== 'desc') sp.set('sortDir', query.sortDir)
  if (query.courseId) sp.set('courseId', query.courseId)
  if (query.batchId) sp.set('batchId', query.batchId)
  if (query.trainingStatus) sp.set('trainingStatus', query.trainingStatus)
  if (query.registrationSource) sp.set('registrationSource', query.registrationSource)
  if (query.regDateFrom) sp.set('regDateFrom', query.regDateFrom)
  if (query.regDateTo) sp.set('regDateTo', query.regDateTo)
  if (query.qualification) sp.set('qualification', query.qualification)
  if (query.experienceType) sp.set('experienceType', query.experienceType)
  if (query.preferredLocation) sp.set('preferredLocation', query.preferredLocation)
  if (query.skill) sp.set('skill', query.skill)
  if (query.hasResume) sp.set('hasResume', query.hasResume)
  if (query.completionMin !== undefined) sp.set('completionMin', String(query.completionMin))
  if (query.completionMax !== undefined) sp.set('completionMax', String(query.completionMax))
  if (query.missing && query.missing.length > 0) sp.set('missing', query.missing.join(','))
  if (query.placedJoinedOnly) sp.set('placedJoinedOnly', '1')
  const qs = sp.toString()
  return qs ? `/institute/students?${qs}` : '/institute/students'
}

export function StudentDirectoryClient({
  initialData,
  initialQuery,
  initialDetailStudent,
}: {
  initialData: StudentDirectoryResponse
  initialQuery: StudentDirectoryQueryInput
  initialDetailStudent: { id: string; code: string; name: string } | null
}) {
  const router = useRouter()
  const [data, setData] = useState<StudentDirectoryResponse>(initialData)
  const [query, setQuery] = useState<StudentDirectoryQueryInput>(initialQuery)
  const [searchInput, setSearchInput] = useState<string>(initialQuery.search ?? '')
  const [isLoading, setIsLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [visibleColumns, setVisibleColumns] = useState<DirectoryOptionalColumnKey[]>([
    ...DEFAULT_VISIBLE_DIRECTORY_COLUMNS,
  ])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [exportAllFilteredSelected, setExportAllFilteredSelected] = useState(false)
  const [exporting, setExporting] = useState(false)

  const [previewStudentId, setPreviewStudentId] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [detailStudent, setDetailStudent] = useState<{
    id: string
    code: string
    name: string
  } | null>(initialDetailStudent)
  const [archiveTarget, setArchiveTarget] = useState<StudentDirectoryRow | null>(null)
  const [restoreTarget, setRestoreTarget] = useState<StudentDirectoryRow | null>(null)

  const lastSyncedQueryKeyRef = useRef<string>(JSON.stringify(initialQuery))
  const [isMobile, setIsMobile] = useState<boolean | null>(null)
  const fetchSeqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const tabRefs = useRef<Partial<Record<StudentDirectoryTab, HTMLButtonElement | null>>>({})

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const sync = () => setIsMobile(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DIRECTORY_COLUMN_STORAGE_KEY)
      setVisibleColumns(parseSafeStoredColumns(raw))
    } catch {
      setVisibleColumns([...DEFAULT_VISIBLE_DIRECTORY_COLUMNS])
    }
  }, [])

  function handleColumnsChange(next: DirectoryOptionalColumnKey[]) {
    setVisibleColumns(next)
    persistStoredColumns(next)
  }

  const fetchDirectory = useCallback(async (nextQuery: StudentDirectoryQueryInput) => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const seq = ++fetchSeqRef.current

    setIsLoading(true)
    setLoadError(null)
    try {
      const params = buildDirectoryApiParams(nextQuery)
      const res = await fetch(`/api/students/directory?${params.toString()}`, {
        signal: controller.signal,
        cache: 'no-store',
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        data?: StudentDirectoryResponse
        error?: string
      }
      if (seq !== fetchSeqRef.current) return
      if (!res.ok || !json.data) {
        setLoadError(json.error || 'Failed to load student directory')
        return
      }
      setData(json.data)
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== fetchSeqRef.current) return
      setLoadError(err instanceof Error ? err.message : 'Network error loading students')
    } finally {
      if (seq === fetchSeqRef.current) {
        setIsLoading(false)
      }
    }
  }, [])

  // Debounce search input (~300ms)
  useEffect(() => {
    const trimmed = searchInput.trim() || undefined
    if ((query.search || undefined) === trimmed) return
    const timer = window.setTimeout(() => {
      setSelectedIds(new Set())
      setExportAllFilteredSelected(false)
      setQuery((prev) => ({
        ...prev,
        search: trimmed,
        page: 1,
      }))
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, query.search])

  // Fetch whenever query updates after initial SSR mount (StrictMode-safe)
  useEffect(() => {
    const nextKey = JSON.stringify(query)
    if (nextKey === lastSyncedQueryKeyRef.current) {
      return
    }
    lastSyncedQueryKeyRef.current = nextKey
    if (typeof window !== 'undefined') {
      const safeUrl = buildSafeUrlParams(query)
      window.history.replaceState(null, '', safeUrl)
    }
    void fetchDirectory(query)
  }, [query, fetchDirectory])

  function applyQueryUpdate(updater: (prev: StudentDirectoryQueryInput) => StudentDirectoryQueryInput) {
    setQuery((prev) => updater(prev))
  }

  function handleTabChange(nextTab: StudentDirectoryTab) {
    if (nextTab === query.tab) return
    setSelectedIds(new Set())
    setExportAllFilteredSelected(false)
    applyQueryUpdate((prev) => ({
      ...prev,
      tab: nextTab,
      page: 1,
    }))
  }

  function handleDirectoryTabKeyDown(
    e: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) {
    const tabOrder: StudentDirectoryTab[] = ['active', 'drafts', 'archived']
    let nextIndex: number | null = null
    if (e.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabOrder.length
    else if (e.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + tabOrder.length) % tabOrder.length
    } else if (e.key === 'Home') nextIndex = 0
    else if (e.key === 'End') nextIndex = tabOrder.length - 1
    if (nextIndex === null) return
    e.preventDefault()
    const nextTab = tabOrder[nextIndex]
    handleTabChange(nextTab)
    tabRefs.current[nextTab]?.focus()
  }

  function handleFiltersApply(nextFilters: StudentDirectoryFilters) {
    setSelectedIds(new Set())
    setExportAllFilteredSelected(false)
    applyQueryUpdate((prev) => ({
      tab: prev.tab === 'drafts' ? 'active' : prev.tab,
      page: 1,
      pageSize: prev.pageSize,
      sortBy: prev.sortBy,
      sortDir: prev.sortDir,
      search: prev.search,
      ...nextFilters,
    }))
  }

  function handleClearAllFilters() {
    setSelectedIds(new Set())
    setExportAllFilteredSelected(false)
    applyQueryUpdate((prev) => ({
      tab: prev.tab,
      page: 1,
      pageSize: prev.pageSize,
      sortBy: prev.sortBy,
      sortDir: prev.sortDir,
      search: prev.search,
    }))
  }

  const activeMetric: DirectoryStatMetricKey | null = useMemo(() => {
    if (query.tab !== 'active') return null
    if (query.trainingStatus === 'IN_TRAINING') return 'inTraining'
    if (query.placedJoinedOnly) return 'placedJoined'
    if (query.missing?.length === 1 && query.missing[0] === 'RESUME_MISSING') return 'resumePending'
    if (countAppliedFilters(query) === 0) return 'total'
    return null
  }, [query])

  function handleSelectStatMetric(metric: DirectoryStatMetricKey) {
    setSelectedIds(new Set())
    setExportAllFilteredSelected(false)

    if (metric === 'total') {
      applyQueryUpdate((prev) => ({
        tab: 'active',
        page: 1,
        pageSize: prev.pageSize,
        sortBy: prev.sortBy,
        sortDir: prev.sortDir,
        search: prev.search,
      }))
      return
    }

    if (metric === 'inTraining') {
      const toggleOff = activeMetric === 'inTraining'
      applyQueryUpdate((prev) => ({
        tab: 'active',
        page: 1,
        pageSize: prev.pageSize,
        sortBy: prev.sortBy,
        sortDir: prev.sortDir,
        search: prev.search,
        ...(toggleOff ? {} : { trainingStatus: 'IN_TRAINING' }),
      }))
      return
    }

    if (metric === 'placedJoined') {
      const toggleOff = activeMetric === 'placedJoined'
      applyQueryUpdate((prev) => ({
        tab: 'active',
        page: 1,
        pageSize: prev.pageSize,
        sortBy: prev.sortBy,
        sortDir: prev.sortDir,
        search: prev.search,
        ...(toggleOff ? {} : { placedJoinedOnly: true }),
      }))
      return
    }

    if (metric === 'resumePending') {
      const toggleOff = activeMetric === 'resumePending'
      applyQueryUpdate((prev) => ({
        tab: 'active',
        page: 1,
        pageSize: prev.pageSize,
        sortBy: prev.sortBy,
        sortDir: prev.sortDir,
        search: prev.search,
        ...(toggleOff ? {} : { missing: ['RESUME_MISSING'] }),
      }))
    }
  }

  function handleSort(field: StudentDirectorySortField) {
    applyQueryUpdate((prev) => {
      const sameField = prev.sortBy === field
      return {
        ...prev,
        page: 1,
        sortBy: field,
        sortDir: sameField ? (prev.sortDir === 'asc' ? 'desc' : 'asc') : 'asc',
      }
    })
  }

  async function handleCopyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value)
      toast({ title: `${label} copied`, description: value })
    } catch {
      toast({ title: 'Copy failed', description: `Could not copy ${label}`, variant: 'destructive' })
    }
  }

  async function handleExport(format: StudentExportFormat, scope: 'selected' | 'filtered') {
    if (query.tab === 'drafts') return
    if (scope === 'selected' && selectedIds.size === 0) return

    setExporting(true)
    try {
      const effectiveScope =
        scope === 'selected' && exportAllFilteredSelected ? 'filtered' : scope
      const params = buildDirectoryApiParams(query)
      params.set('format', format)
      params.set('tab', query.tab === 'archived' ? 'archived' : 'active')
      params.set('scope', effectiveScope)
      params.set('columns', visibleColumns.join(','))
      if (effectiveScope === 'selected') {
        params.set('ids', Array.from(selectedIds).join(','))
      }

      const res = await fetch(`/api/students/export?${params.toString()}`, {
        method: 'GET',
        cache: 'no-store',
      })
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string }
        toast({
          title: 'Export failed',
          description: json.error || 'Could not generate export file',
          variant: 'destructive',
        })
        return
      }

      const blob = await res.blob()
      const disposition = res.headers.get('Content-Disposition') ?? ''
      const match = disposition.match(/filename="([^"]+)"/)
      const filename =
        match?.[1] ?? `students-${query.tab}.${format}`

      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      toast({ title: `Exported ${format.toUpperCase()}`, description: filename })
    } catch {
      toast({
        title: 'Export failed',
        description: 'Network error while exporting students',
        variant: 'destructive',
      })
    } finally {
      setExporting(false)
    }
  }

  const visibleRowIds = useMemo(() => data.rows.map((r) => r.id), [data.rows])
  const allVisibleSelected =
    visibleRowIds.length > 0 && visibleRowIds.every((id) => selectedIds.has(id))
  const someVisibleSelected =
    visibleRowIds.some((id) => selectedIds.has(id)) && !allVisibleSelected

  function handleToggleSelectAllVisible(checked: boolean) {
    setExportAllFilteredSelected(false)
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (checked) {
        for (const id of visibleRowIds) next.add(id)
      } else {
        for (const id of visibleRowIds) next.delete(id)
      }
      return next
    })
  }

  const currentSafeDirectoryUrl = useMemo(() => buildSafeUrlParams(query), [query])
  const getStudentProfileHref = useCallback(
    (studentId: string) => buildStudentProfileHref(studentId, currentSafeDirectoryUrl),
    [currentSafeDirectoryUrl]
  )

  const rowCallbacks: StudentRowActionsCallbacks = {
    onSelectChange: (studentId, checked) => {
      setExportAllFilteredSelected(false)
      setSelectedIds((prev) => {
        const next = new Set(prev)
        if (checked) next.add(studentId)
        else next.delete(studentId)
        return next
      })
    },
    onOpenPreview: (studentId) => {
      setPreviewStudentId(studentId)
      setPreviewOpen(true)
    },
    onViewDetails: (student) => {
      router.push(getStudentProfileHref(student.id))
    },
    onEdit: (student) => {
      if (student.archivedAt) return
      router.push(getStudentProfileHref(student.id))
    },
    onCopyText: (value, label) => {
      void handleCopyText(value, label)
    },
    onArchive: (student) => {
      setArchiveTarget(student)
    },
    onRestore: (student) => {
      setRestoreTarget(student)
    },
  }

  const activeFiltersCount = countAppliedFilters(query)
  const visibleColumnDefs = useMemo(
    () =>
      DIRECTORY_COLUMN_CATALOG.filter((c) => visibleColumns.includes(c.key)),
    [visibleColumns]
  )

  const showStart = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1
  const showEnd = data.total === 0 ? 0 : Math.min(data.page * data.pageSize, data.total)

  function renderSortIcon(field: StudentDirectorySortField) {
    if (query.sortBy !== field) {
      return <ArrowUpDown className="h-3.5 w-3.5 opacity-45" aria-hidden="true" />
    }
    return query.sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5 text-[#92400E] dark:text-amber-400" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 text-[#92400E] dark:text-amber-400" aria-hidden="true" />
    )
  }

  function renderOptionalCell(row: StudentDirectoryRow, colKey: DirectoryOptionalColumnKey) {
    switch (colKey) {
      case 'phone':
        return (
          <span className="font-mono text-[13px] whitespace-nowrap">
            {row.phone || '—'}
          </span>
        )
      case 'course':
        return row.courseName ? (
          <span className="text-[14px]" title={row.courseName}>
            {row.courseName}
            {row.courseCount > 1 && (
              <span className="ml-1 text-xs text-muted-foreground">
                +{row.courseCount - 1}
              </span>
            )}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )
      case 'batch':
        return row.batchName ? (
          <span className="text-[13px]" title={row.batchName}>
            {row.batchName}
            {row.batchCount > 1 && (
              <span className="ml-1 text-xs text-muted-foreground">
                +{row.batchCount - 1}
              </span>
            )}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )
      case 'status':
        return (
          <span className="text-[13px] font-medium text-foreground whitespace-nowrap">
            {row.status.replaceAll('_', ' ')}
          </span>
        )
      case 'completion':
        return (
          <div className="min-w-[112px] max-w-[140px]">
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="font-mono tabular-nums font-medium">
                {row.completionPercentage}%
              </span>
            </div>
            <div
              className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuenow={row.completionPercentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${row.name} profile completion ${row.completionPercentage}%`}
            >
              <div
                className="h-full bg-[#92400E] dark:bg-amber-500 transition-[width] duration-150 ease-out motion-reduce:transition-none"
                style={{ width: `${row.completionPercentage}%` }}
              />
            </div>
          </div>
        )
      case 'email':
        return (
          <span className="text-[13px] text-muted-foreground max-w-[200px] truncate block" title={row.email || undefined}>
            {row.email || '—'}
          </span>
        )
      case 'registrationDate':
        return (
          <span className="text-[13px] tabular-nums whitespace-nowrap text-muted-foreground">
            {fmtDate(row.registrationDate)}
          </span>
        )
      case 'registrationSource':
        return (
          <span className="text-[13px] text-muted-foreground whitespace-nowrap">
            {row.registrationSource
              ? SOURCE_DISPLAY[row.registrationSource] ?? row.registrationSource
              : '—'}
          </span>
        )
      case 'education':
        return (
          <span className="text-[13px] max-w-[180px] truncate block" title={row.educationSummary || undefined}>
            {row.educationSummary || '—'}
          </span>
        )
      case 'qualification':
        return <span className="text-[13px]">{row.qualification || '—'}</span>
      case 'resumeStatus':
        return (
          <span
            className={cn(
              'text-[13px] font-medium whitespace-nowrap',
              row.hasResume
                ? 'text-[#166534] dark:text-green-400'
                : 'text-[#92400E] dark:text-amber-400'
            )}
          >
            {row.hasResume ? 'Uploaded' : 'Pending'}
          </span>
        )
      case 'trainingStatus':
        return (
          <span className="text-[13px] text-muted-foreground whitespace-nowrap">
            {row.trainingStatus ? row.trainingStatus.replaceAll('_', ' ') : '—'}
          </span>
        )
      case 'placementStatus':
        return (
          <span className="text-[13px] whitespace-nowrap">
            {row.placementStatus === 'JOINED'
              ? `Joined${row.placementCompanyName ? ` · ${row.placementCompanyName}` : ''}`
              : row.placementStatus
                ? row.placementStatus.replaceAll('_', ' ')
                : '—'}
          </span>
        )
      case 'preferredLocation':
        return (
          <span className="text-[13px] text-muted-foreground max-w-[160px] truncate block">
            {row.preferredLocations.length > 0 ? row.preferredLocations.join(', ') : '—'}
          </span>
        )
      case 'experienceType':
        return (
          <span className="text-[13px] whitespace-nowrap">
            {row.experienceType === 'FRESHER'
              ? 'Fresher'
              : row.experienceType === 'EXPERIENCED'
                ? 'Experienced'
                : '—'}
          </span>
        )
      case 'lastUpdated':
        return (
          <span className="text-[13px] tabular-nums text-muted-foreground whitespace-nowrap">
            {fmtDate(row.updatedAt)}
          </span>
        )
    }
  }

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold tracking-tight text-[#18181B] dark:text-foreground leading-tight">
            Students
          </h1>
          <p className="text-[13px] text-[#52525B] dark:text-muted-foreground mt-0.5">
            Active official records, registration drafts, and archived learners
          </p>
        </div>
        <Button
          asChild
          data-tour="student-register-link"
          className="h-11 min-h-11 rounded-[6px] bg-[#18181B] text-white hover:bg-[#18181B]/90 dark:bg-primary dark:text-primary-foreground px-4 text-[14px] font-medium transition-colors duration-150 ease-out motion-reduce:transition-none"
        >
          <Link href="/institute/students/new">
            <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Register Student
          </Link>
        </Button>
      </div>

      {/* Minimal Typography-Based Statistics Strip */}
      <DirectoryStatsStrip
        stats={data.stats}
        activeMetric={activeMetric}
        onSelectMetric={handleSelectStatMetric}
      />

      {/* Tabs: Active | Drafts | Archived (44px+ mobile touch targets) */}
      <div
        role="tablist"
        aria-label="Student views"
        className="flex items-center gap-1 border-b border-border/70"
      >
        {(
          [
            { id: 'active', label: 'Active', count: data.tabCounts.active },
            { id: 'drafts', label: 'Drafts', count: data.tabCounts.drafts },
            { id: 'archived', label: 'Archived', count: data.tabCounts.archived },
          ] as const
        ).map((t, index) => {
          const isActive = query.tab === t.id
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el
              }}
              type="button"
              role="tab"
              id={`directory-tab-${t.id}`}
              aria-controls={`directory-tabpanel-${t.id}`}
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              onClick={() => handleTabChange(t.id)}
              onKeyDown={(e) => handleDirectoryTabKeyDown(e, index)}
              className={cn(
                'min-h-11 px-3.5 sm:px-4 text-[14px] font-medium transition-colors duration-150 ease-out motion-reduce:transition-none border-b-2 -mb-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40',
                isActive
                  ? 'border-[#92400E] text-[#92400E] dark:border-amber-400 dark:text-amber-400'
                  : 'border-transparent text-[#52525B] dark:text-muted-foreground hover:text-foreground'
              )}
            >
              {t.label}{' '}
              <span className="ml-0.5 tabular-nums text-[13px] opacity-80">
                ({t.count})
              </span>
            </button>
          )
        })}
      </div>

      <div
        role="tabpanel"
        id={`directory-tabpanel-${query.tab}`}
        aria-labelledby={`directory-tab-${query.tab}`}
        aria-busy={isLoading}
        className="space-y-5"
      >
        <p className="sr-only" role="status" aria-live="polite">
          {isLoading ? 'Loading students...' : ''}
        </p>
      {/* Toolbar: Search, Filters, Columns, Export */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={
              query.tab === 'drafts'
                ? 'Search drafts by ID, name, mobile, or email…'
                : 'Search students by name, ID, mobile, or email…'
            }
            aria-label="Search students"
            className="h-11 rounded-[6px] border-[#D4D4D8] dark:border-input bg-card pl-9 pr-9 text-[15px] shadow-none"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
              className="absolute right-0.5 top-1/2 -translate-y-1/2 h-11 w-11 inline-flex items-center justify-center rounded-[6px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {query.tab !== 'drafts' && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setFiltersOpen(true)}
              className={cn(
                'h-11 min-h-11 rounded-[6px] border-[#D4D4D8] dark:border-input bg-card px-3.5 text-[14px] font-medium',
                activeFiltersCount > 0 &&
                  'border-[#92400E]/60 text-[#92400E] dark:border-amber-400/60 dark:text-amber-400'
              )}
            >
              <Filter className="h-4 w-4 mr-2" aria-hidden="true" />
              Filters
              {activeFiltersCount > 0 && (
                <span className="ml-1.5 rounded bg-[#92400E]/15 dark:bg-amber-400/20 px-1.5 py-0.5 text-[11px] tabular-nums">
                  {activeFiltersCount}
                </span>
              )}
            </Button>

            <div className="hidden md:block">
              <DirectoryColumnsMenu
                visibleColumns={visibleColumns}
                onChangeColumns={handleColumnsChange}
              />
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  disabled={exporting}
                  className="h-11 min-h-11 rounded-[6px] border-[#D4D4D8] dark:border-input bg-card px-3.5 text-[14px] font-medium"
                >
                  {exporting ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4 mr-2 text-muted-foreground" aria-hidden="true" />
                  )}
                  Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {selectedIds.size > 0 && (
                  <>
                    <DropdownMenuLabel className="text-xs text-muted-foreground">
                      {exportAllFilteredSelected
                        ? `All Filtered Selected (${data.total})`
                        : `Selected Records (${selectedIds.size})`}
                    </DropdownMenuLabel>
                    <DropdownMenuItem
                      onSelect={() => void handleExport('csv', 'selected')}
                      className="min-h-10"
                    >
                      Export Selected (CSV)
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => void handleExport('xlsx', 'selected')}
                      className="min-h-10"
                    >
                      Export Selected (Excel .xlsx)
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuLabel className="text-xs text-muted-foreground">
                  Filtered Results ({data.total})
                </DropdownMenuLabel>
                <DropdownMenuItem
                  disabled={data.total === 0}
                  onSelect={() => void handleExport('csv', 'filtered')}
                  className="min-h-10"
                >
                  Export All Filtered (CSV)
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={data.total === 0}
                  onSelect={() => void handleExport('xlsx', 'filtered')}
                  className="min-h-10"
                >
                  Export All Filtered (Excel .xlsx)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {/* Active Filter Chips */}
      {query.tab !== 'drafts' && (
        <ActiveFilterChips
          filters={query}
          options={data.filterOptions}
          onChange={handleFiltersApply}
          onClearAll={handleClearAllFilters}
        />
      )}

      {/* Bulk Selection Bar (Export Only) */}
      {query.tab !== 'drafts' && selectedIds.size > 0 && (
        <div
          role="region"
          aria-label="Bulk export selection"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#92400E]/30 bg-[#92400E]/[0.05] dark:border-amber-500/30 dark:bg-amber-500/10 px-4 py-2.5 text-[13px]"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground tabular-nums">
              {exportAllFilteredSelected
                ? `All ${data.total} matching filtered student(s) selected for export`
                : `${selectedIds.size} selected from visible page`}
            </span>
            {!exportAllFilteredSelected && data.total > selectedIds.size && (
              <button
                type="button"
                onClick={() => setExportAllFilteredSelected(true)}
                className="min-h-11 sm:min-h-0 font-medium text-[#92400E] dark:text-amber-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40 rounded px-1"
              >
                Select all {data.total} matching filtered records
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSelectedIds(new Set())
                setExportAllFilteredSelected(false)
              }}
              className="min-h-11 sm:min-h-0 text-muted-foreground hover:text-foreground hover:underline px-1"
            >
              Clear selection
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={exporting}
              onClick={() => void handleExport('csv', 'selected')}
              className="min-h-11 sm:h-9 sm:min-h-9 rounded-[6px]"
            >
              Export Selected CSV
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={exporting}
              onClick={() => void handleExport('xlsx', 'selected')}
              className="min-h-11 sm:h-9 sm:min-h-9 rounded-[6px] bg-[#18181B] text-white hover:bg-[#18181B]/90 dark:bg-primary dark:text-primary-foreground"
            >
              Export Selected Excel
            </Button>
          </div>
        </div>
      )}

      {/* Error State */}
      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#B91C1C]/40 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-sm"
        >
          <span className="text-[#B91C1C] dark:text-destructive">{loadError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchDirectory(query)}
            className="h-9 rounded-[6px]"
          >
            Retry
          </Button>
        </div>
      )}

      {/* Content by Tab */}
      {query.tab === 'drafts' ? (
        <StudentDraftList
          drafts={data.drafts}
          onDraftDiscarded={() => void fetchDirectory(query)}
        />
      ) : (
        <div className={cn('space-y-4 transition-opacity duration-150 ease-out motion-reduce:transition-none', isLoading && 'opacity-70')}>
          {/* Desktop Data Table */}
          {isMobile !== true && (
            <div className="hidden md:block rounded-[8px] border border-border/70 bg-card overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border/70 bg-muted/40 text-left text-[13px] font-medium text-[#52525B] dark:text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-11 px-3 py-3">
                      <div className="flex items-center justify-center">
                        <Checkbox
                          checked={
                            allVisibleSelected
                              ? true
                              : someVisibleSelected
                                ? 'indeterminate'
                                : false
                          }
                          onCheckedChange={(checked) =>
                            handleToggleSelectAllVisible(checked === true)
                          }
                          aria-label="Select all visible rows"
                        />
                      </div>
                    </th>

                    <th
                      scope="col"
                      className="px-3 py-3"
                      aria-sort={
                        query.sortBy === 'name'
                          ? query.sortDir === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('name')}
                        className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-[#92400E] dark:hover:text-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40 rounded px-1 -ml-1"
                      >
                        <span>Student</span>
                        {renderSortIcon('name')}
                      </button>
                    </th>

                    {visibleColumnDefs.map((col) => {
                      const sortable = Boolean(col.sortField)
                      return (
                        <th
                          key={col.key}
                          scope="col"
                          className="px-3 py-3 whitespace-nowrap"
                          aria-sort={
                            col.sortField && query.sortBy === col.sortField
                              ? query.sortDir === 'asc'
                                ? 'ascending'
                                : 'descending'
                              : 'none'
                          }
                        >
                          {sortable && col.sortField ? (
                            <button
                              type="button"
                              onClick={() => handleSort(col.sortField!)}
                              className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-[#92400E] dark:hover:text-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40 rounded px-1 -ml-1"
                            >
                              <span>{col.label}</span>
                              {renderSortIcon(col.sortField)}
                            </button>
                          ) : (
                            col.label
                          )}
                        </th>
                      )
                    })}

                    <th scope="col" className="px-3 py-3 text-right whitespace-nowrap">
                      Actions
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-border/60">
                  {data.rows.map((row) => {
                    const isSelected = selectedIds.has(row.id)
                    return (
                      <tr
                        key={row.id}
                        className={cn(
                          'transition-colors duration-150 ease-out motion-reduce:transition-none hover:bg-muted/35',
                          isSelected && 'bg-[#92400E]/[0.04] dark:bg-amber-500/[0.06]'
                        )}
                      >
                        <td className="px-3 py-3 align-middle">
                          <div className="flex items-center justify-center">
                            <Checkbox
                              checked={isSelected}
                              onCheckedChange={(checked) =>
                                rowCallbacks.onSelectChange(row.id, checked === true)
                              }
                              aria-label={`Select ${row.name}`}
                            />
                          </div>
                        </td>

                        <td className="px-3 py-3 align-middle">
                          <div className="flex items-center gap-3 min-w-[200px] max-w-[280px]">
                            <StudentAvatar gender={row.gender} name={row.name} size={36} />
                            <div className="min-w-0">
                              <Link
                                href={getStudentProfileHref(row.id)}
                                className="block max-w-full truncate text-left text-[14px] font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40 rounded"
                              >
                                {row.name}
                              </Link>
                              <span className="block font-mono text-[12px] text-muted-foreground">
                                {row.code}
                              </span>
                            </div>
                          </div>
                        </td>

                        {visibleColumnDefs.map((col) => (
                          <td key={col.key} className="px-3 py-3 align-middle">
                            {renderOptionalCell(row, col.key)}
                          </td>
                        ))}

                        <td className="px-3 py-3 align-middle text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-0.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => rowCallbacks.onOpenPreview(row.id)}
                              aria-label={`Quick preview ${row.name}`}
                              className="h-11 w-11 min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
                            >
                              <Eye className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            <StudentRowOverflowMenu row={row} callbacks={rowCallbacks} />
                          </div>
                        </td>
                      </tr>
                    )
                  })}

                  {data.rows.length === 0 && (
                    <tr>
                      <td
                        colSpan={3 + visibleColumnDefs.length}
                        className="px-6 py-12 text-center text-sm text-muted-foreground"
                      >
                        <Users className="h-8 w-8 mx-auto mb-2 opacity-35" aria-hidden="true" />
                        {activeFiltersCount > 0 || query.search
                          ? 'No students match the current search or filters.'
                          : query.tab === 'archived'
                            ? 'No archived students.'
                            : 'No students registered yet.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Mobile Compact List */}
          {isMobile !== false && (
            data.rows.length > 0 ? (
              <StudentMobileList
                rows={data.rows}
                selectedIds={selectedIds}
                callbacks={rowCallbacks}
                getStudentProfileHref={getStudentProfileHref}
              />
            ) : (
              <div className="md:hidden rounded-[8px] border border-border/70 bg-card px-6 py-10 text-center text-sm text-muted-foreground">
                <Users className="h-8 w-8 mx-auto mb-2 opacity-35" aria-hidden="true" />
                {activeFiltersCount > 0 || query.search
                  ? 'No students match the current search or filters.'
                  : query.tab === 'archived'
                    ? 'No archived students.'
                    : 'No students registered yet.'}
              </div>
            )
          )}
        </div>
      )}

      {/* Server-Side Pagination Footer */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 text-[13px] text-[#52525B] dark:text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          <span className="tabular-nums">
            Showing {showStart}–{showEnd} of {data.total}
          </span>

          <div className="flex items-center gap-2">
            <span className="sr-only sm:not-sr-only">Rows per page</span>
            <Select
              value={String(data.pageSize)}
              onValueChange={(v) => {
                const nextSize = Number(v) as StudentDirectoryPageSize
                applyQueryUpdate((prev) => ({
                  ...prev,
                  page: 1,
                  pageSize: nextSize,
                }))
              }}
            >
              <SelectTrigger
                aria-label="Rows per page"
                className="h-11 min-h-11 w-[88px] rounded-[6px] border-[#D4D4D8] dark:border-input bg-card text-[13px]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DIRECTORY_PAGE_SIZES.map((sz) => (
                  <SelectItem key={sz} value={String(sz)}>
                    {sz} / page
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <nav
          aria-label="Directory pagination"
          className="flex items-center gap-1.5"
        >
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={data.page <= 1 || isLoading}
            onClick={() => applyQueryUpdate((prev) => ({ ...prev, page: 1 }))}
            aria-label="First page"
            className="h-11 w-11 min-h-11 min-w-11 rounded-[6px]"
          >
            <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={data.page <= 1 || isLoading}
            onClick={() =>
              applyQueryUpdate((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))
            }
            aria-label="Previous page"
            className="h-11 w-11 min-h-11 min-w-11 rounded-[6px]"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>

          <span
            aria-current="page"
            className="px-2.5 text-[13px] font-medium text-foreground tabular-nums whitespace-nowrap"
          >
            Page {data.page} of {data.totalPages}
          </span>

          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={data.page >= data.totalPages || isLoading}
            onClick={() =>
              applyQueryUpdate((prev) => ({
                ...prev,
                page: Math.min(data.totalPages, prev.page + 1),
              }))
            }
            aria-label="Next page"
            className="h-11 w-11 min-h-11 min-w-11 rounded-[6px]"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={data.page >= data.totalPages || isLoading}
            onClick={() =>
              applyQueryUpdate((prev) => ({ ...prev, page: data.totalPages }))
            }
            aria-label="Last page"
            className="h-11 w-11 min-h-11 min-w-11 rounded-[6px]"
          >
            <ChevronsRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </nav>
      </div>
      </div>

      {/* Drawers & Action Dialogs */}
      <DirectoryFiltersDrawer
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        appliedFilters={query}
        options={data.filterOptions}
        filteredTotal={data.total}
        onApply={handleFiltersApply}
        onClearAll={handleClearAllFilters}
      />

      {previewOpen && (
        <StudentQuickPreviewDrawer
          studentId={previewStudentId}
          open={true}
          onOpenChange={setPreviewOpen}
          getStudentProfileHref={getStudentProfileHref}
        />
      )}

      {detailStudent && (
        <StudentDetailsButton
          studentId={detailStudent.id}
          studentName={detailStudent.name}
          studentCode={detailStudent.code}
          open={true}
          hideTrigger
          onOpenChange={(next) => {
            if (!next) setDetailStudent(null)
          }}
        />
      )}

      {archiveTarget && (
        <ArchiveStudentButton
          student={{
            id: archiveTarget.id,
            code: archiveTarget.code,
            name: archiveTarget.name,
          }}
          open={true}
          hideTrigger
          onOpenChange={(next) => {
            if (!next) setArchiveTarget(null)
          }}
          onSuccess={() => void fetchDirectory(query)}
        />
      )}

      {restoreTarget && (
        <RestoreStudentButton
          student={{
            id: restoreTarget.id,
            code: restoreTarget.code,
            name: restoreTarget.name,
          }}
          open={true}
          hideTrigger
          onOpenChange={(next) => {
            if (!next) setRestoreTarget(null)
          }}
          onSuccess={() => void fetchDirectory(query)}
        />
      )}
    </div>
  )
}
