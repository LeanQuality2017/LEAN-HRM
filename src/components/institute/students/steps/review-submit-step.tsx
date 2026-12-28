'use client'

import Link from 'next/link'
import { AlertCircle, CheckCircle2, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DOCUMENT_TYPE_LABELS, formatFileSize, type DocumentType } from '@/lib/documents/constants'
import { getStudentResumeReadiness } from '@/lib/institute/student-documents-policy'
import { fmtMoney } from '@/lib/constants'
import {
  AVAILABILITY_LABELS,
  CTC_FREQUENCY_LABELS,
  EDUCATION_LEVEL_LABELS,
  EXPERIENCE_TYPE_LABELS,
  GENDER_LABELS,
  REGISTRATION_SOURCE_LABELS,
  SKILL_PROFICIENCY_LABELS,
  STUDENT_STATUS_LABELS,
  TRAINING_MODE_LABELS,
  getMissingMandatoryFields,
  type BatchOption,
  type CourseOption,
  type DraftDocumentItem,
  type RegistrationStepId,
  type StudentRegistrationFormState,
  type SubmittedStudentConfirmation,
} from '../registration-types'
import {
  REG_OUTLINE_BUTTON_CLASS,
  REG_PRIMARY_BUTTON_CLASS,
  SectionHeading,
} from '../form-primitives'

function SummaryGroup({
  title,
  stepId,
  onEdit,
  children,
}: {
  title: string
  stepId: RegistrationStepId
  onEdit: (step: RegistrationStepId) => void
  children: React.ReactNode
}) {
  return (
    <section className="py-5 first:pt-1 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[16px] font-semibold text-[#18181B] dark:text-foreground">
          {title}
        </h3>
        <button
          type="button"
          onClick={() => onEdit(stepId)}
          className="text-[13px] font-medium text-[#92400E] dark:text-amber-400 hover:underline focus-visible:outline-2 focus-visible:outline-[#B45309] min-h-10 px-2"
        >
          Edit
        </button>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-[14px]">
        {children}
      </dl>
    </section>
  )
}

function SummaryField({
  label,
  value,
  mono = false,
  fullWidth = false,
}: {
  label: string
  value: string | null | undefined
  mono?: boolean
  fullWidth?: boolean
}) {
  if (!value) return null
  return (
    <div className={fullWidth ? 'sm:col-span-2' : undefined}>
      <dt className="text-[12px] font-medium text-[#52525B] dark:text-muted-foreground">
        {label}
      </dt>
      <dd className={`text-[14px] text-[#18181B] dark:text-foreground mt-0.5 break-words ${mono ? 'font-mono' : ''}`}>
        {value}
      </dd>
    </div>
  )
}

