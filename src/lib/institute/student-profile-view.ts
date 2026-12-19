import {
  fmtDate,
  fmtMoney,
  type StudentAcademicStatus,
  type StudentAvailabilityStatus,
  type StudentCtcFrequency,
  type StudentEducationLevel,
  type StudentExperienceType,
  type StudentGender,
  type StudentGradingSystem,
  type StudentRegistrationSource,
  type StudentSkillProficiency,
  type StudentTrainingMode,
} from '@/lib/constants'
import {
  calculateStudentProfileCompletion,
  type CompletionCareerPreference,
  type CompletionEducationItem,
  type CompletionEnrollmentItem,
  type CompletionSkillItem,
  type StudentProfileCompletionResult,
} from '@/lib/institute/student-completion'

export const STUDENT_PROFILE_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'education', label: 'Education' },
  { id: 'training', label: 'Training' },
  { id: 'career-skills', label: 'Career & Skills' },
  { id: 'documents', label: 'Documents' },
  { id: 'fees', label: 'Fees' },
  { id: 'assessments', label: 'Assessments' },
  { id: 'history', label: 'History' },
] as const

export type StudentProfileTabId = (typeof STUDENT_PROFILE_TABS)[number]['id']

const VALID_STUDENT_PROFILE_TABS = new Set<string>(
  STUDENT_PROFILE_TABS.map((t) => t.id)
)

const GENDER_DISPLAY_LABELS: Record<StudentGender, string> = {
  FEMALE: 'Female',
  MALE: 'Male',
  NON_BINARY: 'Non-binary',
  PREFER_NOT_TO_SAY: 'Prefer not to say',
}

const REGISTRATION_SOURCE_DISPLAY_LABELS: Record<StudentRegistrationSource, string> = {
  WALK_IN: 'Walk-in',
  REFERRAL: 'Referral',
  COLLEGE: 'College',
  SOCIAL_MEDIA: 'Social Media',
  WEBSITE: 'Website',
  PLACEMENT_DRIVE: 'Placement Drive',
  OTHER: 'Other',
}

const EDUCATION_LEVEL_DISPLAY_LABELS: Record<StudentEducationLevel, string> = {
  SSLC: 'SSLC / 10th',
  HSC: 'HSC / 12th',
  DIPLOMA: 'Diploma',
  UG: 'Undergraduate (UG)',
  PG: 'Postgraduate (PG)',
  OTHER: 'Other',
}

const ACADEMIC_STATUS_DISPLAY_LABELS: Record<StudentAcademicStatus, string> = {
  COMPLETED: 'Completed',
  PURSUING: 'Pursuing',
  DISCONTINUED: 'Discontinued',
}

const GRADING_SYSTEM_DISPLAY_LABELS: Record<StudentGradingSystem, string> = {
  PERCENTAGE: 'Percentage (%)',
  CGPA: 'CGPA',
  GRADE: 'Grade',
  OTHER: 'Other',
}

const TRAINING_MODE_DISPLAY_LABELS: Record<StudentTrainingMode, string> = {
  CLASSROOM: 'Classroom',
  ONLINE: 'Online',
  HYBRID: 'Hybrid',
}

const ENROLLMENT_STATUS_DISPLAY_LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  COMPLETED: 'Completed',
  DROPPED: 'Dropped',
}

const BATCH_STATUS_DISPLAY_LABELS: Record<string, string> = {
  UPCOMING: 'Upcoming',
  ONGOING: 'Ongoing',
  COMPLETED: 'Completed',
}

const EXPERIENCE_TYPE_DISPLAY_LABELS: Record<StudentExperienceType, string> = {
  FRESHER: 'Fresher',
  EXPERIENCED: 'Experienced',
}

const CTC_FREQUENCY_DISPLAY_LABELS: Record<StudentCtcFrequency, string> = {
  ANNUAL: 'Per Year',
  MONTHLY: 'Per Month',
}

const AVAILABILITY_STATUS_DISPLAY_LABELS: Record<StudentAvailabilityStatus, string> = {
  IMMEDIATE: 'Immediate',
  SERVING_NOTICE: 'Serving Notice Period',
  AVAILABLE_FROM_DATE: 'Available From Date',
  NOT_LOOKING: 'Not Actively Looking',
}

const SKILL_PROFICIENCY_DISPLAY_LABELS: Record<StudentSkillProficiency, string> = {
  BEGINNER: 'Beginner',
  INTERMEDIATE: 'Intermediate',
  ADVANCED: 'Advanced',
  EXPERT: 'Expert',
}

