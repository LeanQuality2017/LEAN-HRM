'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { ArrowLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import {
  STUDENT_PROFILE_TABS,
  buildStudentProfileSearch,
  computeStudentCompletionFromProfile,
  formatStudentAddressLines,
  formatStudentCalendarDate,
  formatStudentEmergencyContact,
  formatStudentGender,
  formatStudentRegistrationSource,
  formatStudentStatus,
  resolveStudentProfileTab,
  type StudentProfileBatchSummary,
  type StudentProfileCourseSummary,
  type StudentProfileDetail,
  type StudentProfileTabId,
} from '@/lib/institute/student-profile-view'
import { cn } from '@/lib/utils'
import { StudentAvatar } from './student-avatar'
import { SectionEditButton } from './profile-edit/section-edit-button'
import {
  ProfileFieldRow,
  ProfileSectionHeading,
} from './profile-tabs/profile-tab-primitives'

const AddressDrawer = dynamic(
  () => import('./profile-edit/overview-edit-drawers').then((m) => m.AddressDrawer),
  { ssr: false }
)
const ContactDetailsDrawer = dynamic(
  () => import('./profile-edit/overview-edit-drawers').then((m) => m.ContactDetailsDrawer),
  { ssr: false }
)
const CorrectStudentIdDrawer = dynamic(
  () => import('./profile-edit/overview-edit-drawers').then((m) => m.CorrectStudentIdDrawer),
  { ssr: false }
)
const EmergencyContactDrawer = dynamic(
  () => import('./profile-edit/overview-edit-drawers').then((m) => m.EmergencyContactDrawer),
  { ssr: false }
)
const PersonalInfoDrawer = dynamic(
  () => import('./profile-edit/overview-edit-drawers').then((m) => m.PersonalInfoDrawer),
  { ssr: false }
)
const StudentCareerSkillsTab = dynamic(
  () => import('./profile-tabs/student-career-skills-tab').then((m) => m.StudentCareerSkillsTab),
  { ssr: false }
)
const StudentDocumentsTab = dynamic(
  () => import('./profile-tabs/student-documents-tab').then((m) => m.StudentDocumentsTab),
  { ssr: false }
)
const StudentEducationTab = dynamic(
  () => import('./profile-tabs/student-education-tab').then((m) => m.StudentEducationTab),
  { ssr: false }
)
const StudentTrainingTab = dynamic(
  () => import('./profile-tabs/student-training-tab').then((m) => m.StudentTrainingTab),
  { ssr: false }
)
const StudentFeesTab = dynamic(
  () => import('./profile-tabs/student-fees-tab').then((m) => m.StudentFeesTab),
  { ssr: false }
)
const StudentAssessmentsTab = dynamic(
  () => import('./profile-tabs/student-assessments-tab').then((m) => m.StudentAssessmentsTab),
  { ssr: false }
)
const StudentHistoryTab = dynamic(
  () => import('./profile-tabs/student-history-tab').then((m) => m.StudentHistoryTab),
  { ssr: false }
)

type OverviewDrawerKind =
  | 'personal'
  | 'contact'
  | 'address'
  | 'emergency'
  | 'correct-id'
  | null

