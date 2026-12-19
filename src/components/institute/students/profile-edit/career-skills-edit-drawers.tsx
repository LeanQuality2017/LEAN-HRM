'use client'

import { useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  STUDENT_AVAILABILITY_STATUSES,
  STUDENT_CTC_FREQUENCIES,
  STUDENT_EXPERIENCE_TYPES,
  STUDENT_SKILL_PROFICIENCIES,
} from '@/lib/constants'
import {
  extractFieldErrors,
  mutateStudentEndpoint,
} from '@/lib/institute/student-profile-client-api'
import {
  toIsoTimestamp,
  type StudentProfileCareerPreference,
  type StudentProfileCertificationItem,
  type StudentProfileDetail,
  type StudentProfileSkillItem,
} from '@/lib/institute/student-profile-view'
import {
  formatCalendarDate,
  normalizeSkillName,
  optionalHttpUrlSchema,
  studentCareerPreferenceSchema,
  studentCertificationItemSchema,
  studentSkillItemSchema,
} from '@/lib/institute/student-validation'
import { cn } from '@/lib/utils'
import {
  FieldWrapper,
  OutlinedInput,
  OutlinedTextarea,
  REG_SELECT_TRIGGER_CLASS,
} from '../form-primitives'
import { MultiValueInput } from '../multi-value-input'
import {
  AVAILABILITY_LABELS,
  CTC_FREQUENCY_LABELS,
  EXPERIENCE_TYPE_LABELS,
  SKILL_PROFICIENCY_LABELS,
} from '../registration-types'
import { StudentSectionDrawer } from './student-section-drawer'
import {
  useDrawerReloadLatest,
  useRunOnDrawerOpen,
  type DrawerReloadLatestHandler,
} from './use-run-on-drawer-open'

const NONE_VALUE = '__none__'

const ROLE_SUGGESTIONS = [
  'Software Engineer',
  'Full Stack Developer',
  'Frontend Developer',
  'Backend Developer',
  'Data Analyst',
  'QA Engineer',
] as const

const LOCATION_SUGGESTIONS = [
  'Pune',
  'Bengaluru',
  'Hyderabad',
  'Mumbai',
  'Chennai',
  'Remote',
] as const

const LANGUAGE_SUGGESTIONS = [
  'English',
  'Hindi',
  'Marathi',
  'Tamil',
  'Telugu',
  'Kannada',
] as const

interface CareerFormState {
  experienceType: 'FRESHER' | 'EXPERIENCED'
  totalExperienceYears: string
  previousCompany: string
  previousDesignation: string
  currentCtcAmount: string
  currentCtcFrequency: 'ANNUAL' | 'MONTHLY'
  expectedCtcAmount: string
  expectedCtcFrequency: 'ANNUAL' | 'MONTHLY'
  preferredJobRoles: string[]
  preferredLocations: string[]
  willingToRelocate: '' | 'YES' | 'NO'
  availabilityStatus: string
  noticePeriodDays: string
  remarks: string
}

function toInitialCareerState(cp: StudentProfileCareerPreference | null | undefined): CareerFormState {
  return {
    experienceType: cp?.experienceType === 'EXPERIENCED' ? 'EXPERIENCED' : 'FRESHER',
    totalExperienceYears:
      cp?.totalExperienceYears != null ? String(cp.totalExperienceYears) : '',
    previousCompany: cp?.previousCompany ?? '',
    previousDesignation: cp?.previousDesignation ?? '',
    currentCtcAmount: cp?.currentCtcAmount ?? '',
    currentCtcFrequency: cp?.currentCtcFrequency === 'MONTHLY' ? 'MONTHLY' : 'ANNUAL',
    expectedCtcAmount: cp?.expectedCtcAmount ?? '',
    expectedCtcFrequency: cp?.expectedCtcFrequency === 'MONTHLY' ? 'MONTHLY' : 'ANNUAL',
    preferredJobRoles: [...(cp?.preferredJobRoles ?? [])],
    preferredLocations: [...(cp?.preferredLocations ?? [])],
    willingToRelocate:
      cp?.willingToRelocate === true
        ? 'YES'
        : cp?.willingToRelocate === false
          ? 'NO'
          : '',
    availabilityStatus: cp?.availabilityStatus ?? '',
    noticePeriodDays: cp?.noticePeriodDays != null ? String(cp.noticePeriodDays) : '',
    remarks: cp?.remarks ?? '',
  }
}