export const STUDENT_STATUS_DISPLAY_LABELS: Record<string, string> = {
  ENQUIRY: 'Enquiry',
  ENROLLED: 'Enrolled',
  IN_TRAINING: 'In Training',
  TRAINED: 'Trained',
  PLACED: 'Placed',
  DROPPED: 'Dropped',
}

export interface StudentProfileCourseSummary {
  id: string
  code: string
  name: string
  description?: string | null
  durationWeeks?: number
  fee?: string | null
}

export interface StudentProfileBatchSummary {
  id: string
  name: string
  startDate: Date | string
  endDate?: Date | string | null
  capacity?: number
  status: string
  course?: StudentProfileCourseSummary | null
}

export interface StudentProfileEnrollmentItem extends CompletionEnrollmentItem {
  id: string
  batchId: string
  status: string
  trainingMode?: string | null
  enrolledAt?: Date | string | null
  batch?: StudentProfileBatchSummary | null
}

export interface StudentProfileEducationItem extends CompletionEducationItem {
  id?: string
  level: string
  degreeName?: string | null
  specialization?: string | null
  institution?: string | null
  boardOrUniversity?: string | null
  startYear?: number | null
  passingYear?: number | null
  academicStatus?: string | null
  gradingSystem?: string | null
  scoreValue?: string | number | null
  maxScale?: string | number | null
  activeBacklogs?: number | null
  remarks?: string | null
  sortOrder?: number
  updatedAt?: Date | string
}

export interface StudentProfileCareerPreference extends CompletionCareerPreference {
  id?: string
  experienceType?: string | null
  totalExperienceYears?: string | number | null
  previousCompany?: string | null
  previousDesignation?: string | null
  currentCtcAmount?: string | null
  currentCtcFrequency?: string | null
  expectedCtcAmount?: string | null
  expectedCtcFrequency?: string | null
  preferredJobRoles?: ReadonlyArray<string> | null
  preferredLocations?: ReadonlyArray<string> | null
  willingToRelocate?: boolean | null
  availabilityStatus?: string | null
  noticePeriodDays?: number | null
  remarks?: string | null
}

export interface StudentProfileSkillItem extends CompletionSkillItem {
  id?: string
  name: string
  normalizedName?: string
  category?: string | null
  proficiencyLevel?: string | null
  duration?: string | null
  updatedAt?: Date | string
}

export interface StudentProfileCertificationItem {
  id?: string
  name: string
  provider?: string | null
  completionDate?: Date | string | null
  credentialId?: string | null
  remarks?: string | null
  updatedAt?: Date | string
}

export interface StudentProfileDocumentItem {
  id: string
  ownerType: string
  ownerId: string
  type: string
  expiryDate?: Date | string | null
  fileName: string | null
  mime: string
  size: number
  uploadedBy?: string | null
  createdAt: Date | string
  updatedAt?: Date | string
}

export interface StudentProfileResumeAvailability {
  hasResume: boolean
  resumeCount: number
  placementReady?: boolean
  status?: 'READY' | 'PENDING_RESUME'
  latestResume?: {
    id: string
    fileName: string | null
    mime: string
    size: number
    createdAt: string
  } | null
  reason?: string | null
}

export interface StudentProfileDetail {
  id: string
  companyId: string
  code: string
  name: string
  dateOfBirth: string | null
  gender: string | null
  registrationDate: string | null
  registrationSource: string | null
  registrationSourceOther: string | null
  internalRemarks?: string | null
  email: string | null
  phone: string | null
  alternatePhone: string | null
  addressLine1: string | null
  addressLine2: string | null
  city: string | null
  district: string | null
  state: string | null
  postalCode: string | null
  country: string | null
  emergencyContactName: string | null
  emergencyContactRelation: string | null
  emergencyContactPhone: string | null
  qualification: string | null
  intendedCourseId: string | null
  intendedCourse?: { id: string; code: string; name: string } | null
  intendedTrainingMode?: string | null
  languagesKnown?: ReadonlyArray<string> | null
  linkedinUrl?: string | null
  githubUrl?: string | null
  portfolioUrl?: string | null
  status: string
  updatedAt?: Date | string
  archivedAt: Date | string | null
  archivedBy?: { id: string; name: string; email?: string | null } | null
  enrollments?: StudentProfileEnrollmentItem[] | null
  educations?: StudentProfileEducationItem[] | null
  careerPreference?: StudentProfileCareerPreference | null
  skills?: StudentProfileSkillItem[] | null
  certifications?: StudentProfileCertificationItem[] | null
  documents?: StudentProfileDocumentItem[] | null
  resumeAvailability?: StudentProfileResumeAvailability | null
}

/**
 * Resolves and validates the active Student Profile horizontal tab from URL query params.
 * Falls back cleanly to 'overview' when absent or invalid.
 */