export function StudentProfileOverviewClient({
  initialStudent,
  courses,
  batches = [],
  canCorrectStudentId,
  canViewFees = true,
  canManageFees = false,
  canSettleFees = false,
  instituteName = 'Ybroworlld Placement Institute',
  canViewAssessments = true,
  canViewHistory = true,
  backHref,
  initialTab = 'overview',
}: {
  initialStudent: StudentProfileDetail
  courses: ReadonlyArray<StudentProfileCourseSummary>
  batches?: ReadonlyArray<StudentProfileBatchSummary>
  canCorrectStudentId: boolean
  canViewFees?: boolean
  canManageFees?: boolean
  canSettleFees?: boolean
  instituteName?: string
  canViewAssessments?: boolean
  canViewHistory?: boolean
  backHref: string
  initialTab?: StudentProfileTabId
}) {
  const [student, setStudent] = useState<StudentProfileDetail>(initialStudent)
  const [activeTab, setActiveTab] = useState<StudentProfileTabId>(initialTab)
  const [activeOverviewDrawer, setActiveOverviewDrawer] =
    useState<OverviewDrawerKind>(null)
  const [profileRevision, setProfileRevision] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)

  const visibleTabs = useMemo(
    () =>
      STUDENT_PROFILE_TABS.filter((tab) => {
        if (tab.id === 'fees') return canViewFees
        if (tab.id === 'assessments') return canViewAssessments
        if (tab.id === 'history') return canViewHistory
        return true
      }),
    [canViewFees, canViewAssessments, canViewHistory]
  )

  const tablistRef = useRef<HTMLDivElement | null>(null)
  const tabRefs = useRef<Partial<Record<StudentProfileTabId, HTMLButtonElement | null>>>({})

  useEffect(() => {
    setStudent(initialStudent)
  }, [initialStudent])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlTab = new URLSearchParams(window.location.search).get('tab')
      const resolvedUrlTab = resolveStudentProfileTab(urlTab)
      const isAllowed = visibleTabs.some((t) => t.id === resolvedUrlTab)
      setActiveTab(isAllowed ? resolvedUrlTab : initialTab)
      return
    }
    setActiveTab(initialTab)
  }, [initialTab, visibleTabs])

  const updateScrollAffordances = useCallback(() => {
    const el = tablistRef.current
    if (!el) return
    const maxScroll = el.scrollWidth - el.clientWidth
    setCanScrollLeft(el.scrollLeft > 4)
    setCanScrollRight(maxScroll - el.scrollLeft > 4)
  }, [])

  const scrollActiveTabIntoView = useCallback(() => {
    const activeEl = tabRefs.current[activeTab]
    const container = tablistRef.current
    if (!activeEl || !container) return

    const cRect = container.getBoundingClientRect()
    const tRect = activeEl.getBoundingClientRect()
    if (tRect.left < cRect.left + 8 || tRect.right > cRect.right - 8) {
      activeEl.scrollIntoView({ block: 'nearest', inline: 'center' })
    }
    updateScrollAffordances()
  }, [activeTab, updateScrollAffordances])

  useEffect(() => {
    scrollActiveTabIntoView()
  }, [scrollActiveTabIntoView])

  useEffect(() => {
    const el = tablistRef.current
    if (!el) return
    updateScrollAffordances()
    const observer = new ResizeObserver(() => {
      scrollActiveTabIntoView()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [scrollActiveTabIntoView, updateScrollAffordances])

  const handleTabChange = useCallback(
    (nextValue: string) => {
      const candidate = resolveStudentProfileTab(nextValue)
      const isAllowed = visibleTabs.some((t) => t.id === candidate)
      const nextTab = isAllowed ? candidate : 'overview'
      setActiveTab(nextTab)
      if (typeof window !== 'undefined') {
        const nextSearch = buildStudentProfileSearch(window.location.search, nextTab)
        const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`
        window.history.replaceState(null, '', nextUrl)
      }
    },
    [visibleTabs]
  )

  const handleTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
      if (visibleTabs.length === 0) return
      let nextIndex: number | null = null
      if (e.key === 'ArrowRight') {
        nextIndex = (currentIndex + 1) % visibleTabs.length
      } else if (e.key === 'ArrowLeft') {
        nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length
      } else if (e.key === 'Home') {
        nextIndex = 0
      } else if (e.key === 'End') {
        nextIndex = visibleTabs.length - 1
      }

      if (nextIndex === null) return
      e.preventDefault()
      const targetTab = visibleTabs[nextIndex]
      handleTabChange(targetTab.id)
      tabRefs.current[targetTab.id]?.focus()
    },
    [handleTabChange, visibleTabs]
  )

  const reloadProfile = useCallback(async (): Promise<boolean> => {
    setRefreshing(true)
    setRefreshError(null)
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(student.id)}`, {
        cache: 'no-store',
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        data?: StudentProfileDetail
        error?: string
      }
      if (!res.ok || !json.data) {
        setRefreshError(json.error || 'Failed to refresh student profile')
        return false
      }
      setStudent(json.data)
      return true
    } catch (err: unknown) {
      setRefreshError(
        err instanceof Error ? err.message : 'Network error refreshing student profile'
      )
      return false
    } finally {
      setRefreshing(false)
    }
  }, [student.id])

  const handleSavedProfile = useCallback(
    async (message: string, updated?: StudentProfileDetail) => {
      if (updated) {
        setStudent(updated)
        setRefreshError(null)
        setProfileRevision((prev) => prev + 1)
        toast({ title: message })
        return
      }
      const refreshed = await reloadProfile()
      setProfileRevision((prev) => prev + 1)
      if (refreshed) {
        toast({ title: message })
      } else {
        toast({
          title: `${message} — refresh failed`,
          description:
            'Your changes were saved, but the latest profile view could not reload. Use Retry to refresh.',
          variant: 'destructive',
        })
      }
    },
    [reloadProfile]
  )

  const handleRefreshAndNotify = useCallback(
    async (message: string) => {
      const refreshed = await reloadProfile()
      setProfileRevision((prev) => prev + 1)
      if (refreshed) {
        toast({ title: message })
      } else {
        toast({
          title: `${message} — refresh failed`,
          description:
            'Your changes were saved, but the latest profile view could not reload. Use Retry to refresh.',
          variant: 'destructive',
        })
      }
    },
    [reloadProfile]
  )

  const completion = useMemo(
    () => computeStudentCompletionFromProfile(student),
    [student]
  )

  const addressLines = useMemo(() => formatStudentAddressLines(student), [student])
  const emergencyContact = useMemo(
    () => formatStudentEmergencyContact(student),
    [student]
  )

  const isArchived = Boolean(student.archivedAt)
  const statusLabel = formatStudentStatus(student.status)

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Top Navigation: Mobile-only breadcrumb (desktop uses AppShell global breadcrumb) + Back to Students */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Breadcrumbs" className="min-w-0 lg:hidden">
          <ol className="flex flex-wrap items-center gap-1.5 text-[13px] text-[#64615D] dark:text-muted-foreground">
            <li className="inline-flex items-center">
              <Link
                href={backHref}
                prefetch={false}
                className="inline-flex items-center min-h-9 rounded-[4px] px-1 -ml-1 hover:text-[#09090B] dark:hover:text-foreground hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40"
              >
                Students
              </Link>
            </li>
            <li className="inline-flex items-center gap-1.5 min-w-0">
              <ChevronRight
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
                aria-hidden="true"
              />
              <span
                aria-current="page"
                className="truncate font-medium text-[#09090B] dark:text-foreground"
              >
                {student.name}
              </span>
            </li>
          </ol>
        </nav>

        <Link
          href={backHref}
          prefetch={false}
          className="inline-flex items-center gap-1.5 min-h-11 rounded-[6px] border border-[#E4E4E7] dark:border-border bg-card px-3.5 text-[13px] font-medium text-[#09090B] dark:text-foreground hover:bg-muted/50 transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40"
        >
          <ArrowLeft className="h-4 w-4 text-[#64615D] dark:text-muted-foreground" aria-hidden="true" />
          Back to Students
        </Link>
      </div>

      {refreshError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#B91C1C]/40 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px]"
        >
          <span className="text-[#B91C1C] dark:text-destructive">{refreshError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void reloadProfile()}
            className="h-9 rounded-[6px]"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      )}

      {/* Main White Surface (Ivory canvas background from AppShell) */}
      <div className="rounded-[8px] border border-[#E4E4E7] dark:border-border bg-card">
        {isArchived && student.archivedAt && (
          <div className="border-b border-[#E4E4E7] dark:border-border bg-muted/40 px-5 py-3 sm:px-8 text-[13px] text-[#64615D] dark:text-muted-foreground">
            Archived on{' '}
            <span className="tabular-nums text-[#09090B] dark:text-foreground">
              {formatStudentCalendarDate(student.archivedAt)}
            </span>
            {student.archivedBy?.name ? ` by ${student.archivedBy.name}` : ''}. Editing is locked until restored.
          </div>
        )}

        {/* Profile Header */}
        <header className="px-5 py-6 sm:px-8 sm:py-7">
          <div className="flex items-start gap-4 sm:gap-5 min-w-0">
            <StudentAvatar
              gender={student.gender}
              name={student.name}
              size={72}
              decorative={false}
            />

            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <h1 className="text-[24px] sm:text-[26px] font-semibold tracking-tight text-[#09090B] dark:text-foreground leading-tight break-words">
                  {student.name}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-[#64615D] dark:text-muted-foreground">
                  <span>
                    ID{' '}
                    <span className="font-mono tabular-nums font-medium text-[#09090B] dark:text-foreground">
                      {student.code}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[#5F3A16] dark:text-amber-400">
                    {statusLabel}
                  </span>
                </div>
              </div>

              {/* Thin, restrained completion indicator */}
              <div className="max-w-xs space-y-1.5 pt-1">
                <div className="flex items-center justify-between gap-4 text-[12px]">
                  <span
                    id="student-profile-completion-label"
                    className="text-[#64615D] dark:text-muted-foreground"
                  >
                    Profile completion
                  </span>
                  <span className="tabular-nums font-medium text-[#09090B] dark:text-foreground">
                    {completion.percentage}%
                  </span>
                </div>
                <progress
                  max={100}
                  value={completion.percentage}
                  aria-labelledby="student-profile-completion-label"
                  className="student-completion-progress block h-1.5 w-full"
                />
              </div>
            </div>
          </div>
        </header>

        {/* Horizontal Profile Navigation Tabs */}
        <div className="relative border-t border-b border-[#E4E4E7] dark:border-border px-5 sm:px-8">
          <div
            ref={tablistRef}
            role="tablist"
            aria-label="Student profile sections"
            onScroll={updateScrollAffordances}
            className="flex w-full justify-start gap-3 sm:gap-5 overflow-x-auto scroll-px-4 snap-x snap-proximity [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
          >
            {visibleTabs.map((tab, index) => {
              const isSelected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  id={`student-tab-${tab.id}`}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el
                  }}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => handleTabChange(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={cn(
                    'relative snap-start flex-none shrink-0 whitespace-nowrap bg-transparent border-0 px-1.5 py-3 min-h-11 text-[13px] sm:text-[14px] font-medium transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#B45309] dark:focus-visible:outline-amber-400',
                    "after:content-[''] after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-[#B45309] dark:after:border-amber-400 after:transition-opacity after:duration-150 after:ease-out motion-reduce:after:transition-none",
                    isSelected
                      ? 'text-[#92400E] dark:text-amber-400 after:opacity-100'
                      : 'text-[#64615D] dark:text-muted-foreground hover:text-[#09090B] dark:hover:text-foreground after:opacity-0'
                  )}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          {canScrollLeft && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-5 sm:left-8 w-6 bg-gradient-to-r from-card to-transparent"
            />
          )}
          {canScrollRight && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-5 sm:right-8 w-6 bg-gradient-to-l from-card to-transparent"
            />
          )}
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          aria-labelledby={`student-tab-${activeTab}`}
          className="px-5 py-6 sm:px-8 sm:py-7"
        >
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-x-12 md:gap-y-10">
              {/* Section A: Personal Information */}
              <section aria-labelledby="overview-personal-heading" className="space-y-3">
                <ProfileSectionHeading
                  id="overview-personal-heading"
                  title="Personal Information"
                  action={
                    !isArchived && (
                      <SectionEditButton
                        ariaLabel="Edit Personal Information"
                        onClick={() => setActiveOverviewDrawer('personal')}
                      />
                    )
                  }
                />
                <dl className="space-y-1">
                  <ProfileFieldRow
                    label="Student ID"
                    value={
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-mono tabular-nums">{student.code}</span>
                        {canCorrectStudentId && !isArchived && (
                          <SectionEditButton
                            label="Correct Student ID"
                            ariaLabel="Correct Student ID"
                            onClick={() => setActiveOverviewDrawer('correct-id')}
                            className="px-1.5 text-[12px] text-[#92400E] dark:text-amber-400"
                          />
                        )}
                      </div>
                    }
                  />
                  <ProfileFieldRow label="Full Name" value={student.name} />
                  <ProfileFieldRow
                    label="Gender"
                    value={formatStudentGender(student.gender)}
                  />
                  <ProfileFieldRow
                    label="Date of Birth"
                    value={formatStudentCalendarDate(student.dateOfBirth)}
                    tabular={Boolean(student.dateOfBirth)}
                  />
                  <ProfileFieldRow
                    label="Registration Date"
                    value={formatStudentCalendarDate(student.registrationDate)}
                    tabular={Boolean(student.registrationDate)}
                  />
                  <ProfileFieldRow
                    label="Registration Source"
                    value={formatStudentRegistrationSource(
                      student.registrationSource,
                      student.registrationSourceOther
                    )}
                  />
                </dl>
              </section>

              {/* Section B: Contact Details */}
              <section aria-labelledby="overview-contact-heading" className="space-y-3">
                <ProfileSectionHeading
                  id="overview-contact-heading"
                  title="Contact Details"
                  action={
                    !isArchived && (
                      <SectionEditButton
                        ariaLabel="Edit Contact Details"
                        onClick={() => setActiveOverviewDrawer('contact')}
                      />
                    )
                  }
                />
                <dl className="space-y-1">
                  <ProfileFieldRow
                    label="Primary Mobile"
                    value={student.phone?.trim() || '—'}
                    tabular
                  />
                  <ProfileFieldRow
                    label="Alternate Mobile"
                    value={student.alternatePhone?.trim() || '—'}
                    tabular
                  />
                  <ProfileFieldRow
                    label="Email"
                    value={student.email?.trim() || '—'}
                    breakAll
                  />
                </dl>
              </section>

              {/* Section C: Address */}
              <section aria-labelledby="overview-address-heading" className="space-y-3">
                <ProfileSectionHeading
                  id="overview-address-heading"
                  title="Address"
                  action={
                    !isArchived && (
                      <SectionEditButton
                        ariaLabel="Edit Address"
                        onClick={() => setActiveOverviewDrawer('address')}
                      />
                    )
                  }
                />
                <dl className="space-y-1">
                  <ProfileFieldRow
                    label="Street & Area"
                    value={
                      [student.addressLine1, student.addressLine2]
                        .map((v) => v?.trim())
                        .filter(Boolean)
                        .join(', ') || '—'
                    }
                  />
                  <ProfileFieldRow
                    label="City & State"
                    value={
                      addressLines && addressLines.length > 0
                        ? [student.city, student.district, student.state]
                            .map((v) => v?.trim())
                            .filter(Boolean)
                            .join(', ') || '—'
                        : '—'
                    }
                  />
                  <ProfileFieldRow
                    label="Postal Code"
                    value={student.postalCode?.trim() || '—'}
                    tabular={Boolean(student.postalCode?.trim())}
                  />
                  <ProfileFieldRow
                    label="Country"
                    value={student.country?.trim() || '—'}
                  />
                </dl>
              </section>

              {/* Section D: Emergency Contact */}
              <section aria-labelledby="overview-emergency-heading" className="space-y-3">
                <ProfileSectionHeading
                  id="overview-emergency-heading"
                  title="Emergency Contact"
                  action={
                    !isArchived && (
                      <SectionEditButton
                        ariaLabel="Edit Emergency Contact"
                        onClick={() => setActiveOverviewDrawer('emergency')}
                      />
                    )
                  }
                />
                <dl className="space-y-1">
                  <ProfileFieldRow
                    label="Contact Person"
                    value={emergencyContact.primary || '—'}
                  />
                  <ProfileFieldRow
                    label="Mobile Number"
                    value={emergencyContact.phone || '—'}
                    tabular={Boolean(emergencyContact.phone)}
                  />
                </dl>
              </section>
            </div>
          )}

          {activeTab === 'education' && (
            <StudentEducationTab
              student={student}
              isArchived={isArchived}
              onRefresh={handleRefreshAndNotify}
              onReloadLatest={reloadProfile}
            />
          )}

          {activeTab === 'training' && (
            <StudentTrainingTab
              student={student}
              courses={courses}
              batches={batches}
              isArchived={isArchived}
              onSaved={handleSavedProfile}
              onReloadLatest={reloadProfile}
            />
          )}

          {activeTab === 'career-skills' && (
            <StudentCareerSkillsTab
              student={student}
              isArchived={isArchived}
              onSaved={handleSavedProfile}
              onRefresh={handleRefreshAndNotify}
              onReloadLatest={reloadProfile}
            />
          )}

          {activeTab === 'documents' && (
            <StudentDocumentsTab
              student={student}
              isArchived={isArchived}
              onDocumentsUpdated={handleRefreshAndNotify}
            />
          )}

          {activeTab === 'fees' && canViewFees && (
            <StudentFeesTab
              key={`fees:${student.id}`}
              studentId={student.id}
              revision={profileRevision}
              studentName={student.name}
              studentCode={student.code}
              studentPhone={student.phone ?? null}
              instituteName={instituteName}
              courses={courses}
              canManageFees={canManageFees}
              canSettleFees={canSettleFees}
            />
          )}

          {activeTab === 'assessments' && canViewAssessments && (
            <StudentAssessmentsTab
              key={`assessments:${student.id}`}
              studentId={student.id}
              revision={profileRevision}
            />
          )}

          {activeTab === 'history' && canViewHistory && (
            <StudentHistoryTab
              key={`history:${student.id}`}
              studentId={student.id}
              revision={profileRevision}
            />
          )}
        </div>
      </div>

      {/* Overview Section Drawers */}
      {!isArchived && activeOverviewDrawer === 'personal' && (
        <PersonalInfoDrawer
          open={true}
          onOpenChange={(next) => !next && setActiveOverviewDrawer(null)}
          student={student}
          onSaved={handleSavedProfile}
          onReloadLatest={reloadProfile}
        />
      )}
      {!isArchived && activeOverviewDrawer === 'contact' && (
        <ContactDetailsDrawer
          open={true}
          onOpenChange={(next) => !next && setActiveOverviewDrawer(null)}
          student={student}
          onSaved={handleSavedProfile}
          onReloadLatest={reloadProfile}
        />
      )}
      {!isArchived && activeOverviewDrawer === 'address' && (
        <AddressDrawer
          open={true}
          onOpenChange={(next) => !next && setActiveOverviewDrawer(null)}
          student={student}
          onSaved={handleSavedProfile}
          onReloadLatest={reloadProfile}
        />
      )}
      {!isArchived && activeOverviewDrawer === 'emergency' && (
        <EmergencyContactDrawer
          open={true}
          onOpenChange={(next) => !next && setActiveOverviewDrawer(null)}
          student={student}
          onSaved={handleSavedProfile}
          onReloadLatest={reloadProfile}
        />
      )}
      {!isArchived && canCorrectStudentId && activeOverviewDrawer === 'correct-id' && (
        <CorrectStudentIdDrawer
          open={true}
          onOpenChange={(next) => !next && setActiveOverviewDrawer(null)}
          student={student}
          onSaved={(msg) => void handleRefreshAndNotify(msg)}
          onReloadLatest={reloadProfile}
        />
      )}
    </div>
  )
}
