'use client'

import { AlertCircle, CheckCircle2, FileText } from 'lucide-react'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { DOCUMENT_TYPE_LABELS, formatFileSize, type DocumentType } from '@/lib/documents/constants'
import { getStudentResumeReadiness } from '@/lib/institute/student-documents-policy'
import {
  CTC_FREQUENCY_LABELS,
  EDUCATION_LEVEL_LABELS,
  EXPERIENCE_TYPE_LABELS,
  GENDER_LABELS,
  REGISTRATION_SOURCE_LABELS,
  STUDENT_STATUS_LABELS,
  TRAINING_MODE_LABELS,
  getMissingMandatoryFields,
  type BatchOption,
  type CourseOption,
  type DraftDocumentItem,
  type RegistrationStepId,
  type StudentRegistrationFormState,
} from './registration-types'

function PreviewSection({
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
    <section className="space-y-2 pt-4 first:pt-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[14px] font-semibold text-[#18181B] dark:text-foreground">{title}</h3>
        <button
          type="button"
          onClick={() => onEdit(stepId)}
          className="text-[13px] font-medium text-[#92400E] dark:text-amber-400 hover:underline focus-visible:outline-2 focus-visible:outline-[#B45309] min-h-9 px-1.5"
        >
          Edit
        </button>
      </div>
      <div className="space-y-1.5 text-[13px] text-[#52525B] dark:text-muted-foreground">
        {children}
      </div>
    </section>
  )
}

function PreviewRow({ label, value, mono = false }: { label: string; value: string | null | undefined; mono?: boolean }) {
  if (!value) return null
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="shrink-0 text-[#52525B] dark:text-muted-foreground">{label}</span>
      <span className={`text-right text-[#18181B] dark:text-foreground break-words ${mono ? 'font-mono' : ''}`}>
        {value}
      </span>
    </div>
  )
}

