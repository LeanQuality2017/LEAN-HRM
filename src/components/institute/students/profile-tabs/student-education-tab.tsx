'use client'

import { useState } from 'react'
import { GraduationCap, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { mutateStudentEndpoint } from '@/lib/institute/student-profile-client-api'
import {
  formatAcademicStatus,
  formatEducationLevel,
  formatEducationPeriod,
  formatEducationScore,
  formatGradingSystem,
  type StudentProfileDetail,
  type StudentProfileEducationItem,
} from '@/lib/institute/student-profile-view'
import { REG_OUTLINE_BUTTON_CLASS } from '../form-primitives'
import { ConfirmRemoveDialog } from '../profile-edit/confirm-remove-dialog'
import { EducationEditDrawer } from '../profile-edit/education-edit-drawer'
import { SectionEditButton } from '../profile-edit/section-edit-button'
import {
  ProfileEmptyState,
  ProfileFieldRow,
  ProfileSectionHeading,
} from './profile-tab-primitives'

export function StudentEducationTab({
  student,
  isArchived,
  onRefresh,
  onReloadLatest,
}: {
  student: StudentProfileDetail
  isArchived: boolean
  onRefresh: (message: string) => Promise<void> | void
  onReloadLatest: () => Promise<boolean | void>
}) {
  const educations = student.educations ?? []
  const legacyQualification = student.qualification?.trim() || ''

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<StudentProfileEducationItem | null>(null)
  const [removingItem, setRemovingItem] = useState<StudentProfileEducationItem | null>(null)
  const [isRemoving, setIsRemoving] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)

  function openAddDrawer() {
    setEditingItem(null)
    setDrawerOpen(true)
  }

  function openEditDrawer(edu: StudentProfileEducationItem) {
    setEditingItem(edu)
    setDrawerOpen(true)
  }

  async function handleConfirmRemove() {
    if (!removingItem?.id) return
    setIsRemoving(true)
    setRemoveError(null)
    const result = await mutateStudentEndpoint(
      `/api/students/${encodeURIComponent(student.id)}/educations/${encodeURIComponent(removingItem.id)}`,
      'DELETE'
    )
    setIsRemoving(false)
    if (!result.ok) {
      setRemoveError(result.error || 'Could not remove qualification.')
      setRemovingItem(null)
      return
    }
    setRemovingItem(null)
    await onRefresh('Qualification removed')
  }

  return (
    <section aria-labelledby="education-heading" className="space-y-4">
      <ProfileSectionHeading
        id="education-heading"
        title="Educational Qualifications"
        count={educations.length}
        action={
          !isArchived && (
            <SectionEditButton
              icon="plus"
              label="Add Qualification"
              ariaLabel="Add qualification"
              onClick={openAddDrawer}
            />
          )
        }
      />

      {removeError && (
        <div
          role="alert"
          className="rounded-[6px] border border-[#B91C1C]/35 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px] text-[#B91C1C] dark:text-destructive"
        >
          {removeError}
        </div>
      )}

      {educations.length === 0 ? (
        <>
          {legacyQualification ? (
            <dl className="space-y-1">
              <ProfileFieldRow label="Qualification Summary" value={legacyQualification} />
            </dl>
          ) : null}
          <ProfileEmptyState
            icon={GraduationCap}
            title="No educational qualifications recorded"
            description="Detailed academic history across school, diploma, or degree levels has not been added for this student yet."
            action={
              !isArchived && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={openAddDrawer}
                  className={REG_OUTLINE_BUTTON_CLASS}
                >
                  <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Add Qualification
                </Button>
              )
            }
          />
        </>
      ) : (
        <ol className="divide-y divide-border/60">
          {educations.map((edu, index) => {
            const levelLabel = formatEducationLevel(edu.level)
            const headingTitle = edu.degreeName?.trim() || levelLabel
            const period = formatEducationPeriod(edu.startYear, edu.passingYear)
            const score = formatEducationScore(edu)
            const status = formatAcademicStatus(edu.academicStatus)
            const showLevelSubtitle = Boolean(edu.degreeName?.trim())

            return (
              <li
                key={edu.id ?? `${edu.level}-${index}`}
                className="py-5 first:pt-2 last:pb-0 space-y-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-semibold text-[#09090B] dark:text-foreground break-words">
                      {headingTitle}
                    </h3>
                    <p className="mt-0.5 text-[13px] text-[#64615D] dark:text-muted-foreground break-words">
                      {[
                        showLevelSubtitle ? levelLabel : null,
                        edu.institution?.trim() || null,
                        edu.boardOrUniversity?.trim() || null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Institution not specified'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 shrink-0 text-[13px]">
                    {status !== '—' && (
                      <span className="font-medium text-[#92400E] dark:text-amber-400">
                        {status}
                      </span>
                    )}
                    {period !== '—' && (
                      <span className="tabular-nums text-[#64615D] dark:text-muted-foreground">
                        {period}
                      </span>
                    )}
                    {!isArchived && edu.id && (
                      <div className="flex items-center gap-1">
                        <SectionEditButton
                          ariaLabel={`Edit qualification ${headingTitle}`}
                          onClick={() => openEditDrawer(edu)}
                        />
                        <button
                          type="button"
                          onClick={() => setRemovingItem(edu)}
                          aria-label={`Remove qualification ${headingTitle}`}
                          className="inline-flex items-center gap-1 min-h-11 sm:min-h-9 rounded-[6px] px-2 text-[13px] font-medium text-[#64615D] dark:text-muted-foreground hover:text-[#B91C1C] dark:hover:text-destructive hover:bg-muted/60 transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1">
                  <ProfileFieldRow
                    label="Specialization"
                    value={edu.specialization?.trim() || '—'}
                  />
                  <ProfileFieldRow
                    label={
                      edu.gradingSystem
                        ? `Score (${formatGradingSystem(edu.gradingSystem)})`
                        : 'Score / Grade'
                    }
                    value={score}
                    tabular={score !== '—'}
                  />
                  {edu.activeBacklogs !== null && edu.activeBacklogs !== undefined && (
                    <ProfileFieldRow
                      label="Active Backlogs"
                      value={String(edu.activeBacklogs)}
                      tabular
                    />
                  )}
                  {edu.remarks?.trim() && (
                    <ProfileFieldRow label="Remarks" value={edu.remarks.trim()} />
                  )}
                </dl>
              </li>
            )
          })}
        </ol>
      )}

      {!isArchived && (
        <>
          <EducationEditDrawer
            open={drawerOpen}
            onOpenChange={setDrawerOpen}
            studentId={student.id}
            education={editingItem}
            defaultSortOrder={educations.length}
            onSaved={(msg) => void onRefresh(msg)}
            onReloadLatest={onReloadLatest}
          />

          <ConfirmRemoveDialog
            open={Boolean(removingItem)}
            onOpenChange={(next) => !next && setRemovingItem(null)}
            title="Remove qualification?"
            description={`This will permanently remove "${removingItem?.degreeName?.trim() || formatEducationLevel(removingItem?.level)}" from this student profile without affecting other qualifications.`}
            isBusy={isRemoving}
            onConfirm={handleConfirmRemove}
          />
        </>
      )}
    </section>
  )
}
