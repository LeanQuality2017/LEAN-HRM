'use client'

import { useState } from 'react'
import { Award, Briefcase, ExternalLink, Plus, Trash2, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { mutateStudentEndpoint } from '@/lib/institute/student-profile-client-api'
import {
  formatAvailabilityStatus,
  formatCtcSummary,
  formatExperienceType,
  formatSkillProficiency,
  formatStudentCalendarDate,
  resolveSafeExternalHttpUrl,
  type StudentProfileCertificationItem,
  type StudentProfileDetail,
  type StudentProfileSkillItem,
} from '@/lib/institute/student-profile-view'
import { REG_OUTLINE_BUTTON_CLASS } from '../form-primitives'
import {
  CareerPreferenceDrawer,
  CertificationEditDrawer,
  LinksLanguagesDrawer,
  SkillEditDrawer,
} from '../profile-edit/career-skills-edit-drawers'
import { ConfirmRemoveDialog } from '../profile-edit/confirm-remove-dialog'
import { SectionEditButton } from '../profile-edit/section-edit-button'
import {
  ProfileEmptyState,
  ProfileFieldRow,
  ProfileSectionHeading,
} from './profile-tab-primitives'

export function StudentCareerSkillsTab({
  student,
  isArchived,
  onSaved,
  onRefresh,
  onReloadLatest,
}: {
  student: StudentProfileDetail
  isArchived: boolean
  onSaved: (message: string, updated?: StudentProfileDetail) => void
  onRefresh: (message: string) => Promise<void> | void
  onReloadLatest: () => Promise<boolean | void>
}) {
  const cp = student.careerPreference ?? null
  const skills = student.skills ?? []
  const certifications = student.certifications ?? []
  const languages = (student.languagesKnown ?? []).filter((l) => l.trim().length > 0)

  const linkedinUrl = resolveSafeExternalHttpUrl(student.linkedinUrl)
  const githubUrl = resolveSafeExternalHttpUrl(student.githubUrl)
  const portfolioUrl = resolveSafeExternalHttpUrl(student.portfolioUrl)
  const profileLinks = [
    linkedinUrl ? { label: 'LinkedIn', href: linkedinUrl } : null,
    githubUrl ? { label: 'GitHub', href: githubUrl } : null,
    portfolioUrl ? { label: 'Portfolio', href: portfolioUrl } : null,
  ].filter((item): item is { label: string; href: string } => Boolean(item))

  const isExperienced = cp?.experienceType === 'EXPERIENCED'

  const [careerDrawerOpen, setCareerDrawerOpen] = useState(false)
  const [linksDrawerOpen, setLinksDrawerOpen] = useState(false)

  const [skillDrawerOpen, setSkillDrawerOpen] = useState(false)
  const [editingSkill, setEditingSkill] = useState<StudentProfileSkillItem | null>(null)
  const [removingSkill, setRemovingSkill] = useState<StudentProfileSkillItem | null>(null)
  const [isRemovingSkill, setIsRemovingSkill] = useState(false)

  const [certDrawerOpen, setCertDrawerOpen] = useState(false)
  const [editingCert, setEditingCert] = useState<StudentProfileCertificationItem | null>(null)
  const [removingCert, setRemovingCert] = useState<StudentProfileCertificationItem | null>(null)
  const [isRemovingCert, setIsRemovingCert] = useState(false)

  const [actionError, setActionError] = useState<string | null>(null)

  async function handleConfirmRemoveSkill() {
    if (!removingSkill?.id) return
    setIsRemovingSkill(true)
    setActionError(null)
    const result = await mutateStudentEndpoint(
      `/api/students/${encodeURIComponent(student.id)}/skills/${encodeURIComponent(removingSkill.id)}`,
      'DELETE'
    )
    setIsRemovingSkill(false)
    setRemovingSkill(null)
    if (!result.ok) {
      setActionError(result.error || 'Could not remove skill.')
      return
    }
    await onRefresh('Skill removed')
  }

  async function handleConfirmRemoveCert() {
    if (!removingCert?.id) return
    setIsRemovingCert(true)
    setActionError(null)
    const result = await mutateStudentEndpoint(
      `/api/students/${encodeURIComponent(student.id)}/certifications/${encodeURIComponent(removingCert.id)}`,
      'DELETE'
    )
    setIsRemovingCert(false)
    setRemovingCert(null)
    if (!result.ok) {
      setActionError(result.error || 'Could not remove certification.')
      return
    }
    await onRefresh('Certification removed')
  }

  return (
    <div className="space-y-8">
      {actionError && (
        <div
          role="alert"
          className="rounded-[6px] border border-[#B91C1C]/35 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px] text-[#B91C1C] dark:text-destructive"
        >
          {actionError}
        </div>
      )}

      {/* Career Preferences */}
      <section aria-labelledby="career-preferences-heading" className="space-y-3">
        <ProfileSectionHeading
          id="career-preferences-heading"
          title="Career Preferences"
          action={
            !isArchived && (
              <SectionEditButton
                ariaLabel="Edit career preferences"
                onClick={() => setCareerDrawerOpen(true)}
              />
            )
          }
        />

        {!cp ? (
          <ProfileEmptyState
            icon={Briefcase}
            title="No career preferences recorded"
            description="Preferred roles, locations, availability, and compensation expectations have not been added yet."
            action={
              !isArchived && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCareerDrawerOpen(true)}
                  className={REG_OUTLINE_BUTTON_CLASS}
                >
                  Add Career Preferences
                </Button>
              )
            }
          />
        ) : (
          <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1">
            <ProfileFieldRow
              label="Experience Level"
              value={formatExperienceType(cp.experienceType)}
            />
            <ProfileFieldRow
              label="Availability"
              value={formatAvailabilityStatus(cp.availabilityStatus)}
            />
            {isExperienced && (
              <>
                <ProfileFieldRow
                  label="Total Experience"
                  value={
                    cp.totalExperienceYears !== null &&
                    cp.totalExperienceYears !== undefined &&
                    String(cp.totalExperienceYears).trim() !== ''
                      ? `${cp.totalExperienceYears} years`
                      : '—'
                  }
                  tabular={
                    cp.totalExperienceYears !== null &&
                    cp.totalExperienceYears !== undefined
                  }
                />
                <ProfileFieldRow
                  label="Previous Role"
                  value={
                    [cp.previousDesignation?.trim(), cp.previousCompany?.trim()]
                      .filter(Boolean)
                      .join(' at ') || '—'
                  }
                />
                <ProfileFieldRow
                  label="Current CTC"
                  value={formatCtcSummary(cp.currentCtcAmount, cp.currentCtcFrequency)}
                  tabular={Boolean(cp.currentCtcAmount)}
                />
              </>
            )}
            <ProfileFieldRow
              label="Expected CTC"
              value={formatCtcSummary(cp.expectedCtcAmount, cp.expectedCtcFrequency)}
              tabular={Boolean(cp.expectedCtcAmount)}
            />
            <ProfileFieldRow
              label="Preferred Job Roles"
              value={
                cp.preferredJobRoles && cp.preferredJobRoles.length > 0
                  ? cp.preferredJobRoles.join(', ')
                  : '—'
              }
            />
            <ProfileFieldRow
              label="Preferred Locations"
              value={
                cp.preferredLocations && cp.preferredLocations.length > 0
                  ? cp.preferredLocations.join(', ')
                  : '—'
              }
            />
            <ProfileFieldRow
              label="Willing to Relocate"
              value={
                cp.willingToRelocate === true
                  ? 'Yes'
                  : cp.willingToRelocate === false
                    ? 'No'
                    : '—'
              }
            />
            {cp.noticePeriodDays !== null && cp.noticePeriodDays !== undefined && (
              <ProfileFieldRow
                label="Notice Period"
                value={`${cp.noticePeriodDays} days`}
                tabular
              />
            )}
            {cp.remarks?.trim() && (
              <ProfileFieldRow label="Career Notes" value={cp.remarks.trim()} />
            )}
          </dl>
        )}
      </section>

      {/* Technical Skills */}
      <section aria-labelledby="technical-skills-heading" className="space-y-3">
        <ProfileSectionHeading
          id="technical-skills-heading"
          title="Technical Skills"
          count={skills.length}
          action={
            !isArchived && (
              <SectionEditButton
                icon="plus"
                label="Add Skill"
                ariaLabel="Add skill"
                onClick={() => {
                  setEditingSkill(null)
                  setSkillDrawerOpen(true)
                }}
              />
            )
          }
        />

        {skills.length === 0 ? (
          <ProfileEmptyState
            icon={Wrench}
            title="No technical skills added"
            description="Technical skills and proficiency levels have not been recorded for this student yet."
            action={
              !isArchived && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setEditingSkill(null)
                    setSkillDrawerOpen(true)
                  }}
                  className={REG_OUTLINE_BUTTON_CLASS}
                >
                  <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Add Skill
                </Button>
              )
            }
          />
        ) : (
          <ul className="divide-y divide-border/50">
            {skills.map((skill, idx) => {
              const proficiency = formatSkillProficiency(skill.proficiencyLevel)
              const meta = [
                skill.category?.trim() || null,
                skill.duration?.trim() || null,
              ]
                .filter(Boolean)
                .join(' · ')

              return (
                <li
                  key={skill.id ?? `${skill.name}-${idx}`}
                  className="py-3 first:pt-1 last:pb-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0">
                    <span className="text-[14px] font-medium text-[#09090B] dark:text-foreground break-words">
                      {skill.name}
                    </span>
                    {meta && (
                      <span className="ml-2 text-[13px] text-[#64615D] dark:text-muted-foreground">
                        {meta}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {proficiency !== '—' && (
                      <span className="text-[13px] text-[#64615D] dark:text-muted-foreground">
                        {proficiency}
                      </span>
                    )}
                    {!isArchived && skill.id && (
                      <div className="flex items-center gap-1">
                        <SectionEditButton
                          ariaLabel={`Edit skill ${skill.name}`}
                          onClick={() => {
                            setEditingSkill(skill)
                            setSkillDrawerOpen(true)
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => setRemovingSkill(skill)}
                          aria-label={`Remove skill ${skill.name}`}
                          className="inline-flex items-center gap-1 min-h-11 sm:min-h-9 rounded-[6px] px-2 text-[13px] font-medium text-[#64615D] dark:text-muted-foreground hover:text-[#B91C1C] dark:hover:text-destructive hover:bg-muted/60 transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* Certifications */}
      <section aria-labelledby="certifications-heading" className="space-y-3">
        <ProfileSectionHeading
          id="certifications-heading"
          title="Certifications"
          count={certifications.length}
          action={
            !isArchived && (
              <SectionEditButton
                icon="plus"
                label="Add Certification"
                ariaLabel="Add certification"
                onClick={() => {
                  setEditingCert(null)
                  setCertDrawerOpen(true)
                }}
              />
            )
          }
        />

        {certifications.length === 0 ? (
          <ProfileEmptyState
            icon={Award}
            title="No certifications recorded"
            description="Completed external courses or credential records have not been added yet."
            action={
              !isArchived && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setEditingCert(null)
                    setCertDrawerOpen(true)
                  }}
                  className={REG_OUTLINE_BUTTON_CLASS}
                >
                  <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Add Certification
                </Button>
              )
            }
          />
        ) : (
          <ul className="divide-y divide-border/60">
            {certifications.map((cert, idx) => (
              <li
                key={cert.id ?? `${cert.name}-${idx}`}
                className="py-4 first:pt-1 last:pb-0 space-y-2"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-[14px] font-semibold text-[#09090B] dark:text-foreground break-words">
                      {cert.name}
                    </h3>
                    {cert.provider?.trim() && (
                      <p className="text-[13px] text-[#64615D] dark:text-muted-foreground">
                        {cert.provider.trim()}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {cert.completionDate && (
                      <span className="tabular-nums text-[13px] text-[#64615D] dark:text-muted-foreground">
                        {formatStudentCalendarDate(cert.completionDate)}
                      </span>
                    )}
                    {!isArchived && cert.id && (
                      <div className="flex items-center gap-1">
                        <SectionEditButton
                          ariaLabel={`Edit certification ${cert.name}`}
                          onClick={() => {
                            setEditingCert(cert)
                            setCertDrawerOpen(true)
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => setRemovingCert(cert)}
                          aria-label={`Remove certification ${cert.name}`}
                          className="inline-flex items-center gap-1 min-h-11 sm:min-h-9 rounded-[6px] px-2 text-[13px] font-medium text-[#64615D] dark:text-muted-foreground hover:text-[#B91C1C] dark:hover:text-destructive hover:bg-muted/60 transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {(cert.credentialId?.trim() || cert.remarks?.trim()) && (
                  <dl className="space-y-1">
                    {cert.credentialId?.trim() && (
                      <ProfileFieldRow
                        label="Credential ID"
                        value={cert.credentialId.trim()}
                        mono
                      />
                    )}
                    {cert.remarks?.trim() && (
                      <ProfileFieldRow label="Notes" value={cert.remarks.trim()} />
                    )}
                  </dl>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Professional Links and Languages */}
      <section aria-labelledby="languages-links-heading" className="space-y-3">
        <ProfileSectionHeading
          id="languages-links-heading"
          title="Languages & Profile Links"
          action={
            !isArchived && (
              <SectionEditButton
                ariaLabel="Edit languages and profile links"
                onClick={() => setLinksDrawerOpen(true)}
              />
            )
          }
        />
        <dl className="space-y-1">
          <ProfileFieldRow
            label="Languages Known"
            value={languages.length > 0 ? languages.join(', ') : '—'}
          />
          <ProfileFieldRow
            label="External Profiles"
            value={
              profileLinks.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  {profileLinks.map((link) => (
                    <a
                      key={link.label}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#92400E] dark:text-amber-400 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#B45309]"
                    >
                      <span>{link.label}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </a>
                  ))}
                </div>
              ) : (
                '—'
              )
            }
          />
        </dl>
      </section>

      {!isArchived && (
        <>
          <CareerPreferenceDrawer
            open={careerDrawerOpen}
            onOpenChange={setCareerDrawerOpen}
            student={student}
            onSaved={onSaved}
            onReloadLatest={onReloadLatest}
          />

          <SkillEditDrawer
            open={skillDrawerOpen}
            onOpenChange={setSkillDrawerOpen}
            studentId={student.id}
            skill={editingSkill}
            existingSkills={skills}
            onSaved={(msg) => void onRefresh(msg)}
            onReloadLatest={onReloadLatest}
          />

          <CertificationEditDrawer
            open={certDrawerOpen}
            onOpenChange={setCertDrawerOpen}
            studentId={student.id}
            certification={editingCert}
            onSaved={(msg) => void onRefresh(msg)}
            onReloadLatest={onReloadLatest}
          />

          <LinksLanguagesDrawer
            open={linksDrawerOpen}
            onOpenChange={setLinksDrawerOpen}
            student={student}
            onSaved={onSaved}
            onReloadLatest={onReloadLatest}
          />

          <ConfirmRemoveDialog
            open={Boolean(removingSkill)}
            onOpenChange={(next) => !next && setRemovingSkill(null)}
            title="Remove skill?"
            description={`This will remove "${removingSkill?.name ?? ''}" from this student profile.`}
            isBusy={isRemovingSkill}
            onConfirm={handleConfirmRemoveSkill}
          />

          <ConfirmRemoveDialog
            open={Boolean(removingCert)}
            onOpenChange={(next) => !next && setRemovingCert(null)}
            title="Remove certification?"
            description={`This will remove "${removingCert?.name ?? ''}" from this student profile.`}
            isBusy={isRemovingCert}
            onConfirm={handleConfirmRemoveCert}
          />
        </>
      )}
    </div>
  )
}