function buildCareerPayload(values: CareerFormState) {
  const isExperienced = values.experienceType === 'EXPERIENCED'
  return {
    experienceType: values.experienceType,
    totalExperienceYears: isExperienced ? values.totalExperienceYears.trim() || null : null,
    previousCompany: isExperienced ? values.previousCompany.trim() || null : null,
    previousDesignation: isExperienced ? values.previousDesignation.trim() || null : null,
    currentCtcAmount: isExperienced ? values.currentCtcAmount.trim() || null : null,
    currentCtcFrequency:
      isExperienced && values.currentCtcAmount.trim() ? values.currentCtcFrequency : null,
    expectedCtcAmount: values.expectedCtcAmount.trim() || null,
    expectedCtcFrequency: values.expectedCtcAmount.trim()
      ? values.expectedCtcFrequency
      : null,
    preferredJobRoles: values.preferredJobRoles,
    preferredLocations: values.preferredLocations,
    willingToRelocate:
      values.willingToRelocate === 'YES'
        ? true
        : values.willingToRelocate === 'NO'
          ? false
          : null,
    availabilityStatus: values.availabilityStatus || null,
    noticePeriodDays: values.noticePeriodDays.trim()
      ? Number(values.noticePeriodDays.trim())
      : null,
    remarks: values.remarks.trim() || null,
  }
}

