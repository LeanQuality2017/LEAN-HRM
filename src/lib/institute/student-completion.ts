export const STUDENT_COMPLETION_WEIGHTS = {
  PERSONAL: 15,
  CONTACT: 15,
  EDUCATION: 20,
  TRAINING: 10,
  CAREER: 15,
  SKILLS: 10,
  RESUME: 15,
} as const

export type CompletionSectionKey = keyof typeof STUDENT_COMPLETION_WEIGHTS

export const COMPLETION_SECTION_LABELS: Record<CompletionSectionKey, string> = {
  PERSONAL: 'Personal Details',
  CONTACT: 'Contact & Address',
  EDUCATION: 'Education',
  TRAINING: 'Training',
  CAREER: 'Career Preferences',
  SKILLS: 'Technical Skills',
  RESUME: 'Resume',
}

export const MISSING_INFO_FILTER_KEYS = [
  'RESUME_MISSING',
  'EDUCATION_MISSING',
  'CONTACT_INCOMPLETE',
  'TRAINING_UNASSIGNED',
  'CAREER_INCOMPLETE',
  'SKILLS_MISSING',
  'EMAIL_MISSING',
] as const

export type MissingInfoFilterKey = (typeof MISSING_INFO_FILTER_KEYS)[number]

export const MISSING_INFO_FILTER_LABELS: Record<MissingInfoFilterKey, string> = {
  RESUME_MISSING: 'Resume missing',
  EDUCATION_MISSING: 'Education missing',
  CONTACT_INCOMPLETE: 'Contact details incomplete',
  TRAINING_UNASSIGNED: 'Training not assigned',
  CAREER_INCOMPLETE: 'Career preferences incomplete',
  SKILLS_MISSING: 'Skills missing',
  EMAIL_MISSING: 'Email missing',
}

export interface CompletionEducationItem {
  level?: string | null
  degreeName?: string | null
  institution?: string | null
  boardOrUniversity?: string | null
  passingYear?: number | null
  scoreValue?: unknown
}

export interface CompletionEnrollmentItem {
  status?: string | null
}

export interface CompletionCareerPreference {
  experienceType?: string | null
  totalExperienceYears?: unknown
  previousCompany?: string | null
  previousDesignation?: string | null
  expectedCtcAmount?: unknown
  preferredJobRoles?: ReadonlyArray<string> | null
  preferredLocations?: ReadonlyArray<string> | null
  availabilityStatus?: string | null
  noticePeriodDays?: number | null
}

export interface CompletionSkillItem {
  name?: string | null
  normalizedName?: string | null
}

export interface StudentCompletionInput {
  code?: string | null
  name?: string | null
  dateOfBirth?: Date | string | null
  gender?: string | null
  phone?: string | null
  email?: string | null
  addressLine1?: string | null
  city?: string | null
  intendedCourseId?: string | null
  educations?: ReadonlyArray<CompletionEducationItem> | null
  enrollments?: ReadonlyArray<CompletionEnrollmentItem> | null
  careerPreference?: CompletionCareerPreference | null
  skills?: ReadonlyArray<CompletionSkillItem> | null
  hasResume: boolean
  nonApplicableSections?: ReadonlyArray<CompletionSectionKey>
}

export interface CompletionSectionStatus {
  key: CompletionSectionKey
  label: string
  weight: number
  earned: number
  applicable: boolean
  complete: boolean
  missingFields: string[]
}

export interface StudentProfileCompletionResult {
  percentage: number
  completedSections: CompletionSectionKey[]
  incompleteSections: CompletionSectionKey[]
  missingDescriptions: string[]
  sections: CompletionSectionStatus[]
}

function hasText(val: unknown): boolean {
  return typeof val === 'string' && val.trim().length > 0
}

function hasNumericValue(val: unknown): boolean {
  if (val === null || val === undefined) return false
  if (typeof val === 'number') return Number.isFinite(val)
  const s = String(val).trim()
  return s.length > 0
}

export function isMeaningfulEducation(edu: CompletionEducationItem): boolean {
  if (!hasText(edu.level)) return false
  return (
    hasText(edu.degreeName) ||
    hasText(edu.institution) ||
    hasText(edu.boardOrUniversity) ||
    edu.passingYear !== null && edu.passingYear !== undefined ||
    hasNumericValue(edu.scoreValue)
  )
}