export function resolveStudentProfileTab(
  rawTab: string | string[] | null | undefined
): StudentProfileTabId {
  const candidate = Array.isArray(rawTab) ? rawTab[0] : rawTab
  if (!candidate) return 'overview'
  const normalized = candidate.trim().toLowerCase()
  if (VALID_STUDENT_PROFILE_TABS.has(normalized)) {
    return normalized as StudentProfileTabId
  }
  return 'overview'
}

/**
 * Builds the updated search string (`?returnTo=...&tab=...`) preserving existing params
 * such as `returnTo` while keeping the selected tab restorable on refresh.
 */
export function buildStudentProfileSearch(
  currentSearch: string,
  tab: StudentProfileTabId
): string {
  const params = new URLSearchParams(currentSearch.startsWith('?') ? currentSearch.slice(1) : currentSearch)
  if (tab === 'overview') {
    params.delete('tab')
  } else {
    params.set('tab', tab)
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

/**
 * Validates and normalizes the return link back to the student directory.
 * Prevents open redirects and ignores non-directory paths.
 */
export function resolveSafeStudentsReturnHref(
  rawReturnTo: string | string[] | null | undefined
): string {
  const candidate = Array.isArray(rawReturnTo) ? rawReturnTo[0] : rawReturnTo
  if (!candidate) return '/institute/students'
  const trimmed = candidate.trim()
  if (
    !trimmed.startsWith('/institute/students') ||
    trimmed.startsWith('//') ||
    trimmed.includes('://') ||
    trimmed.includes('\\')
  ) {
    return '/institute/students'
  }
  return trimmed
}

/**
 * Builds the dedicated student profile URL while preserving safe directory state.
 */
export function buildStudentProfileHref(studentId: string, returnHref?: string): string {
  const base = `/institute/students/${encodeURIComponent(studentId)}`
  const safeReturn = resolveSafeStudentsReturnHref(returnHref)
  if (safeReturn === '/institute/students') return base
  return `${base}?returnTo=${encodeURIComponent(safeReturn)}`
}

export function formatStudentCalendarDate(
  value: Date | string | null | undefined
): string {
  if (!value) return '—'
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '—' : fmtDate(value)
  }
  const trimmed = String(value).trim()
  if (!trimmed) return '—'
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return fmtDate(new Date(`${trimmed}T00:00:00.000Z`), 'UTC')
  }
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return '—'
  return fmtDate(parsed)
}

export function formatStudentGender(gender: string | null | undefined): string {
  if (!gender) return '—'
  return GENDER_DISPLAY_LABELS[gender as StudentGender] ?? gender.replaceAll('_', ' ')
}

export function formatStudentStatus(status: string | null | undefined): string {
  if (!status) return '—'
  return STUDENT_STATUS_DISPLAY_LABELS[status] ?? status.replaceAll('_', ' ')
}

export function formatStudentRegistrationSource(
  source: string | null | undefined,
  other: string | null | undefined
): string {
  if (!source) return '—'
  const base =
    REGISTRATION_SOURCE_DISPLAY_LABELS[source as StudentRegistrationSource] ??
    source.replaceAll('_', ' ')
  if (source === 'OTHER' && other?.trim()) {
    return `${base} — ${other.trim()}`
  }
  return base
}

export function formatStudentAddressLines(
  student: Pick<
    StudentProfileDetail,
    | 'addressLine1'
    | 'addressLine2'
    | 'city'
    | 'district'
    | 'state'
    | 'postalCode'
    | 'country'
  >
): string[] | null {
  const street = [student.addressLine1, student.addressLine2]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v))
    .join(', ')

  const regionParts = [student.city, student.district, student.state]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v))

  const postal = student.postalCode?.trim()
  const country = student.country?.trim()

  const region = [
    regionParts.join(', '),
    postal ? (regionParts.length > 0 ? `- ${postal}` : postal) : '',
  ]
    .filter(Boolean)
    .join(' ')

  const lines = [street, region, country].filter((line): line is string => Boolean(line))
  return lines.length > 0 ? lines : null
}

export function formatStudentEmergencyContact(
  student: Pick<
    StudentProfileDetail,
    'emergencyContactName' | 'emergencyContactRelation' | 'emergencyContactPhone'
  >
): { primary: string | null; phone: string | null } {
  const name = student.emergencyContactName?.trim() || ''
  const relation = student.emergencyContactRelation?.trim() || ''
  const phone = student.emergencyContactPhone?.trim() || null

  let primary: string | null = null
  if (name && relation) {
    primary = `${name} (${relation})`
  } else if (name) {
    primary = name
  } else if (relation) {
    primary = relation
  }

  return { primary, phone }
}