export function ReviewSubmitStep({
  formState,
  documents,
  courses,
  batches,
  submitError,
  submittedConfirmation,
  onEditFromReview,
  onRegisterAnother,
}: {
  formState: StudentRegistrationFormState
  documents: ReadonlyArray<DraftDocumentItem>
  courses: ReadonlyArray<CourseOption>
  batches: ReadonlyArray<BatchOption>
  submitError: string | null
  submittedConfirmation: SubmittedStudentConfirmation | null
  onEditFromReview: (step: RegistrationStepId) => void
  onRegisterAnother: () => void
}) {
  if (submittedConfirmation) {
    const { student } = submittedConfirmation
    return (
      <div className="py-6 space-y-6">
        <div className="flex items-start gap-3">
          <CheckCircle2
            className="h-6 w-6 mt-0.5 shrink-0 text-[#166534] dark:text-success"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h2 className="text-[20px] font-semibold text-[#18181B] dark:text-foreground">
              Student Registered
            </h2>
            <p className="text-[14px] text-[#52525B] dark:text-muted-foreground">
              {student.name} has been added to the institute directory with Student ID{' '}
              <span className="font-mono font-semibold text-[#18181B] dark:text-foreground">
                {student.code}
              </span>
              .
            </p>
            {!student.hasResume && (
              <p className="text-[13px] font-medium text-[#92400E] dark:text-amber-400 pt-1">
                Resume required before placement.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <Button asChild className={REG_PRIMARY_BUTTON_CLASS}>
            <Link
              href={`/institute/students?q=${encodeURIComponent(student.code)}&detail=${encodeURIComponent(student.id)}`}
            >
              View Student
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={onRegisterAnother}
            className={REG_OUTLINE_BUTTON_CLASS}
          >
            Register Another Student
          </Button>
          <Button asChild variant="outline" className={REG_OUTLINE_BUTTON_CLASS}>
            <Link href="/institute/students">Back to Students</Link>
          </Button>
        </div>
      </div>
    )
  }

  const missing = getMissingMandatoryFields(formState)
  const selectedCourse = courses.find((c) => c.id === formState.courseId)
  const selectedBatch = batches.find((b) => b.id === formState.batchId)
  const cp = formState.careerPreference
  const resumeStatus = getStudentResumeReadiness(
    documents.map((d) => ({
      id: d.id,
      type: d.type,
      fileName: d.fileName,
      mime: d.mime,
      size: d.size,
      createdAt: new Date(d.createdAt),
    }))
  )

  const addressLine = [
    formState.addressLine1.trim(),
    formState.addressLine2.trim(),
    formState.city.trim(),
    formState.district.trim(),
    formState.state.trim(),
    formState.postalCode.trim(),
    formState.country.trim(),
  ]
    .filter(Boolean)
    .join(', ')

  const activeSkills = formState.skills.filter((s) => s.name.trim())
  const activeCerts = formState.certifications.filter((c) => c.name.trim())

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Review & Submit"
        subtitle="Verify student information before creating the official record."
      />

      {submitError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[6px] border border-[#B91C1C]/30 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px] text-[#B91C1C] dark:text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{submitError}</span>
        </div>
      )}

      {missing.length > 0 && (
        <div
          role="alert"
          className="rounded-[6px] border border-[#B91C1C]/30 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 p-4 space-y-2"
        >
          <div className="flex items-center gap-2 text-[14px] font-medium text-[#B91C1C] dark:text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Required fields missing before submission
          </div>
          <ul className="space-y-1 text-[13px]">
            {missing.map((item) => (
              <li key={item.field} className="flex items-center justify-between gap-2">
                <span className="text-[#18181B] dark:text-foreground">{item.label}</span>
                <button
                  type="button"
                  onClick={() => onEditFromReview(item.step)}
                  className="text-[#92400E] dark:text-amber-400 font-medium hover:underline"
                >
                  Complete now
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="divide-y divide-border/60">
        <SummaryGroup title="Personal Details" stepId="PERSONAL" onEdit={onEditFromReview}>
          <SummaryField
            label="Manual Student ID"
            value={formState.code.trim() || 'Missing'}
            mono
          />
          <SummaryField
            label="Full Name"
            value={formState.name.trim() || 'Missing'}
          />
          <SummaryField
            label="Primary Mobile Number"
            value={formState.phone.trim() || 'Missing'}
            mono
          />
          <SummaryField label="Date of Birth" value={formState.dateOfBirth || null} mono />
          <SummaryField
            label="Gender"
            value={formState.gender ? GENDER_LABELS[formState.gender] : null}
          />
          <SummaryField label="Registration Date" value={formState.registrationDate || null} mono />
          <SummaryField
            label="Registration Source"
            value={
              formState.registrationSource
                ? formState.registrationSource === 'OTHER' && formState.registrationSourceOther.trim()
                  ? `Other: ${formState.registrationSourceOther.trim()}`
                  : REGISTRATION_SOURCE_LABELS[formState.registrationSource]
                : null
            }
          />
          <SummaryField
            label="Internal Remarks"
            value={formState.internalRemarks.trim() || null}
            fullWidth
          />
        </SummaryGroup>

        <SummaryGroup title="Contact & Address" stepId="CONTACT" onEdit={onEditFromReview}>
          <SummaryField label="Email Address" value={formState.email.trim() || null} />
          <SummaryField
            label="Alternate Mobile"
            value={formState.alternatePhone.trim() || null}
            mono
          />
          <SummaryField label="Address" value={addressLine || null} fullWidth />
          <SummaryField
            label="Emergency Contact"
            value={
              formState.emergencyContactName.trim()
                ? [
                    formState.emergencyContactName.trim(),
                    formState.emergencyContactRelation.trim() || null,
                    formState.emergencyContactPhone.trim() || null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : null
            }
            fullWidth
          />
          {!formState.email.trim() &&
            !formState.alternatePhone.trim() &&
            !addressLine &&
            !formState.emergencyContactName.trim() && (
              <p className="text-[13px] text-[#52525B] dark:text-muted-foreground sm:col-span-2">
                No contact or address details provided.
              </p>
            )}
        </SummaryGroup>

        <SummaryGroup title="Education" stepId="EDUCATION" onEdit={onEditFromReview}>
          {formState.educations.length > 0 ? (
            <div className="sm:col-span-2 space-y-2">
              {formState.educations.map((edu) => (
                <div key={edu.clientKey} className="text-[14px]">
                  <span className="font-medium text-[#18181B] dark:text-foreground">
                    {edu.degreeName.trim() || EDUCATION_LEVEL_LABELS[edu.level]}
                  </span>
                  <span className="text-[13px] text-[#52525B] dark:text-muted-foreground block">
                    {[
                      edu.institution.trim() || null,
                      edu.startYear || edu.passingYear
                        ? `${edu.startYear || '?'}-${edu.passingYear || '?'}`
                        : null,
                      edu.scoreValue
                        ? edu.gradingSystem === 'CGPA'
                          ? `CGPA ${edu.scoreValue}${edu.maxScale ? `/${edu.maxScale}` : ''}`
                          : edu.gradingSystem === 'PERCENTAGE'
                            ? `${edu.scoreValue}%`
                            : edu.scoreValue
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-[#52525B] dark:text-muted-foreground sm:col-span-2">
              No educational qualifications added.
            </p>
          )}
        </SummaryGroup>

        <SummaryGroup title="Training" stepId="TRAINING" onEdit={onEditFromReview}>
          <SummaryField
            label="Intended Course"
            value={selectedCourse ? `${selectedCourse.name} (${selectedCourse.code})` : null}
          />
          <SummaryField
            label="Batch"
            value={selectedBatch ? selectedBatch.name : 'Not assigned yet'}
          />
          <SummaryField
            label="Training Mode"
            value={formState.trainingMode ? TRAINING_MODE_LABELS[formState.trainingMode] : null}
          />
          <SummaryField
            label="Initial Status"
            value={STUDENT_STATUS_LABELS[formState.status] ?? formState.status}
          />
          <SummaryField
            label="Enrollment Date"
            value={formState.batchId && formState.enrolledAt ? formState.enrolledAt : null}
            mono
          />
        </SummaryGroup>

        <SummaryGroup title="Career Preferences" stepId="CAREER" onEdit={onEditFromReview}>
          <SummaryField
            label="Candidate Type"
            value={EXPERIENCE_TYPE_LABELS[cp.experienceType]}
          />
          {cp.experienceType === 'EXPERIENCED' && (
            <>
              <SummaryField
                label="Total Experience"
                value={cp.totalExperienceYears ? `${cp.totalExperienceYears} years` : null}
              />
              <SummaryField label="Previous Company" value={cp.previousCompany.trim() || null} />
              <SummaryField
                label="Previous Designation"
                value={cp.previousDesignation.trim() || null}
              />
              <SummaryField
                label="Current CTC"
                value={
                  cp.currentCtcAmount.trim()
                    ? `${fmtMoney(cp.currentCtcAmount.trim())} (${CTC_FREQUENCY_LABELS[cp.currentCtcFrequency]})`
                    : null
                }
              />
            </>
          )}
          <SummaryField
            label="Expected CTC"
            value={
              cp.expectedCtcAmount.trim()
                ? `${fmtMoney(cp.expectedCtcAmount.trim())} (${CTC_FREQUENCY_LABELS[cp.expectedCtcFrequency]})`
                : null
            }
          />
          <SummaryField
            label="Availability"
            value={cp.availabilityStatus ? AVAILABILITY_LABELS[cp.availabilityStatus] : null}
          />
          <SummaryField
            label="Notice Period"
            value={cp.noticePeriodDays.trim() ? `${cp.noticePeriodDays.trim()} days` : null}
          />
          <SummaryField
            label="Willing to Relocate"
            value={
              cp.willingToRelocate === 'YES'
                ? 'Yes'
                : cp.willingToRelocate === 'NO'
                  ? 'No'
                  : null
            }
          />
          <SummaryField
            label="Preferred Job Roles"
            value={cp.preferredJobRoles.length > 0 ? cp.preferredJobRoles.join(', ') : null}
            fullWidth
          />
          <SummaryField
            label="Preferred Locations"
            value={cp.preferredLocations.length > 0 ? cp.preferredLocations.join(', ') : null}
            fullWidth
          />
          <SummaryField label="Career Remarks" value={cp.remarks.trim() || null} fullWidth />
        </SummaryGroup>

        <SummaryGroup title="Skills & Certifications" stepId="SKILLS" onEdit={onEditFromReview}>
          <SummaryField
            label="Technical Skills"
            value={
              activeSkills.length > 0
                ? activeSkills
                    .map((s) =>
                      s.proficiencyLevel
                        ? `${s.name.trim()} (${SKILL_PROFICIENCY_LABELS[s.proficiencyLevel]})`
                        : s.name.trim()
                    )
                    .join(', ')
                : null
            }
            fullWidth
          />
          <SummaryField
            label="Certifications"
            value={
              activeCerts.length > 0
                ? activeCerts
                    .map((c) =>
                      c.provider.trim() ? `${c.name.trim()} - ${c.provider.trim()}` : c.name.trim()
                    )
                    .join(', ')
                : null
            }
            fullWidth
          />
          <SummaryField
            label="Languages Known"
            value={
              formState.languagesKnown.length > 0 ? formState.languagesKnown.join(', ') : null
            }
          />
          <SummaryField label="LinkedIn URL" value={formState.linkedinUrl.trim() || null} />
          <SummaryField label="GitHub URL" value={formState.githubUrl.trim() || null} />
          <SummaryField label="Portfolio URL" value={formState.portfolioUrl.trim() || null} />
          {activeSkills.length === 0 &&
            activeCerts.length === 0 &&
            formState.languagesKnown.length === 0 &&
            !formState.linkedinUrl.trim() &&
            !formState.githubUrl.trim() &&
            !formState.portfolioUrl.trim() && (
              <p className="text-[13px] text-[#52525B] dark:text-muted-foreground sm:col-span-2">
                No skills or certifications added.
              </p>
            )}
        </SummaryGroup>

        <SummaryGroup title="Documents" stepId="DOCUMENTS" onEdit={onEditFromReview}>
          <div className="sm:col-span-2 space-y-2">
            {!resumeStatus.hasResume && (
              <p className="text-[13px] font-medium text-[#92400E] dark:text-amber-400">
                Resume required before placement.
              </p>
            )}
            {documents.length > 0 ? (
              <ul className="space-y-1.5">
                {documents.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="inline-flex items-center gap-1.5 min-w-0 text-[#18181B] dark:text-foreground">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[#52525B]" aria-hidden="true" />
                      <span className="truncate">{doc.fileName || 'Document'}</span>
                    </span>
                    <span className="shrink-0 text-[#52525B] dark:text-muted-foreground tabular-nums">
                      {DOCUMENT_TYPE_LABELS[doc.type as DocumentType] ?? doc.type} ·{' '}
                      {formatFileSize(doc.size)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-[#52525B] dark:text-muted-foreground">
                No documents uploaded.
              </p>
            )}
          </div>
        </SummaryGroup>
      </div>
    </div>
  )
}