export function isMeaningfulSkill(skill: CompletionSkillItem): boolean {
  return hasText(skill.normalizedName) || hasText(skill.name)
}

export function isAssignedTraining(input: {
  intendedCourseId?: string | null
  enrollments?: ReadonlyArray<CompletionEnrollmentItem> | null
}): boolean {
  if (hasText(input.intendedCourseId)) return true
  const enrollments = input.enrollments ?? []
  return enrollments.some((e) => hasText(e.status) && e.status !== 'DROPPED')
}

export function calculateStudentProfileCompletion(
  input: StudentCompletionInput
): StudentProfileCompletionResult {
  const excluded = new Set<CompletionSectionKey>(input.nonApplicableSections ?? [])
  const sections: CompletionSectionStatus[] = []

  // 1. Personal Details (15%)
  {
    const weight = STUDENT_COMPLETION_WEIGHTS.PERSONAL
    const applicable = !excluded.has('PERSONAL')
    const missingFields: string[] = []
    let earned = 0
    if (applicable) {
      if (hasText(input.code) && hasText(input.name)) {
        earned += weight * 0.5
      } else {
        if (!hasText(input.code)) missingFields.push('Student ID')
        if (!hasText(input.name)) missingFields.push('Full Name')
      }
      if (input.dateOfBirth !== null && input.dateOfBirth !== undefined && String(input.dateOfBirth).trim() !== '') {
        earned += weight * 0.25
      } else {
        missingFields.push('Date of birth')
      }
      if (hasText(input.gender)) {
        earned += weight * 0.25
      } else {
        missingFields.push('Gender')
      }
    }
    sections.push({
      key: 'PERSONAL',
      label: COMPLETION_SECTION_LABELS.PERSONAL,
      weight,
      earned,
      applicable,
      complete: applicable && missingFields.length === 0,
      missingFields,
    })
  }

  // 2. Contact & Address (15%)
  {
    const weight = STUDENT_COMPLETION_WEIGHTS.CONTACT
    const applicable = !excluded.has('CONTACT')
    const missingFields: string[] = []
    let earned = 0
    if (applicable) {
      if (hasText(input.phone)) {
        earned += weight / 3
      } else {
        missingFields.push('Primary mobile')
      }
      if (hasText(input.email)) {
        earned += weight / 3
      } else {
        missingFields.push('Email address')
      }
      if (hasText(input.addressLine1) && hasText(input.city)) {
        earned += weight / 3
      } else {
        missingFields.push('Address details')
      }
    }
    sections.push({
      key: 'CONTACT',
      label: COMPLETION_SECTION_LABELS.CONTACT,
      weight,
      earned,
      applicable,
      complete: applicable && missingFields.length === 0,
      missingFields,
    })
  }

  // 3. Education (20%)
  {
    const weight = STUDENT_COMPLETION_WEIGHTS.EDUCATION
    const applicable = !excluded.has('EDUCATION')
    const hasEdu = (input.educations ?? []).some(isMeaningfulEducation)
    const missingFields = applicable && !hasEdu ? ['Educational qualification'] : []
    sections.push({
      key: 'EDUCATION',
      label: COMPLETION_SECTION_LABELS.EDUCATION,
      weight,
      earned: applicable && hasEdu ? weight : 0,
      applicable,
      complete: applicable && hasEdu,
      missingFields,
    })
  }

  // 4. Training (10%)
  {
    const weight = STUDENT_COMPLETION_WEIGHTS.TRAINING
    const applicable = !excluded.has('TRAINING')
    const hasTraining = isAssignedTraining({
      intendedCourseId: input.intendedCourseId,
      enrollments: input.enrollments,
    })
    const missingFields = applicable && !hasTraining ? ['Course or batch assignment'] : []
    sections.push({
      key: 'TRAINING',
      label: COMPLETION_SECTION_LABELS.TRAINING,
      weight,
      earned: applicable && hasTraining ? weight : 0,
      applicable,
      complete: applicable && hasTraining,
      missingFields,
    })
  }

  // 5. Career Preferences (15%) — Fresher excludes prior employment cleanly
  {
    const weight = STUDENT_COMPLETION_WEIGHTS.CAREER
    const applicable = !excluded.has('CAREER')
    const missingFields: string[] = []
    let earned = 0

    if (applicable) {
      const cp = input.careerPreference
      const expType = cp?.experienceType?.trim() ?? ''
      if (!cp || !expType) {
        missingFields.push('Career preferences')
      } else if (expType === 'FRESHER') {
        const parts = 3
        earned += weight / parts
        const hasTargets =
          (cp.preferredJobRoles?.some(hasText) ?? false) ||
          (cp.preferredLocations?.some(hasText) ?? false)
        if (hasTargets) {
          earned += weight / parts
        } else {
          missingFields.push('Preferred role or location')
        }
        const hasReadiness =
          hasNumericValue(cp.expectedCtcAmount) || hasText(cp.availabilityStatus)
        if (hasReadiness) {
          earned += weight / parts
        } else {
          missingFields.push('Expected salary or availability')
        }
      } else {
        // EXPERIENCED: requires prior employment context + career targets + readiness
        const parts = 4
        earned += weight / parts
        const hasTargets =
          (cp.preferredJobRoles?.some(hasText) ?? false) ||
          (cp.preferredLocations?.some(hasText) ?? false)
        if (hasTargets) {
          earned += weight / parts
        } else {
          missingFields.push('Preferred role or location')
        }
        const hasReadiness =
          hasNumericValue(cp.expectedCtcAmount) || hasText(cp.availabilityStatus)
        if (hasReadiness) {
          earned += weight / parts
        } else {
          missingFields.push('Expected salary or availability')
        }
        const hasExperienceContext =
          hasNumericValue(cp.totalExperienceYears) ||
          hasText(cp.previousCompany) ||
          hasText(cp.previousDesignation) ||
          (cp.noticePeriodDays !== null && cp.noticePeriodDays !== undefined)
        if (hasExperienceContext) {
          earned += weight / parts
        } else {
          missingFields.push('Experience details')
        }
      }
    }

    sections.push({
      key: 'CAREER',
      label: COMPLETION_SECTION_LABELS.CAREER,
      weight,
      earned,
      applicable,
      complete: applicable && missingFields.length === 0,
      missingFields,
    })
  }

  // 6. Technical Skills (10%)
  {
    const weight = STUDENT_COMPLETION_WEIGHTS.SKILLS
    const applicable = !excluded.has('SKILLS')
    const hasSkill = (input.skills ?? []).some(isMeaningfulSkill)
    const missingFields = applicable && !hasSkill ? ['Technical skills'] : []
    sections.push({
      key: 'SKILLS',
      label: COMPLETION_SECTION_LABELS.SKILLS,
      weight,
      earned: applicable && hasSkill ? weight : 0,
      applicable,
      complete: applicable && hasSkill,
      missingFields,
    })
  }

  // 7. Resume (15%)
  {
    const weight = STUDENT_COMPLETION_WEIGHTS.RESUME
    const applicable = !excluded.has('RESUME')
    const missingFields = applicable && !input.hasResume ? ['Resume required before placement'] : []
    sections.push({
      key: 'RESUME',
      label: COMPLETION_SECTION_LABELS.RESUME,
      weight,
      earned: applicable && input.hasResume ? weight : 0,
      applicable,
      complete: applicable && input.hasResume,
      missingFields,
    })
  }

  let applicableWeightTotal = 0
  let earnedWeightTotal = 0
  const completedSections: CompletionSectionKey[] = []
  const incompleteSections: CompletionSectionKey[] = []
  const missingDescriptions: string[] = []

  for (const section of sections) {
    if (!section.applicable) continue
    applicableWeightTotal += section.weight
    earnedWeightTotal += section.earned
    if (section.complete) {
      completedSections.push(section.key)
    } else {
      incompleteSections.push(section.key)
      for (const desc of section.missingFields) {
        if (!missingDescriptions.includes(desc)) {
          missingDescriptions.push(desc)
        }
      }
    }
  }

  const percentage =
    applicableWeightTotal > 0
      ? Math.max(0, Math.min(100, Math.round((earnedWeightTotal / applicableWeightTotal) * 100)))
      : 0

  return {
    percentage,
    completedSections,
    incompleteSections,
    missingDescriptions,
    sections,
  }
}
