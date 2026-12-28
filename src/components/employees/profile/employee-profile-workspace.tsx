'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Pencil,
  FileEdit,
  Lock,
  Loader2,
  Clock,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/status-badge'
import { EmployeeDocumentsPanel } from '@/components/employee-documents'
import {
  EMPLOYEE_GENDER_LABELS,
  EMPLOYEE_MARITAL_STATUS_LABELS,
  ROLE_LABELS,
  fmtDate,
  type EmployeeGender,
  type EmployeeMaritalStatus,
} from '@/lib/constants'
import { getInitials, type EmployeeAddress } from '@/lib/employees/registration'
import type { EmployeeProfileDTO } from '@/lib/employees/profile-policy'
import type {
  ProfileCompletionResult,
  ProfileTabKey,
} from '@/lib/employees/profile-completion'
import type { ChangeRequestItem } from './profile-section-drawers'

const AddressRequestDrawer = dynamic(
  () => import('./profile-section-drawers').then((m) => m.AddressRequestDrawer),
  { ssr: false }
)
const EmergencyContactsDrawer = dynamic(
  () => import('./profile-section-drawers').then((m) => m.EmergencyContactsDrawer),
  { ssr: false }
)
const PersonalRequestDrawer = dynamic(
  () => import('./profile-section-drawers').then((m) => m.PersonalRequestDrawer),
  { ssr: false }
)
const PreferredNameDrawer = dynamic(
  () => import('./profile-section-drawers').then((m) => m.PreferredNameDrawer),
  { ssr: false }
)
const PrimaryMobileRequestDrawer = dynamic(
  () => import('./profile-section-drawers').then((m) => m.PrimaryMobileRequestDrawer),
  { ssr: false }
)
const ReviewRequestDrawer = dynamic(
  () => import('./profile-section-drawers').then((m) => m.ReviewRequestDrawer),
  { ssr: false }
)
const SelfContactDrawer = dynamic(
  () => import('./profile-section-drawers').then((m) => m.SelfContactDrawer),
  { ssr: false }
)
const EmploymentTab = dynamic(
  () => import('./employment-tab').then((m) => m.EmploymentTab),
  { ssr: false }
)
const EducationTab = dynamic(
  () => import('./education-tab').then((m) => m.EducationTab),
  { ssr: false }
)
const WorkHistoryTab = dynamic(
  () => import('./work-history-tab').then((m) => m.WorkHistoryTab),
  { ssr: false }
)
const LifecycleTab = dynamic(
  () => import('./lifecycle-tab').then((m) => m.LifecycleTab),
  { ssr: false }
)

interface HistoryItem {
  id: string
  action: string
  entity: string
  createdAt: string
  actorName: string
  actorRole: string | null
  meta: {
    section?: string
    source?: string
    changedFields?: string[]
    status?: string
  }
}

interface CorrectionHistoryItem {
  id: string
  section: string
  changedFields: string[]
  reason: string
  createdAt: string
  actorName: string
  actorRole: string | null
}

export interface EmployeeProfileWorkspaceProps {
  initialProfile: EmployeeProfileDTO
  initialCompletion: ProfileCompletionResult
  initialPendingCount: number
  currentUserId: string
  isSelf: boolean
  canViewHistory: boolean
  canEditSelfFields: boolean
  canRequestChanges: boolean
  canReviewRequests: boolean
  canDirectCorrect?: boolean
  documentsReadOnly?: boolean
  passwordSlot?: ReactNode
}

function formatAddressBlock(addr: EmployeeAddress | null): string {
  if (!addr) return '—'
  return [
    addr.line1,
    addr.line2,
    addr.city,
    addr.district,
    addr.state,
    addr.postalCode,
    addr.country,
  ]
    .filter((p) => p && p.trim())
    .join(', ')
}