export function RegistrationPreviewDrawer({
  open,
  onOpenChange,
  formState,
  documents,
  courses,
  batches,
  onEditStep,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  formState: StudentRegistrationFormState
  documents: ReadonlyArray<DraftDocumentItem>
  courses: ReadonlyArray<CourseOption>
  batches: ReadonlyArray<BatchOption>
  onEditStep: (step: RegistrationStepId) => void
}) {
  const missing = getMissingMandatoryFields(formState)
  const selectedCourse = courses.find((c) => c.id === formState.courseId)
  const selectedBatch = batches.find((b) => b.id === formState.batchId)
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

  function handleEdit(step: RegistrationStepId) {
    onOpenChange(false)
    onEditStep(step)
  }

  const addressParts = [
    formState.addressLine1,
    formState.addressLine2,
    formState.city,
    formState.district,
    formState.state,
    formState.postalCode,
    formState.country,
  ].filter((part) => part.trim().length > 0)

  const cp = formState.careerPreference

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:w-[440px] sm:max-w-[460px] p-0 flex flex-col gap-0 data-[state=open]:duration-150 data-[state=closed]:duration-150 motion-reduce:duration-0"
      >
        <SheetHeader className="px-6 py-5 border-b border-border/60 shrink-0">
          <SheetTitle className="text-[18px] font-semibold">Registration Preview</SheetTitle>
          <SheetDescription className="text-[13px]">
            Live summary including unsaved changes
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 divide-y divide-border/50 space-y-4">
          {missing.length > 0 ? (
            <div
              role="status"
              className="rounded-[6px] border border-[#B91C1C]/30 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 p-3.5 space-y-2"
            >
              <div className="flex items-center gap-2 text-[13px] font-medium text-[#B91C1C] dark:text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                Missing mandatory fields
              </div>
              <ul className="space-y-1 text-[13px]">
                {missing.map((m) => (
                  <li key={m.field} className="flex items-center justify-between gap-2">
                    <span className="text-[#18181B] dark:text-foreground">{m.label}</span>
                    <button
                      type="button"
                      onClick={() => handleEdit(m.step)}
                      className="text-[#92400E] dark:text-amber-400 font-medium hover:underline"
                    >
                      Fill
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#166534] dark:text-success pb-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              All mandatory fields complete
            </div>
          )}

          <PreviewSection title="Personal Details" stepId="PERSONAL" onEdit={handleEdit}>
            <PreviewRow label="Student ID" value={formState.code.trim() || 'Not entered'} mono />
            <PreviewRow label="Full Name" value={formState.name.trim() || 'Not entered'} />
            <PreviewRow label="Primary Mobile" value={formState.phone.trim() || 'Not entered'} mono />
            <PreviewRow label="Date of Birth" value={formState.dateOfBirth || null} mono />
            <PreviewRow label="Gender" value={formState.gender ? GENDER_LABELS[formState.gender] : null} />
            <PreviewRow label="Registration Date" value={formState.registrationDate || null} mono />
            <PreviewRow
              label="Source"
              value={
                formState.registrationSource
                  ? formState.registrationSource === 'OTHER' && formState.registrationSourceOther.trim()
                    ? `Other (${formState.registrationSourceOther.trim()})`
                    : REGISTRATION_SOURCE_LABELS[formState.registrationSource]
                  : null
              }
            />
          </PreviewSection>

          <PreviewSection title="Contact & Address" stepId="CONTACT" onEdit={handleEdit}>
            <PreviewRow label="Alternate Mobile" value={formState.alternatePhone.trim() || null} mono />
            <PreviewRow label="Email" value={formState.email.trim() || null} />
            <PreviewRow label="Address" value={addressParts.length > 0 ? addressParts.join(', ') : null} />
            <PreviewRow
              label="Emergency Contact"
              value={
                formState.emergencyContactName.trim()
                  ? `${formState.emergencyContactName.trim()}${formState.emergencyContactRelation ? ` (${formState.emergencyContactRelation})` : ''}${formState.emergencyContactPhone ? ` · ${formState.emergencyContactPhone}` : ''}`
                  : null
              }
            />
            {!formState.email.trim() && !formState.alternatePhone.trim() && addressParts.length === 0 && !formState.emergencyContactName.trim() && (
              <p className="text-[#71717A] dark:text-muted-foreground">No contact details added yet</p>
            )}
          </PreviewSection>

          <PreviewSection title="Education" stepId="EDUCATION" onEdit={handleEdit}>
            {formState.educations.length > 0 ? (
              <ul className="space-y-2">
                {formState.educations.map((edu) => (
                  <li key={edu.clientKey} className="text-[#18181B] dark:text-foreground">
                    <div className="font-medium">
                      {edu.degreeName.trim() || EDUCATION_LEVEL_LABELS[edu.level]}
                    </div>
                    <div className="text-[12px] text-[#52525B] dark:text-muted-foreground">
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
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[#71717A] dark:text-muted-foreground">No qualifications added</p>
            )}
          </PreviewSection>

          <PreviewSection title="Training" stepId="TRAINING" onEdit={handleEdit}>
            <PreviewRow
              label="Course"
              value={selectedCourse ? `${selectedCourse.name} (${selectedCourse.code})` : null}
            />
            <PreviewRow label="Batch" value={selectedBatch ? selectedBatch.name : null} />
            <PreviewRow
              label="Mode"
              value={formState.trainingMode ? TRAINING_MODE_LABELS[formState.trainingMode] : null}
            />
            <PreviewRow
              label="Status"
              value={STUDENT_STATUS_LABELS[formState.status] ?? formState.status}
            />
          </PreviewSection>

          <PreviewSection title="Career Preferences" stepId="CAREER" onEdit={handleEdit}>
            <PreviewRow
              label="Profile"
              value={EXPERIENCE_TYPE_LABELS[cp.experienceType]}
            />
            {cp.experienceType === 'EXPERIENCED' && (
              <>
                <PreviewRow
                  label="Experience"
                  value={cp.totalExperienceYears ? `${cp.totalExperienceYears} yrs` : null}
                />
                <PreviewRow
                  label="Previous Role"
                  value={
                    cp.previousCompany || cp.previousDesignation
                      ? [cp.previousDesignation, cp.previousCompany].filter(Boolean).join(' at ')
                      : null
                  }
                />
              </>
            )}
            <PreviewRow
              label="Expected CTC"
              value={
                cp.expectedCtcAmount.trim()
                  ? `${cp.expectedCtcAmount.trim()} (${CTC_FREQUENCY_LABELS[cp.expectedCtcFrequency]})`
                  : null
              }
            />
            <PreviewRow
              label="Preferred Roles"
              value={cp.preferredJobRoles.length > 0 ? cp.preferredJobRoles.join(', ') : null}
            />
            <PreviewRow
              label="Locations"
              value={cp.preferredLocations.length > 0 ? cp.preferredLocations.join(', ') : null}
            />
          </PreviewSection>

          <PreviewSection title="Technical Skills" stepId="SKILLS" onEdit={handleEdit}>
            <PreviewRow
              label="Skills"
              value={
                formState.skills.filter((s) => s.name.trim()).length > 0
                  ? formState.skills
                      .filter((s) => s.name.trim())
                      .map((s) => s.name.trim())
                      .join(', ')
                  : null
              }
            />
            <PreviewRow
              label="Certifications"
              value={
                formState.certifications.filter((c) => c.name.trim()).length > 0
                  ? `${formState.certifications.filter((c) => c.name.trim()).length} added`
                  : null
              }
            />
            <PreviewRow
              label="Languages"
              value={formState.languagesKnown.length > 0 ? formState.languagesKnown.join(', ') : null}
            />
            {!formState.skills.some((s) => s.name.trim()) &&
              !formState.certifications.some((c) => c.name.trim()) &&
              formState.languagesKnown.length === 0 && (
                <p className="text-[#71717A] dark:text-muted-foreground">No skills added yet</p>
              )}
          </PreviewSection>

          <PreviewSection title="Documents" stepId="DOCUMENTS" onEdit={handleEdit}>
            <div className="flex items-center justify-between gap-2">
              <span>Resume Status</span>
              <span
                className={
                  resumeStatus.hasResume
                    ? 'font-medium text-[#166534] dark:text-success'
                    : 'font-medium text-[#92400E] dark:text-amber-400'
                }
              >
                {resumeStatus.hasResume ? 'Uploaded' : 'Resume required before placement'}
              </span>
            </div>
            {documents.length > 0 ? (
              <ul className="space-y-1.5 pt-1">
                {documents.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 min-w-0 text-[#18181B] dark:text-foreground">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[#71717A]" aria-hidden="true" />
                      <span className="truncate">{doc.fileName || 'Document'}</span>
                    </span>
                    <span className="shrink-0 text-[12px] text-[#71717A] tabular-nums">
                      {DOCUMENT_TYPE_LABELS[doc.type as DocumentType] ?? doc.type} · {formatFileSize(doc.size)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[#71717A] dark:text-muted-foreground">No documents uploaded</p>
            )}
          </PreviewSection>
        </div>
      </SheetContent>
    </Sheet>
  )
}