export function computeStudentCompletionFromProfile(
  student: StudentProfileDetail
): StudentProfileCompletionResult {
  return calculateStudentProfileCompletion({
    code: student.code,
    name: student.name,
    dateOfBirth: student.dateOfBirth,
    gender: student.gender,
    phone: student.phone,
    email: student.email,
    addressLine1: student.addressLine1,
    city: student.city,
    intendedCourseId: student.intendedCourseId,
    educations: student.educations,
    enrollments: student.enrollments,
    careerPreference: student.careerPreference,
    skills: student.skills,
    hasResume: student.resumeAvailability?.hasResume ?? false,
  })
}

export function formatEducationLevel(level: string | null | undefined): string {
  if (!level) return '—'
  return EDUCATION_LEVEL_DISPLAY_LABELS[level as StudentEducationLevel] ?? level.replaceAll('_', ' ')
}

export function formatAcademicStatus(status: string | null | undefined): string {
  if (!status) return '—'
  return ACADEMIC_STATUS_DISPLAY_LABELS[status as StudentAcademicStatus] ?? status.replaceAll('_', ' ')
}

export function formatGradingSystem(system: string | null | undefined): string {
  if (!system) return '—'
  return GRADING_SYSTEM_DISPLAY_LABELS[system as StudentGradingSystem] ?? system.replaceAll('_', ' ')
}

export function formatEducationScore(
  edu: Pick<StudentProfileEducationItem, 'gradingSystem' | 'scoreValue' | 'maxScale'>
): string {
  const rawScore = edu.scoreValue !== null && edu.scoreValue !== undefined ? String(edu.scoreValue).trim() : ''
  if (!rawScore) return '—'
  const rawMax = edu.maxScale !== null && edu.maxScale !== undefined ? String(edu.maxScale).trim() : ''

  if (edu.gradingSystem === 'PERCENTAGE') {
    return `${rawScore}%`
  }
  if (edu.gradingSystem === 'CGPA') {
    return rawMax ? `CGPA ${rawScore} / ${rawMax}` : `CGPA ${rawScore}`
  }
  return rawMax ? `${rawScore} / ${rawMax}` : rawScore
}

export function formatEducationPeriod(
  startYear: number | null | undefined,
  passingYear: number | null | undefined
): string {
  if (startYear && passingYear) return `${startYear} - ${passingYear}`
  if (passingYear) return `Passing year ${passingYear}`
  if (startYear) return `Started ${startYear}`
  return '—'
}

export function formatTrainingMode(mode: string | null | undefined): string {
  if (!mode) return '—'
  return TRAINING_MODE_DISPLAY_LABELS[mode as StudentTrainingMode] ?? mode.replaceAll('_', ' ')
}

export function formatEnrollmentStatus(status: string | null | undefined): string {
  if (!status) return '—'
  return ENROLLMENT_STATUS_DISPLAY_LABELS[status] ?? status.replaceAll('_', ' ')
}

export function formatBatchStatus(status: string | null | undefined): string {
  if (!status) return '—'
  return BATCH_STATUS_DISPLAY_LABELS[status] ?? status.replaceAll('_', ' ')
}

export function formatExperienceType(type: string | null | undefined): string {
  if (!type) return '—'
  return EXPERIENCE_TYPE_DISPLAY_LABELS[type as StudentExperienceType] ?? type.replaceAll('_', ' ')
}

export function formatAvailabilityStatus(status: string | null | undefined): string {
  if (!status) return '—'
  return AVAILABILITY_STATUS_DISPLAY_LABELS[status as StudentAvailabilityStatus] ?? status.replaceAll('_', ' ')
}

export function formatCtcSummary(
  amount: string | null | undefined,
  frequency: string | null | undefined
): string {
  if (!amount || !String(amount).trim()) return '—'
  const formatted = fmtMoney(amount)
  if (formatted === '—') return '—'
  const freqLabel = frequency
    ? CTC_FREQUENCY_DISPLAY_LABELS[frequency as StudentCtcFrequency] ?? frequency.replaceAll('_', ' ')
    : null
  return freqLabel ? `${formatted} (${freqLabel})` : formatted
}

export function formatSkillProficiency(level: string | null | undefined): string {
  if (!level) return '—'
  return SKILL_PROFICIENCY_DISPLAY_LABELS[level as StudentSkillProficiency] ?? level.replaceAll('_', ' ')
}

/**
 * Validates that a stored external profile link uses http or https before rendering an anchor.
 */
export function toIsoTimestamp(
  value: Date | string | null | undefined
): string | undefined {
  if (!value) return undefined
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString()
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

export function resolveSafeExternalHttpUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}