export function EmployeeProfileWorkspace({
  initialProfile,
  initialCompletion,
  initialPendingCount,
  currentUserId,
  isSelf,
  canViewHistory,
  canEditSelfFields,
  canRequestChanges,
  canReviewRequests,
  canDirectCorrect = false,
  documentsReadOnly = true,
  passwordSlot,
}: EmployeeProfileWorkspaceProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const requestedTab = searchParams.get('tab') as ProfileTabKey | null

  const validTabs: Array<{ key: ProfileTabKey; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'personal', label: 'Personal' },
    { key: 'contact', label: 'Contact' },
    { key: 'address', label: 'Address' },
    { key: 'emergency', label: 'Emergency Contact' },
    { key: 'employment', label: 'Employment' },
    { key: 'education', label: 'Education' },
    { key: 'work-history', label: 'Work History' },
    { key: 'lifecycle', label: 'Lifecycle' },
    {
      key: 'requests',
      label: initialPendingCount > 0 ? `Change Requests (${initialPendingCount})` : 'Change Requests',
    },
    ...(canViewHistory ? [{ key: 'history' as const, label: 'History' }] : []),
  ]

  const resolveInitialTab = (): ProfileTabKey => {
    if (requestedTab && validTabs.some((t) => t.key === requestedTab)) {
      return requestedTab
    }
    return 'overview'
  }

  const [activeTab, setActiveTab] = useState<ProfileTabKey>(resolveInitialTab)
  const [profile, setProfile] = useState<EmployeeProfileDTO>(initialProfile)
  const [completion, setCompletion] = useState<ProfileCompletionResult>(initialCompletion)
  const [pendingCount, setPendingCount] = useState<number>(initialPendingCount)
  const [photoFailed, setPhotoFailed] = useState(false)

  // Drawers
  const [preferredNameOpen, setPreferredNameOpen] = useState(false)
  const [contactDrawerOpen, setContactDrawerOpen] = useState(false)
  const [emergencyDrawerOpen, setEmergencyDrawerOpen] = useState(false)
  const [personalReqOpen, setPersonalReqOpen] = useState(false)
  const [personalDrawerMode, setPersonalDrawerMode] = useState<'request' | 'correct'>('request')
  const [mobileReqOpen, setMobileReqOpen] = useState(false)
  const [mobileDrawerMode, setMobileDrawerMode] = useState<'request' | 'correct'>('request')
  const [addressReqOpen, setAddressReqOpen] = useState(false)
  const [addressDrawerMode, setAddressDrawerMode] = useState<'request' | 'correct'>('request')

  // Change requests tab state
  const [requests, setRequests] = useState<ChangeRequestItem[]>([])
  const [requestsLoading, setRequestsLoading] = useState(false)
  const [requestsError, setRequestsError] = useState<string | null>(null)
  const [reviewingRequest, setReviewingRequest] = useState<ChangeRequestItem | null>(null)

  // History tab state
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [corrections, setCorrections] = useState<CorrectionHistoryItem[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)

  const refreshProfile = useCallback(async () => {
    try {
      const res = await fetch(`/api/employees/${profile.id}/profile`, { cache: 'no-store' })
      if (!res.ok) return
      const json = await res.json()
      if (json?.ok && json.data) {
        setProfile(json.data.profile)
        setCompletion(json.data.completion)
        setPendingCount(json.data.pendingRequestsCount ?? 0)
      }
    } finally {
      router.refresh()
    }
  }, [profile.id, router])

  const loadRequests = useCallback(async () => {
    setRequestsLoading(true)
    setRequestsError(null)
    try {
      const res = await fetch(`/api/profile-change-requests?employeeId=${profile.id}`, {
        cache: 'no-store',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setRequestsError(json.error || 'Failed to load change requests')
        return
      }
      setRequests(Array.isArray(json.data) ? json.data : [])
      const pending = Array.isArray(json.data)
        ? json.data.filter((r: ChangeRequestItem) => r.status === 'PENDING').length
        : 0
      setPendingCount(pending)
    } catch {
      setRequestsError('Network error while loading change requests')
    } finally {
      setRequestsLoading(false)
    }
  }, [profile.id])

  const loadHistory = useCallback(async () => {
    if (!canViewHistory) return
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const res = await fetch(`/api/employees/${profile.id}/history`, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setHistoryError(json.error || 'Failed to load profile history')
        return
      }
      setHistory(Array.isArray(json.data) ? json.data : [])
      setCorrections(Array.isArray(json.corrections) ? json.corrections : [])
    } catch {
      setHistoryError('Network error while loading profile history')
    } finally {
      setHistoryLoading(false)
    }
  }, [profile.id, canViewHistory])

  useEffect(() => {
    if (activeTab === 'requests') {
      void loadRequests()
    } else if (activeTab === 'history' && canViewHistory) {
      void loadHistory()
    }
  }, [activeTab, loadRequests, loadHistory, canViewHistory])

  const primaryAssignment = profile.assignments.find((a) => a.isPrimary) ?? profile.assignments[0]
  const extraAssignments = profile.assignments.filter((a) => a.id !== primaryAssignment?.id)
  const initials = getInitials(profile.firstName, profile.lastName, profile.displayName)

  const displayTabs = validTabs.map((t) =>
    t.key === 'requests'
      ? {
          ...t,
          label: pendingCount > 0 ? `Change Requests (${pendingCount})` : 'Change Requests',
        }
      : t
  )

  function handleTabKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      const next = displayTabs[(idx + 1) % displayTabs.length]
      setActiveTab(next.key)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      const prev = displayTabs[(idx - 1 + displayTabs.length) % displayTabs.length]
      setActiveTab(prev.key)
    }
  }

  return (
    <div className="space-y-6">
      {/* Profile Header */}
      <header className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-4 min-w-0">
          <div className="h-16 w-16 shrink-0 rounded-full border border-border bg-muted flex items-center justify-center overflow-hidden">
            {profile.hasPhoto && !photoFailed ? (
              <img
                src={`/api/employees/${profile.id}/photo`}
                alt={profile.displayName}
                width={64}
                height={64}
                decoding="async"
                className="h-full w-full object-cover"
                onError={() => setPhotoFailed(true)}
              />
            ) : (
              <span className="text-lg font-semibold text-foreground select-none">{initials}</span>
            )}
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight text-foreground truncate">
                {profile.displayName}
              </h2>
              <StatusBadge value={profile.status} />
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono font-medium text-foreground">{profile.employeeCode}</span>
              {' · '}
              {profile.designation}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {primaryAssignment && (
                <span>
                  Primary:{' '}
                  <span className="font-mono font-medium text-foreground">
                    {primaryAssignment.company.code}
                  </span>{' '}
                  {primaryAssignment.company.name}
                </span>
              )}
              {extraAssignments.length > 0 && (
                <span>
                  Additional:{' '}
                  {extraAssignments.map((a, i) => (
                    <span key={a.id} className="font-mono text-foreground">
                      {i > 0 ? ', ' : ''}
                      {a.company.code}
                    </span>
                  ))}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Completion meter */}
        <div className="sm:text-right shrink-0 min-w-[160px] space-y-1.5">
          <div className="flex sm:justify-end items-baseline gap-2">
            <span className="text-xs text-muted-foreground">Profile Completion</span>
            <span
              className="font-mono text-lg font-bold tabular-nums text-foreground"
              data-testid="profile-completion-percentage"
            >
              {completion.percentage}%
            </span>
          </div>
          <div
            className="h-2 w-full rounded-full bg-muted overflow-hidden"
            role="progressbar"
            aria-valuenow={completion.percentage}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Profile completion percentage"
          >
            <div
              className="h-full bg-primary transition-[width] duration-300 ease-out"
              style={{ width: `${completion.percentage}%` }}
            />
          </div>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {completion.completedCount} of {completion.totalCount} required items
          </p>
        </div>
      </header>

      {/* Horizontal Scrollable Tabs */}
      <nav aria-label="Employee profile sections" className="border-b border-border overflow-x-auto">
        <div role="tablist" className="flex min-w-max gap-1">
          {displayTabs.map((tab, idx) => {
            const active = activeTab === tab.key
            return (
              <button
                key={tab.key}
                id={`tab-${tab.key}`}
                role="tab"
                type="button"
                aria-selected={active}
                aria-controls={`panel-${tab.key}`}
                tabIndex={active ? 0 : -1}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                onClick={() => setActiveTab(tab.key)}
                className={`relative px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active
                    ? 'text-foreground border-b-2 border-primary'
                    : 'text-muted-foreground hover:text-foreground border-b-2 border-transparent'
                }`}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
      </nav>

      {/* TAB: EMPLOYMENT (E03) */}
      {activeTab === 'employment' && (
        <div
          id="panel-employment"
          role="tabpanel"
          aria-labelledby="tab-employment"
          className="space-y-6"
        >
          <EmploymentTab employeeId={profile.id} />
        </div>
      )}

      {/* TAB: EDUCATION (E04) */}
      {activeTab === 'education' && (
        <div
          id="panel-education"
          role="tabpanel"
          aria-labelledby="tab-education"
          className="space-y-6"
        >
          <EducationTab employeeId={profile.id} />
        </div>
      )}

      {/* TAB: WORK HISTORY (E04) */}
      {activeTab === 'work-history' && (
        <div
          id="panel-work-history"
          role="tabpanel"
          aria-labelledby="tab-work-history"
          className="space-y-6"
        >
          <WorkHistoryTab employeeId={profile.id} />
        </div>
      )}

      {/* TAB: LIFECYCLE (E07) */}
      {activeTab === 'lifecycle' && (
        <div
          id="panel-lifecycle"
          role="tabpanel"
          aria-labelledby="tab-lifecycle"
          className="space-y-6"
        >
          <LifecycleTab employeeId={profile.id} />
        </div>
      )}

      {/* TAB: OVERVIEW */}
      {activeTab === 'overview' && (
        <div
          id="panel-overview"
          role="tabpanel"
          aria-labelledby="tab-overview"
          className="space-y-6"
        >
          {completion.missingFields.length > 0 && (
            <section className="rounded-md border border-warning/30 bg-warning/5 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <AlertCircle className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
                <span>Missing required profile information ({completion.missingFields.length})</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {completion.missingFields.map((item) => (
                  <Button
                    key={item.key}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setActiveTab(item.section)}
                    className="h-8 text-xs"
                  >
                    {item.label}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Pending change requests do not count until approved. Optional fields never reduce completion.
              </p>
            </section>
          )}

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground">Employment Summary</h3>
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4 text-sm border-t border-border pt-4">
              <div>
                <dt className="text-xs text-muted-foreground">Employee ID</dt>
                <dd className="mt-0.5 font-mono font-medium text-foreground flex items-center gap-1.5">
                  {profile.employeeCode}
                  <Lock className="h-3 w-3 text-muted-foreground" aria-label="Protected field" />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Official Email</dt>
                <dd className="mt-0.5 break-all text-foreground flex items-center gap-1.5">
                  {profile.officialEmail}
                  <Lock className="h-3 w-3 text-muted-foreground shrink-0" aria-label="Protected field" />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Role</dt>
                <dd className="mt-0.5 text-foreground">{ROLE_LABELS[profile.role] ?? profile.role}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Designation</dt>
                <dd className="mt-0.5 text-foreground">{profile.designation}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Joined</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-foreground">{fmtDate(profile.joinedAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Reporting Manager</dt>
                <dd className="mt-0.5 text-foreground">
                  {profile.manager ? `${profile.manager.name} (${profile.manager.employeeCode})` : '—'}
                </dd>
              </div>
              {profile.exitDate && (
                <div>
                  <dt className="text-xs text-muted-foreground">Exit Date</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-foreground">{fmtDate(profile.exitDate)}</dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-muted-foreground">Member Since</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-foreground">{fmtDate(profile.memberSince)}</dd>
              </div>
            </dl>
          </section>

          <section className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold text-foreground">Company Assignments</h3>
            <div className="divide-y divide-border border-y border-border">
              {profile.assignments.map((a) => (
                <div key={a.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-medium text-foreground">{a.company.code}</span>
                      <span className="text-foreground">{a.company.name}</span>
                    </div>
                    {a.designation && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{a.designation}</p>
                    )}
                  </div>
                  {a.isPrimary && (
                    <span className="text-xs font-medium text-primary">Primary</span>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold text-foreground">Documents</h3>
            <EmployeeDocumentsPanel
              employeeId={profile.id}
              employeeName={profile.displayName}
              employeeCode={profile.employeeCode}
              readOnly={documentsReadOnly}
            />
          </section>

          {passwordSlot && (
            <section className="space-y-3 border-t border-border pt-4">
              {passwordSlot}
            </section>
          )}
        </div>
      )}

      {/* TAB: PERSONAL */}
      {activeTab === 'personal' && (
        <div
          id="panel-personal"
          role="tabpanel"
          aria-labelledby="tab-personal"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Personal Details</h3>
              <p className="text-xs text-muted-foreground">
                Changes to name, date of birth, or personal details require HR/Admin approval.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {canEditSelfFields && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setPreferredNameOpen(true)}
                  className="min-h-10 active:scale-[0.98] transition-transform duration-150"
                >
                  <Pencil className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Edit Preferred Name
                </Button>
              )}
              {canDirectCorrect && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setPersonalDrawerMode('correct')
                    setPersonalReqOpen(true)
                  }}
                  className="min-h-10 active:scale-[0.98] transition-transform duration-150"
                >
                  <FileEdit className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Direct Correction
                </Button>
              )}
              {canRequestChanges && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setPersonalDrawerMode('request')
                    setPersonalReqOpen(true)
                  }}
                  className="min-h-10 active:scale-[0.98] transition-transform duration-150"
                >
                  <FileEdit className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Request Change
                </Button>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4 text-sm border-t border-border pt-4">
            <div>
              <dt className="text-xs text-muted-foreground">First Name</dt>
              <dd className="mt-0.5 text-foreground">{profile.firstName || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Middle Name</dt>
              <dd className="mt-0.5 text-foreground">{profile.middleName || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Last Name</dt>
              <dd className="mt-0.5 text-foreground">{profile.lastName || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Preferred Name</dt>
              <dd className="mt-0.5 text-foreground">{profile.preferredName || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Date of Birth</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                {profile.dateOfBirth ? fmtDate(profile.dateOfBirth) : '—'}
                {profile.age !== null && (
                  <span className="ml-2 font-sans text-xs text-muted-foreground">({profile.age} yrs)</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Gender</dt>
              <dd className="mt-0.5 text-foreground">
                {profile.gender
                  ? (EMPLOYEE_GENDER_LABELS[profile.gender as EmployeeGender] ?? profile.gender)
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Marital Status</dt>
              <dd className="mt-0.5 text-foreground">
                {profile.maritalStatus
                  ? (EMPLOYEE_MARITAL_STATUS_LABELS[profile.maritalStatus as EmployeeMaritalStatus] ??
                    profile.maritalStatus)
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Blood Group</dt>
              <dd className="mt-0.5 font-mono text-foreground">{profile.bloodGroup || '—'}</dd>
            </div>
          </dl>
        </div>
      )}

      {/* TAB: CONTACT */}
      {activeTab === 'contact' && (
        <div
          id="panel-contact"
          role="tabpanel"
          aria-labelledby="tab-contact"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Contact Information</h3>
              <p className="text-xs text-muted-foreground">
                Personal email and alternate mobile save immediately. Primary mobile requires approval.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {canDirectCorrect && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMobileDrawerMode('correct')
                    setMobileReqOpen(true)
                  }}
                  className="min-h-10"
                >
                  <FileEdit className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Correct Mobile
                </Button>
              )}
              {canRequestChanges && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMobileDrawerMode('request')
                    setMobileReqOpen(true)
                  }}
                  className="min-h-10"
                >
                  <FileEdit className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Request Mobile Change
                </Button>
              )}
              {canEditSelfFields && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setContactDrawerOpen(true)}
                  className="min-h-10"
                >
                  <Pencil className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Edit Contact
                </Button>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 text-sm border-t border-border pt-4">
            <div>
              <dt className="text-xs text-muted-foreground">Official Email (protected)</dt>
              <dd className="mt-0.5 break-all text-foreground flex items-center gap-1.5">
                {profile.officialEmail}
                <Lock className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden="true" />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Primary Mobile (approval required)</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                {profile.primaryMobile || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Personal Email (self-edit)</dt>
              <dd className="mt-0.5 break-all text-foreground">{profile.personalEmail || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Alternate Mobile (self-edit)</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                {profile.alternatePhone || '—'}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* TAB: ADDRESS */}
      {activeTab === 'address' && (
        <div
          id="panel-address"
          role="tabpanel"
          aria-labelledby="tab-address"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Addresses</h3>
              <p className="text-xs text-muted-foreground">
                Address updates require HR/Admin approval.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {canDirectCorrect && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setAddressDrawerMode('correct')
                    setAddressReqOpen(true)
                  }}
                  className="min-h-10"
                >
                  <FileEdit className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Correct Address
                </Button>
              )}
              {canRequestChanges && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setAddressDrawerMode('request')
                    setAddressReqOpen(true)
                  }}
                  className="min-h-10"
                >
                  <FileEdit className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Request Address Change
                </Button>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 text-sm border-t border-border pt-4">
            <div>
              <dt className="text-xs text-muted-foreground">Permanent Address</dt>
              <dd className="mt-1 text-foreground leading-relaxed">
                {formatAddressBlock(profile.permanentAddress)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                Current Address
                {profile.sameAsPermanent && (
                  <span className="ml-2 text-primary">(same as permanent)</span>
                )}
              </dt>
              <dd className="mt-1 text-foreground leading-relaxed">
                {formatAddressBlock(profile.currentAddress)}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* TAB: EMERGENCY CONTACT */}
      {activeTab === 'emergency' && (
        <div
          id="panel-emergency"
          role="tabpanel"
          aria-labelledby="tab-emergency"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Emergency Contacts</h3>
              <p className="text-xs text-muted-foreground">
                Up to 5 emergency contacts. Changes save immediately.
              </p>
            </div>
            {canEditSelfFields && (
              <Button
                type="button"
                size="sm"
                onClick={() => setEmergencyDrawerOpen(true)}
                className="min-h-10"
              >
                <Pencil className="h-4 w-4 mr-1.5" aria-hidden="true" />
                Edit Emergency Contacts
              </Button>
            )}
          </div>

          <div className="divide-y divide-border border-y border-border">
            {profile.emergencyContacts.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">
                No emergency contacts recorded yet.
              </p>
            ) : (
              profile.emergencyContacts.map((c, idx) => (
                <div
                  key={`${c.name}-${idx}`}
                  className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm"
                >
                  <div>
                    <span className="text-xs text-muted-foreground block">Name</span>
                    <span className="font-medium text-foreground">{c.name}</span>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground block">Relationship</span>
                    <span className="text-foreground">{c.relationship}</span>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground block">Mobile</span>
                    <span className="font-mono tabular-nums text-foreground">{c.mobile}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB: CHANGE REQUESTS */}
      {activeTab === 'requests' && (
        <div
          id="panel-requests"
          role="tabpanel"
          aria-labelledby="tab-requests"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Profile Change Requests</h3>
              <p className="text-xs text-muted-foreground">
                Track pending and decided requests for name, DOB, primary mobile, and address updates.
              </p>
            </div>
          </div>

          {requestsLoading && (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Loading change requests...
            </div>
          )}

          {requestsError && (
            <p role="alert" className="text-sm text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {requestsError}
            </p>
          )}

          {!requestsLoading && !requestsError && requests.length === 0 && (
            <div className="border-y border-border py-6 text-sm text-muted-foreground">
              No profile change requests yet.
            </div>
          )}

          {!requestsLoading && !requestsError && requests.length > 0 && (
            <div className="divide-y divide-border border-y border-border">
              {requests.map((r) => {
                const canDecideThis =
                  canReviewRequests &&
                  r.status === 'PENDING' &&
                  r.requestedById !== currentUserId &&
                  !isSelf
                return (
                  <div
                    key={r.id}
                    className="py-3.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground capitalize">
                          {r.section.toLowerCase()} update
                        </span>
                        <StatusBadge value={r.status} />
                      </div>
                      <p className="text-xs text-muted-foreground flex items-center gap-1.5 tabular-nums">
                        <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                        Submitted {fmtDate(r.submittedAt)}
                        {r.reviewedBy && (
                          <>
                            {' · '}
                            <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                            Reviewed by {r.reviewedBy.name}
                          </>
                        )}
                      </p>
                      {r.decisionReason && (
                        <p className="text-xs text-muted-foreground">
                          Reason: {r.decisionReason}
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant={canDecideThis ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => setReviewingRequest(r)}
                      className="min-h-9 shrink-0"
                    >
                      {canDecideThis ? 'Review' : 'View Diff'}
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB: HISTORY (authorized access only) */}
      {activeTab === 'history' && canViewHistory && (
        <div
          id="panel-history"
          role="tabpanel"
          aria-labelledby="tab-history"
          className="space-y-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-foreground">Audit & Change History</h3>
            <p className="text-xs text-muted-foreground">
              Sanitized audit trail for profile updates, change requests, and activation events.
            </p>
          </div>

          {historyLoading && (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Loading history...
            </div>
          )}

          {historyError && (
            <p role="alert" className="text-sm text-destructive border border-destructive/30 bg-destructive/5 rounded-md px-3 py-2">
              {historyError}
            </p>
          )}

          {!historyLoading && !historyError && corrections.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Super Admin Direct Corrections (restricted)
              </h4>
              <div className="divide-y divide-border border-y border-border">
                {corrections.map((c) => (
                  <div key={c.id} className="py-3 space-y-1 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium text-foreground">
                        {c.section} · {c.changedFields.join(', ')}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {fmtDate(c.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-foreground">Reason: {c.reason}</p>
                    <p className="text-xs text-muted-foreground">By {c.actorName}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!historyLoading && !historyError && history.length === 0 && corrections.length === 0 && (
            <div className="border-y border-border py-6 text-sm text-muted-foreground">
              No profile audit events recorded yet.
            </div>
          )}

          {!historyLoading && !historyError && history.length > 0 && (
            <div className="divide-y divide-border border-y border-border">
              {history.map((item) => (
                <div key={item.id} className="py-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between text-sm">
                  <div className="space-y-0.5">
                    <span className="font-mono text-xs font-medium text-foreground">
                      {item.action}
                    </span>
                    <p className="text-xs text-muted-foreground">
                      By {item.actorName}
                      {item.meta.section ? ` · Section: ${item.meta.section}` : ''}
                      {item.meta.changedFields?.length
                        ? ` · Fields: ${item.meta.changedFields.join(', ')}`
                        : ''}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {fmtDate(item.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Drawers */}
      {preferredNameOpen && (
        <PreferredNameDrawer
          open={true}
          onOpenChange={setPreferredNameOpen}
          profile={profile}
          onSaved={refreshProfile}
        />
      )}
      {contactDrawerOpen && (
        <SelfContactDrawer
          open={true}
          onOpenChange={setContactDrawerOpen}
          profile={profile}
          onSaved={refreshProfile}
        />
      )}
      {emergencyDrawerOpen && (
        <EmergencyContactsDrawer
          open={true}
          onOpenChange={setEmergencyDrawerOpen}
          profile={profile}
          onSaved={refreshProfile}
        />
      )}
      {personalReqOpen && (
        <PersonalRequestDrawer
          open={true}
          onOpenChange={setPersonalReqOpen}
          profile={profile}
          mode={personalDrawerMode}
          onSubmitted={() => {
            void refreshProfile()
            void loadRequests()
            if (personalDrawerMode === 'correct') {
              if (canViewHistory) void loadHistory()
            } else {
              setActiveTab('requests')
            }
          }}
        />
      )}
      {mobileReqOpen && (
        <PrimaryMobileRequestDrawer
          open={true}
          onOpenChange={setMobileReqOpen}
          profile={profile}
          mode={mobileDrawerMode}
          onSubmitted={() => {
            void refreshProfile()
            void loadRequests()
            if (mobileDrawerMode === 'correct') {
              if (canViewHistory) void loadHistory()
            } else {
              setActiveTab('requests')
            }
          }}
        />
      )}
      {addressReqOpen && (
        <AddressRequestDrawer
          open={true}
          onOpenChange={setAddressReqOpen}
          profile={profile}
          mode={addressDrawerMode}
          onSubmitted={() => {
            void refreshProfile()
            void loadRequests()
            if (addressDrawerMode === 'correct') {
              if (canViewHistory) void loadHistory()
            } else {
              setActiveTab('requests')
            }
          }}
        />
      )}
      {reviewingRequest && (
        <ReviewRequestDrawer
          open={true}
          onOpenChange={(next) => {
            if (!next) setReviewingRequest(null)
          }}
          request={reviewingRequest}
          canReview={
            canReviewRequests &&
            reviewingRequest.requestedById !== currentUserId &&
            !isSelf
          }
          canCancel={reviewingRequest.requestedById === currentUserId}
          onResolved={() => {
            void refreshProfile()
            void loadRequests()
            if (canViewHistory) void loadHistory()
          }}
        />
      )}
    </div>
  )
}