export function CareerPreferenceDrawer({
  open,
  onOpenChange,
  student,
  onSaved,
  onReloadLatest,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  student: StudentProfileDetail
  onSaved: (message: string, updated?: StudentProfileDetail) => void
  onReloadLatest: DrawerReloadLatestHandler
}) {
  const [baseline, setBaseline] = useState<CareerFormState>(() =>
    toInitialCareerState(student.careerPreference)
  )
  const [values, setValues] = useState<CareerFormState>(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = toInitialCareerState(student.careerPreference)
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${student.id}:${reloadSeq}`
  )

  const isDirty = JSON.stringify(values) !== JSON.stringify(baseline)
  const isExperienced = values.experienceType === 'EXPERIENCED'

  function validateCareer(nextValues: CareerFormState): Record<string, string> {
    const parsed = studentCareerPreferenceSchema.safeParse(buildCareerPayload(nextValues))
    if (parsed.success) return {}
    const nextErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'experienceType')
      if (!nextErrors[key]) nextErrors[key] = issue.message
    }
    return nextErrors
  }

  function handleBlurField(field: keyof CareerFormState) {
    const allErrors = validateCareer(values)
    setErrors((prev) => {
      const next = { ...prev }
      if (allErrors[field]) next[field] = allErrors[field]
      else delete next[field]
      return next
    })
  }

  async function handleSubmit() {
    const nextErrors = validateCareer(values)
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const result = await mutateStudentEndpoint<StudentProfileDetail>(
      `/api/students/${encodeURIComponent(student.id)}`,
      'PATCH',
      {
        expectedUpdatedAt: toIsoTimestamp(student.updatedAt),
        careerPreference: buildCareerPayload(values),
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      const mapped = extractFieldErrors(result)
      const normalized: Record<string, string> = {}
      for (const [k, v] of Object.entries(mapped)) {
        normalized[k.replace(/^careerPreference\./, '')] = v
      }
      setErrors((prev) => ({ ...prev, ...normalized }))
      setFormError(result.error || 'Could not update career preferences.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved('Career preferences updated', result.data)
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      wide
      title="Edit Career Preferences"
      description="Updates experience, compensation expectations, and job targets."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <span className="block text-[14px] font-medium text-[#18181B] dark:text-foreground">
            Candidate Experience Level
          </span>
          <div className="inline-flex rounded-[6px] border border-[#D4D4D8] dark:border-input bg-card p-1 gap-1">
            {STUDENT_EXPERIENCE_TYPES.map((type) => {
              const active = values.experienceType === type
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setValues((p) => ({
                      ...p,
                      experienceType: type,
                      ...(type === 'FRESHER'
                        ? {
                            totalExperienceYears: '',
                            previousCompany: '',
                            previousDesignation: '',
                            currentCtcAmount: '',
                          }
                        : {}),
                    }))
                    setErrors((p) => {
                      const next = { ...p }
                      delete next.totalExperienceYears
                      delete next.currentCtcAmount
                      delete next.currentCtcFrequency
                      return next
                    })
                  }}
                  className={cn(
                    'min-h-10 rounded-[4px] px-4 text-[14px] font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-[#B45309]',
                    active
                      ? 'bg-[#18181B] text-white dark:bg-primary dark:text-primary-foreground'
                      : 'text-[#52525B] dark:text-muted-foreground hover:text-[#18181B] dark:hover:text-foreground'
                  )}
                >
                  {EXPERIENCE_TYPE_LABELS[type]}
                </button>
              )
            })}
          </div>
        </div>

        {isExperienced && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FieldWrapper
                id="edit-career-exp-years"
                label="Total Experience (Years)"
                error={errors.totalExperienceYears}
              >
                <OutlinedInput
                  id="edit-career-exp-years"
                  name="totalExperienceYears"
                  inputMode="decimal"
                  placeholder="e.g. 2.5"
                  value={values.totalExperienceYears}
                  hasError={Boolean(errors.totalExperienceYears)}
                  onChange={(e) =>
                    setValues((p) => ({ ...p, totalExperienceYears: e.target.value }))
                  }
                  onBlur={() => handleBlurField('totalExperienceYears')}
                />
              </FieldWrapper>

              <FieldWrapper
                id="edit-career-prev-company"
                label="Previous Company"
                error={errors.previousCompany}
              >
                <OutlinedInput
                  id="edit-career-prev-company"
                  name="previousCompany"
                  value={values.previousCompany}
                  hasError={Boolean(errors.previousCompany)}
                  onChange={(e) =>
                    setValues((p) => ({ ...p, previousCompany: e.target.value }))
                  }
                />
              </FieldWrapper>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <FieldWrapper
                id="edit-career-prev-designation"
                label="Previous Designation"
                error={errors.previousDesignation}
                className="sm:col-span-3"
              >
                <OutlinedInput
                  id="edit-career-prev-designation"
                  name="previousDesignation"
                  value={values.previousDesignation}
                  hasError={Boolean(errors.previousDesignation)}
                  onChange={(e) =>
                    setValues((p) => ({ ...p, previousDesignation: e.target.value }))
                  }
                />
              </FieldWrapper>

              <FieldWrapper
                id="edit-career-current-ctc"
                label="Current CTC"
                error={errors.currentCtcAmount}
                className="sm:col-span-2"
              >
                <OutlinedInput
                  id="edit-career-current-ctc"
                  name="currentCtcAmount"
                  inputMode="decimal"
                  placeholder="e.g. 420000"
                  value={values.currentCtcAmount}
                  hasError={Boolean(errors.currentCtcAmount)}
                  onChange={(e) =>
                    setValues((p) => ({ ...p, currentCtcAmount: e.target.value }))
                  }
                  onBlur={() => handleBlurField('currentCtcAmount')}
                />
              </FieldWrapper>

              <FieldWrapper
                id="edit-career-current-freq"
                label="Frequency"
                error={errors.currentCtcFrequency}
              >
                <Select
                  value={values.currentCtcFrequency}
                  onValueChange={(val) =>
                    setValues((p) => ({
                      ...p,
                      currentCtcFrequency: val as 'ANNUAL' | 'MONTHLY',
                    }))
                  }
                >
                  <SelectTrigger id="edit-career-current-freq" className={REG_SELECT_TRIGGER_CLASS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STUDENT_CTC_FREQUENCIES.map((freq) => (
                      <SelectItem key={freq} value={freq}>
                        {CTC_FREQUENCY_LABELS[freq]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldWrapper>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <FieldWrapper
            id="edit-career-expected-ctc"
            label="Expected CTC"
            error={errors.expectedCtcAmount}
            className="sm:col-span-2"
          >
            <OutlinedInput
              id="edit-career-expected-ctc"
              name="expectedCtcAmount"
              inputMode="decimal"
              placeholder="e.g. 650000"
              value={values.expectedCtcAmount}
              hasError={Boolean(errors.expectedCtcAmount)}
              onChange={(e) =>
                setValues((p) => ({ ...p, expectedCtcAmount: e.target.value }))
              }
              onBlur={() => handleBlurField('expectedCtcAmount')}
            />
          </FieldWrapper>

          <FieldWrapper
            id="edit-career-expected-freq"
            label="Frequency"
            error={errors.expectedCtcFrequency}
          >
            <Select
              value={values.expectedCtcFrequency}
              onValueChange={(val) =>
                setValues((p) => ({
                  ...p,
                  expectedCtcFrequency: val as 'ANNUAL' | 'MONTHLY',
                }))
              }
            >
              <SelectTrigger id="edit-career-expected-freq" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STUDENT_CTC_FREQUENCIES.map((freq) => (
                  <SelectItem key={freq} value={freq}>
                    {CTC_FREQUENCY_LABELS[freq]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>
        </div>

        <MultiValueInput
          id="edit-career-roles"
          label="Preferred Job Roles"
          placeholder="Add a role and press Enter"
          values={values.preferredJobRoles}
          suggestions={ROLE_SUGGESTIONS}
          error={errors.preferredJobRoles}
          onChange={(next) => setValues((p) => ({ ...p, preferredJobRoles: next }))}
        />

        <MultiValueInput
          id="edit-career-locations"
          label="Preferred Locations"
          placeholder="Add a city or Remote"
          values={values.preferredLocations}
          suggestions={LOCATION_SUGGESTIONS}
          error={errors.preferredLocations}
          onChange={(next) => setValues((p) => ({ ...p, preferredLocations: next }))}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper
            id="edit-career-relocate"
            label="Willing to Relocate"
            error={errors.willingToRelocate}
          >
            <Select
              value={values.willingToRelocate || NONE_VALUE}
              onValueChange={(val) =>
                setValues((p) => ({
                  ...p,
                  willingToRelocate:
                    val === NONE_VALUE ? '' : (val as 'YES' | 'NO'),
                }))
              }
            >
              <SelectTrigger id="edit-career-relocate" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Select" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
                <SelectItem value="YES">Yes</SelectItem>
                <SelectItem value="NO">No</SelectItem>
              </SelectContent>
            </Select>
          </FieldWrapper>

          <FieldWrapper
            id="edit-career-availability"
            label="Availability"
            error={errors.availabilityStatus}
          >
            <Select
              value={values.availabilityStatus || NONE_VALUE}
              onValueChange={(val) =>
                setValues((p) => ({
                  ...p,
                  availabilityStatus: val === NONE_VALUE ? '' : val,
                }))
              }
            >
              <SelectTrigger id="edit-career-availability" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Select" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
                {STUDENT_AVAILABILITY_STATUSES.map((st) => (
                  <SelectItem key={st} value={st}>
                    {AVAILABILITY_LABELS[st]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>

          <FieldWrapper
            id="edit-career-notice"
            label="Notice Period (Days)"
            error={errors.noticePeriodDays}
          >
            <OutlinedInput
              id="edit-career-notice"
              name="noticePeriodDays"
              type="number"
              inputMode="numeric"
              min={0}
              max={365}
              placeholder="0"
              value={values.noticePeriodDays}
              hasError={Boolean(errors.noticePeriodDays)}
              onChange={(e) =>
                setValues((p) => ({ ...p, noticePeriodDays: e.target.value }))
              }
              onBlur={() => handleBlurField('noticePeriodDays')}
            />
          </FieldWrapper>
        </div>

        <FieldWrapper id="edit-career-remarks" label="Career Notes" error={errors.remarks}>
          <OutlinedTextarea
            id="edit-career-remarks"
            name="remarks"
            placeholder="Optional placement preferences or constraints"
            value={values.remarks}
            hasError={Boolean(errors.remarks)}
            onChange={(e) => setValues((p) => ({ ...p, remarks: e.target.value }))}
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}

export function SkillEditDrawer({
  open,
  onOpenChange,
  studentId,
  skill,
  existingSkills,
  onSaved,
  onReloadLatest,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  studentId: string
  skill: StudentProfileSkillItem | null
  existingSkills: ReadonlyArray<StudentProfileSkillItem>
  onSaved: (message: string) => void
  onReloadLatest: DrawerReloadLatestHandler
}) {
  const isEditing = Boolean(skill?.id)
  const [baseline, setBaseline] = useState(() => ({
    name: skill?.name ?? '',
    category: skill?.category ?? '',
    proficiencyLevel: skill?.proficiencyLevel ?? '',
    duration: skill?.duration ?? '',
  }))
  const [values, setValues] = useState(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = {
        name: skill?.name ?? '',
        category: skill?.category ?? '',
        proficiencyLevel: skill?.proficiencyLevel ?? '',
        duration: skill?.duration ?? '',
      }
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${studentId}:${skill?.id ?? 'new'}:${reloadSeq}`
  )

  const isDirty =
    values.name !== baseline.name ||
    values.category !== baseline.category ||
    values.proficiencyLevel !== baseline.proficiencyLevel ||
    values.duration !== baseline.duration

  function validateSkillName(rawName: string): string | null {
    const parsed = studentSkillItemSchema.safeParse({ name: rawName })
    if (!parsed.success) {
      return parsed.error.issues[0]?.message ?? 'Skill name is required'
    }
    const normalized = normalizeSkillName(rawName)
    const duplicate = existingSkills.some(
      (s) =>
        s.id !== skill?.id &&
        normalizeSkillName(s.name) === normalized
    )
    if (duplicate) {
      return `Skill "${rawName.trim()}" already exists for this student`
    }
    return null
  }

  async function handleSubmit() {
    const nameErr = validateSkillName(values.name)
    if (nameErr) {
      setErrors({ name: nameErr })
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const payload = {
      name: values.name.trim(),
      category: values.category.trim() || null,
      proficiencyLevel: values.proficiencyLevel || null,
      duration: values.duration.trim() || null,
    }

    const result =
      isEditing && skill?.id
        ? await mutateStudentEndpoint(
            `/api/students/${encodeURIComponent(studentId)}/skills/${encodeURIComponent(skill.id)}`,
            'PATCH',
            {
              ...payload,
              expectedUpdatedAt: toIsoTimestamp(skill.updatedAt),
            }
          )
        : await mutateStudentEndpoint(
            `/api/students/${encodeURIComponent(studentId)}/skills`,
            'POST',
            payload
          )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not save skill.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved(isEditing ? 'Skill updated' : 'Skill added')
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={isEditing ? 'Edit Technical Skill' : 'Add Technical Skill'}
      description="Duplicate skill names (case or spacing variants) are prevented."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper id="edit-skill-name" label="Skill Name" required error={errors.name}>
          <OutlinedInput
            id="edit-skill-name"
            name="name"
            placeholder="e.g. TypeScript"
            value={values.name}
            hasError={Boolean(errors.name)}
            onChange={(e) => {
              setValues((p) => ({ ...p, name: e.target.value }))
              setErrors((p) => {
                const n = { ...p }
                delete n.name
                return n
              })
            }}
            onBlur={(e) => {
              const msg = validateSkillName(e.target.value)
              setErrors((p) => {
                const n = { ...p }
                if (msg) n.name = msg
                else delete n.name
                return n
              })
            }}
          />
        </FieldWrapper>

        <FieldWrapper id="edit-skill-category" label="Category" error={errors.category}>
          <OutlinedInput
            id="edit-skill-category"
            name="category"
            placeholder="e.g. Frontend, Database"
            value={values.category}
            hasError={Boolean(errors.category)}
            onChange={(e) => setValues((p) => ({ ...p, category: e.target.value }))}
          />
        </FieldWrapper>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper
            id="edit-skill-proficiency"
            label="Proficiency Level"
            error={errors.proficiencyLevel}
          >
            <Select
              value={values.proficiencyLevel || NONE_VALUE}
              onValueChange={(val) =>
                setValues((p) => ({
                  ...p,
                  proficiencyLevel: val === NONE_VALUE ? '' : val,
                }))
              }
            >
              <SelectTrigger id="edit-skill-proficiency" className={REG_SELECT_TRIGGER_CLASS}>
                <SelectValue placeholder="Select level" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Not specified</SelectItem>
                {STUDENT_SKILL_PROFICIENCIES.map((lvl) => (
                  <SelectItem key={lvl} value={lvl}>
                    {SKILL_PROFICIENCY_LABELS[lvl]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldWrapper>

          <FieldWrapper id="edit-skill-duration" label="Duration" error={errors.duration}>
            <OutlinedInput
              id="edit-skill-duration"
              name="duration"
              placeholder="e.g. 2 years"
              value={values.duration}
              hasError={Boolean(errors.duration)}
              onChange={(e) => setValues((p) => ({ ...p, duration: e.target.value }))}
            />
          </FieldWrapper>
        </div>
      </div>
    </StudentSectionDrawer>
  )
}

export function CertificationEditDrawer({
  open,
  onOpenChange,
  studentId,
  certification,
  onSaved,
  onReloadLatest,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  studentId: string
  certification: StudentProfileCertificationItem | null
  onSaved: (message: string) => void
  onReloadLatest: DrawerReloadLatestHandler
}) {
  const isEditing = Boolean(certification?.id)
  const [baseline, setBaseline] = useState(() => ({
    name: certification?.name ?? '',
    provider: certification?.provider ?? '',
    completionDate: formatCalendarDate(certification?.completionDate) ?? '',
    credentialId: certification?.credentialId ?? '',
    remarks: certification?.remarks ?? '',
  }))
  const [values, setValues] = useState(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = {
        name: certification?.name ?? '',
        provider: certification?.provider ?? '',
        completionDate: formatCalendarDate(certification?.completionDate) ?? '',
        credentialId: certification?.credentialId ?? '',
        remarks: certification?.remarks ?? '',
      }
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${studentId}:${certification?.id ?? 'new'}:${reloadSeq}`
  )

  const isDirty =
    values.name !== baseline.name ||
    values.provider !== baseline.provider ||
    values.completionDate !== baseline.completionDate ||
    values.credentialId !== baseline.credentialId ||
    values.remarks !== baseline.remarks

  async function handleSubmit() {
    const payload = {
      name: values.name.trim(),
      provider: values.provider.trim() || null,
      completionDate: values.completionDate.trim() || null,
      credentialId: values.credentialId.trim() || null,
      remarks: values.remarks.trim() || null,
    }
    const parsed = studentCertificationItemSchema.safeParse(payload)
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'name')
        if (!nextErrors[key]) nextErrors[key] = issue.message
      }
      setErrors(nextErrors)
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const result =
      isEditing && certification?.id
        ? await mutateStudentEndpoint(
            `/api/students/${encodeURIComponent(studentId)}/certifications/${encodeURIComponent(certification.id)}`,
            'PATCH',
            {
              ...payload,
              expectedUpdatedAt: toIsoTimestamp(certification.updatedAt),
            }
          )
        : await mutateStudentEndpoint(
            `/api/students/${encodeURIComponent(studentId)}/certifications`,
            'POST',
            payload
          )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not save certification.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved(isEditing ? 'Certification updated' : 'Certification added')
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={isEditing ? 'Edit Certification' : 'Add Certification'}
      description="Changes apply only to this certification record."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <FieldWrapper id="edit-cert-name" label="Certification Name" required error={errors.name}>
          <OutlinedInput
            id="edit-cert-name"
            name="name"
            value={values.name}
            hasError={Boolean(errors.name)}
            onChange={(e) => {
              setValues((p) => ({ ...p, name: e.target.value }))
              setErrors((p) => {
                const n = { ...p }
                delete n.name
                return n
              })
            }}
          />
        </FieldWrapper>

        <FieldWrapper id="edit-cert-provider" label="Provider" error={errors.provider}>
          <OutlinedInput
            id="edit-cert-provider"
            name="provider"
            value={values.provider}
            hasError={Boolean(errors.provider)}
            onChange={(e) => setValues((p) => ({ ...p, provider: e.target.value }))}
          />
        </FieldWrapper>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FieldWrapper
            id="edit-cert-date"
            label="Completion Date"
            error={errors.completionDate}
          >
            <OutlinedInput
              id="edit-cert-date"
              name="completionDate"
              type="date"
              value={values.completionDate}
              hasError={Boolean(errors.completionDate)}
              onChange={(e) =>
                setValues((p) => ({ ...p, completionDate: e.target.value }))
              }
            />
          </FieldWrapper>

          <FieldWrapper
            id="edit-cert-credential"
            label="Credential ID"
            error={errors.credentialId}
          >
            <OutlinedInput
              id="edit-cert-credential"
              name="credentialId"
              value={values.credentialId}
              hasError={Boolean(errors.credentialId)}
              onChange={(e) =>
                setValues((p) => ({ ...p, credentialId: e.target.value }))
              }
            />
          </FieldWrapper>
        </div>

        <FieldWrapper id="edit-cert-remarks" label="Notes" error={errors.remarks}>
          <OutlinedTextarea
            id="edit-cert-remarks"
            name="remarks"
            value={values.remarks}
            hasError={Boolean(errors.remarks)}
            onChange={(e) => setValues((p) => ({ ...p, remarks: e.target.value }))}
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}

export function LinksLanguagesDrawer({
  open,
  onOpenChange,
  student,
  onSaved,
  onReloadLatest,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  student: StudentProfileDetail
  onSaved: (message: string, updated?: StudentProfileDetail) => void
  onReloadLatest: DrawerReloadLatestHandler
}) {
  const [baseline, setBaseline] = useState(() => ({
    languagesKnown: [...(student.languagesKnown ?? [])],
    linkedinUrl: student.linkedinUrl ?? '',
    githubUrl: student.githubUrl ?? '',
    portfolioUrl: student.portfolioUrl ?? '',
  }))
  const [values, setValues] = useState(baseline)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [isConflict, setIsConflict] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const { reloadSeq, handleReloadLatest } = useDrawerReloadLatest(onReloadLatest, setFormError)

  useRunOnDrawerOpen(
    open,
    () => {
      const next = {
        languagesKnown: [...(student.languagesKnown ?? [])],
        linkedinUrl: student.linkedinUrl ?? '',
        githubUrl: student.githubUrl ?? '',
        portfolioUrl: student.portfolioUrl ?? '',
      }
      setBaseline(next)
      setValues(next)
      setErrors({})
      setFormError(null)
      setIsConflict(false)
    },
    `${student.id}:${reloadSeq}`
  )

  const isDirty = JSON.stringify(values) !== JSON.stringify(baseline)

  function validateUrlField(field: 'linkedinUrl' | 'githubUrl' | 'portfolioUrl', raw: string) {
    const parsed = optionalHttpUrlSchema.safeParse(raw)
    return parsed.success
      ? null
      : (parsed.error.issues[0]?.message ?? 'Enter a valid http:// or https:// URL')
  }

  async function handleSubmit() {
    const nextErrors: Record<string, string> = {}
    for (const key of ['linkedinUrl', 'githubUrl', 'portfolioUrl'] as const) {
      const msg = validateUrlField(key, values[key])
      if (msg) nextErrors[key] = msg
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setIsSaving(true)
    setFormError(null)
    setIsConflict(false)

    const result = await mutateStudentEndpoint<StudentProfileDetail>(
      `/api/students/${encodeURIComponent(student.id)}`,
      'PATCH',
      {
        expectedUpdatedAt: toIsoTimestamp(student.updatedAt),
        languagesKnown: values.languagesKnown,
        linkedinUrl: values.linkedinUrl.trim() || null,
        githubUrl: values.githubUrl.trim() || null,
        portfolioUrl: values.portfolioUrl.trim() || null,
      }
    )

    setIsSaving(false)
    if (!result.ok) {
      setErrors((prev) => ({ ...prev, ...extractFieldErrors(result) }))
      setFormError(result.error || 'Could not update profile links and languages.')
      setIsConflict(Boolean(result.isConflict))
      return
    }

    onOpenChange(false)
    onSaved('Profile links and languages updated', result.data)
  }

  return (
    <StudentSectionDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Edit Links & Languages"
      description="Enter valid http:// or https:// URLs or leave blank to clear."
      isDirty={isDirty}
      isSaving={isSaving}
      formError={formError}
      isConflict={isConflict}
      onReloadLatest={() => void handleReloadLatest()}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <MultiValueInput
          id="edit-languages-known"
          label="Languages Known"
          placeholder="Add a language and press Enter"
          values={values.languagesKnown}
          suggestions={LANGUAGE_SUGGESTIONS}
          error={errors.languagesKnown}
          onChange={(next) => setValues((p) => ({ ...p, languagesKnown: next }))}
        />

        <FieldWrapper id="edit-linkedin-url" label="LinkedIn URL" error={errors.linkedinUrl}>
          <OutlinedInput
            id="edit-linkedin-url"
            name="linkedinUrl"
            type="url"
            placeholder="https://linkedin.com/in/..."
            value={values.linkedinUrl}
            hasError={Boolean(errors.linkedinUrl)}
            onChange={(e) => {
              setValues((p) => ({ ...p, linkedinUrl: e.target.value }))
              setErrors((p) => {
                const n = { ...p }
                delete n.linkedinUrl
                return n
              })
            }}
            onBlur={(e) => {
              const msg = validateUrlField('linkedinUrl', e.target.value)
              setErrors((p) => {
                const n = { ...p }
                if (msg) n.linkedinUrl = msg
                else delete n.linkedinUrl
                return n
              })
            }}
          />
        </FieldWrapper>

        <FieldWrapper id="edit-github-url" label="GitHub URL" error={errors.githubUrl}>
          <OutlinedInput
            id="edit-github-url"
            name="githubUrl"
            type="url"
            placeholder="https://github.com/..."
            value={values.githubUrl}
            hasError={Boolean(errors.githubUrl)}
            onChange={(e) => {
              setValues((p) => ({ ...p, githubUrl: e.target.value }))
              setErrors((p) => {
                const n = { ...p }
                delete n.githubUrl
                return n
              })
            }}
            onBlur={(e) => {
              const msg = validateUrlField('githubUrl', e.target.value)
              setErrors((p) => {
                const n = { ...p }
                if (msg) n.githubUrl = msg
                else delete n.githubUrl
                return n
              })
            }}
          />
        </FieldWrapper>

        <FieldWrapper id="edit-portfolio-url" label="Portfolio URL" error={errors.portfolioUrl}>
          <OutlinedInput
            id="edit-portfolio-url"
            name="portfolioUrl"
            type="url"
            placeholder="https://..."
            value={values.portfolioUrl}
            hasError={Boolean(errors.portfolioUrl)}
            onChange={(e) => {
              setValues((p) => ({ ...p, portfolioUrl: e.target.value }))
              setErrors((p) => {
                const n = { ...p }
                delete n.portfolioUrl
                return n
              })
            }}
            onBlur={(e) => {
              const msg = validateUrlField('portfolioUrl', e.target.value)
              setErrors((p) => {
                const n = { ...p }
                if (msg) n.portfolioUrl = msg
                else delete n.portfolioUrl
                return n
              })
            }}
          />
        </FieldWrapper>
      </div>
    </StudentSectionDrawer>
  )
}
