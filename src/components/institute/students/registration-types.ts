import {
  STUDENT_ACADEMIC_STATUSES,
  STUDENT_AVAILABILITY_STATUSES,
  STUDENT_CTC_FREQUENCIES,
  STUDENT_EDUCATION_LEVELS,
  STUDENT_EXPERIENCE_TYPES,
  STUDENT_GENDERS,
  STUDENT_GRADING_SYSTEMS,
  STUDENT_REGISTRATION_SOURCES,
  STUDENT_SKILL_PROFICIENCIES,
  STUDENT_STATUSES,
  STUDENT_TRAINING_MODES,
  todayISO,
  type StudentAcademicStatus,
  type StudentAvailabilityStatus,
  type StudentCtcFrequency,
  type StudentDraftStep,
  type StudentEducationLevel,
  type StudentExperienceType,
  type StudentGender,
  type StudentGradingSystem,
  type StudentRegistrationSource,
  type StudentSkillProficiency,
  type StudentTrainingMode,
} from '@/lib/constants'
import {
  normalizeSkillName,
  studentDraftPayloadSchema,
  studentFinalSubmitSchema,
  type StudentDraftPayloadInput,
} from '@/lib/institute/student-validation'

export type RegistrationStepId = StudentDraftStep | 'REVIEW'

export interface RegistrationStepMeta {
  id: RegistrationStepId
  number: string
  title: string
  shortTitle: string
  apiStep: StudentDraftStep
}

export const REGISTRATION_STEPS: readonly RegistrationStepMeta[] = [
  { id: 'PERSONAL', number: '01', title: 'Personal Details', shortTitle: 'Personal', apiStep: 'PERSONAL' },
  { id: 'CONTACT', number: '02', title: 'Contact & Address', shortTitle: 'Contact', apiStep: 'CONTACT' },
  { id: 'EDUCATION', number: '03', title: 'Education', shortTitle: 'Education', apiStep: 'EDUCATION' },
  { id: 'TRAINING', number: '04', title: 'Training', shortTitle: 'Training', apiStep: 'TRAINING' },
  { id: 'CAREER', number: '05', title: 'Career Preferences', shortTitle: 'Career', apiStep: 'CAREER' },
  { id: 'SKILLS', number: '06', title: 'Technical Skills', shortTitle: 'Skills', apiStep: 'SKILLS' },
  { id: 'DOCUMENTS', number: '07', title: 'Documents', shortTitle: 'Documents', apiStep: 'DOCUMENTS' },
  { id: 'REVIEW', number: '08', title: 'Review & Submit', shortTitle: 'Review', apiStep: 'DOCUMENTS' },
] as const

export const GENDER_LABELS: Record<StudentGender, string> = {
  FEMALE: 'Female',
  MALE: 'Male',
  NON_BINARY: 'Non-binary',
  PREFER_NOT_TO_SAY: 'Prefer not to say',
}

export const REGISTRATION_SOURCE_LABELS: Record<StudentRegistrationSource, string> = {
  WALK_IN: 'Walk-in',
  REFERRAL: 'Referral',
  COLLEGE: 'College',
  SOCIAL_MEDIA: 'Social Media',
  WEBSITE: 'Website',
  PLACEMENT_DRIVE: 'Placement Drive',
  OTHER: 'Other',
}

export const EDUCATION_LEVEL_LABELS: Record<StudentEducationLevel, string> = {
  SSLC: 'SSLC / 10th',
  HSC: 'HSC / 12th',
  DIPLOMA: 'Diploma',
  UG: 'Undergraduate (UG)',
  PG: 'Postgraduate (PG)',
  OTHER: 'Other',
}

export const ACADEMIC_STATUS_LABELS: Record<StudentAcademicStatus, string> = {
  COMPLETED: 'Completed',
  PURSUING: 'Pursuing',
  DISCONTINUED: 'Discontinued',
}

export const GRADING_SYSTEM_LABELS: Record<StudentGradingSystem, string> = {
  PERCENTAGE: 'Percentage (%)',
  CGPA: 'CGPA',
  GRADE: 'Grade',
  OTHER: 'Other',
}

export const TRAINING_MODE_LABELS: Record<StudentTrainingMode, string> = {
  CLASSROOM: 'Classroom',
  ONLINE: 'Online',
  HYBRID: 'Hybrid',
}

export const STUDENT_STATUS_LABELS: Record<string, string> = {
  ENQUIRY: 'Enquiry',
  ENROLLED: 'Enrolled',
  IN_TRAINING: 'In Training',
  TRAINED: 'Trained',
  PLACED: 'Placed',
  DROPPED: 'Dropped',
}

export const EXPERIENCE_TYPE_LABELS: Record<StudentExperienceType, string> = {
  FRESHER: 'Fresher',
  EXPERIENCED: 'Experienced',
}

export const CTC_FREQUENCY_LABELS: Record<StudentCtcFrequency, string> = {
  ANNUAL: 'Per Year (Annual)',
  MONTHLY: 'Per Month (Monthly)',
}

export const AVAILABILITY_LABELS: Record<StudentAvailabilityStatus, string> = {
  IMMEDIATE: 'Immediate',
  SERVING_NOTICE: 'Serving Notice Period',
  AVAILABLE_FROM_DATE: 'Available From Date',
  NOT_LOOKING: 'Not Actively Looking',
}

export const SKILL_PROFICIENCY_LABELS: Record<StudentSkillProficiency, string> = {
  BEGINNER: 'Beginner',
  INTERMEDIATE: 'Intermediate',
  ADVANCED: 'Advanced',
  EXPERT: 'Expert',
}

export interface InstituteCompanyOption {
  id: string
  code: string
  name: string
}

export interface CourseOption {
  id: string
  companyId: string
  code: string
  name: string
  durationWeeks: number
  fee: string
}

export interface BatchOption {
  id: string
  companyId: string
  courseId: string
  name: string
  startDate: string
  endDate: string | null
  capacity: number
  status: string
  courseName: string
  courseCode: string
}

export interface DraftDocumentItem {
  id: string
  ownerType: string
  ownerId: string
  type: string
  expiryDate: string | null
  fileName: string | null
  mime: string
  size: number
  uploadedBy: string | null
  createdAt: string
  updatedAt: string
}

export interface EducationFormItem {
  clientKey: string
  id?: string | null
  level: StudentEducationLevel
  degreeName: string
  specialization: string
  institution: string
  boardOrUniversity: string
  startYear: string
  passingYear: string
  academicStatus: StudentAcademicStatus | ''
  gradingSystem: StudentGradingSystem | ''
  scoreValue: string
  maxScale: string
  activeBacklogs: string
  remarks: string
}

export interface SkillFormItem {
  clientKey: string
  id?: string | null
  name: string
  category: string
  proficiencyLevel: StudentSkillProficiency | ''
  duration: string
}

export interface CertificationFormItem {
  clientKey: string
  id?: string | null
  name: string
  provider: string
  completionDate: string
  credentialId: string
  remarks: string
}

export interface CareerPreferenceFormState {
  experienceType: StudentExperienceType
  totalExperienceYears: string
  previousCompany: string
  previousDesignation: string
  currentCtcAmount: string
  currentCtcFrequency: StudentCtcFrequency
  expectedCtcAmount: string
  expectedCtcFrequency: StudentCtcFrequency
  preferredJobRoles: string[]
  preferredLocations: string[]
  willingToRelocate: 'YES' | 'NO' | 'UNSPECIFIED'
  availabilityStatus: StudentAvailabilityStatus | ''
  noticePeriodDays: string
  remarks: string
}

export interface StudentRegistrationFormState {
  companyId: string
  code: string
  name: string
  phone: string
  dateOfBirth: string
  gender: StudentGender | ''
  registrationDate: string
  registrationSource: StudentRegistrationSource | ''
  registrationSourceOther: string
  internalRemarks: string

  alternatePhone: string
  email: string
  addressLine1: string
  addressLine2: string
  city: string
  district: string
  state: string
  postalCode: string
  country: string
  emergencyContactName: string
  emergencyContactRelation: string
  emergencyContactPhone: string

  educations: EducationFormItem[]

  courseId: string
  batchId: string
  enrolledAt: string
  trainingMode: StudentTrainingMode | ''
  status: string

  careerPreference: CareerPreferenceFormState

  skills: SkillFormItem[]
  certifications: CertificationFormItem[]
  languagesKnown: string[]
  linkedinUrl: string
  githubUrl: string
  portfolioUrl: string
}

export type FieldErrorMap = Record<string, string>

export interface SubmittedStudentConfirmation {
  draftId: string
  student: {
    id: string
    code: string
    name: string
    phone: string | null
    email: string | null
    status: string
    hasResume: boolean
  }
}

export function createClientKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `k_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

export function createEmptyEducationItem(
  level: StudentEducationLevel = 'UG'
): EducationFormItem {
  return {
    clientKey: createClientKey(),
    level,
    degreeName: '',
    specialization: '',
    institution: '',
    boardOrUniversity: '',
    startYear: '',
    passingYear: '',
    academicStatus: '',
    gradingSystem: '',
    scoreValue: '',
    maxScale: '',
    activeBacklogs: '',
    remarks: '',
  }
}

export function createEmptySkillItem(): SkillFormItem {
  return {
    clientKey: createClientKey(),
    name: '',
    category: '',
    proficiencyLevel: '',
    duration: '',
  }
}

export function createEmptyCertificationItem(): CertificationFormItem {
  return {
    clientKey: createClientKey(),
    name: '',
    provider: '',
    completionDate: '',
    credentialId: '',
    remarks: '',
  }
}

export function createDefaultFormState(
  defaultCompanyId: string,
  defaultRegistrationDate: string = todayISO()
): StudentRegistrationFormState {
  return {
    companyId: defaultCompanyId,
    code: '',
    name: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    registrationDate: defaultRegistrationDate,
    registrationSource: '',
    registrationSourceOther: '',
    internalRemarks: '',

    alternatePhone: '',
    email: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    district: '',
    state: '',
    postalCode: '',
    country: 'India',
    emergencyContactName: '',
    emergencyContactRelation: '',
    emergencyContactPhone: '',

    educations: [],

    courseId: '',
    batchId: '',
    enrolledAt: '',
    trainingMode: '',
    status: 'ENQUIRY',

    careerPreference: {
      experienceType: 'FRESHER',
      totalExperienceYears: '',
      previousCompany: '',
      previousDesignation: '',
      currentCtcAmount: '',
      currentCtcFrequency: 'ANNUAL',
      expectedCtcAmount: '',
      expectedCtcFrequency: 'ANNUAL',
      preferredJobRoles: [],
      preferredLocations: [],
      willingToRelocate: 'UNSPECIFIED',
      availabilityStatus: '',
      noticePeriodDays: '',
      remarks: '',
    },

    skills: [],
    certifications: [],
    languagesKnown: [],
    linkedinUrl: '',
    githubUrl: '',
    portfolioUrl: '',
  }
}

function asStr(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''
}

function asEnum<T extends string>(value: unknown, allowed: readonly T[]): T | '' {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : ''
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
}

export function mapDraftPayloadToFormState(
  rawPayload: unknown,
  companyId: string
): StudentRegistrationFormState {
  const defaults = createDefaultFormState(companyId)
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return defaults
  }
  const p = rawPayload as Record<string, unknown>

  const rawEdu = Array.isArray(p.educations) ? p.educations : []
  const educations: EducationFormItem[] = rawEdu
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      clientKey: createClientKey(),
      id: typeof item.id === 'string' ? item.id : null,
      level: asEnum(item.level, STUDENT_EDUCATION_LEVELS) || 'UG',
      degreeName: asStr(item.degreeName),
      specialization: asStr(item.specialization),
      institution: asStr(item.institution),
      boardOrUniversity: asStr(item.boardOrUniversity),
      startYear: item.startYear != null ? String(item.startYear) : '',
      passingYear: item.passingYear != null ? String(item.passingYear) : '',
      academicStatus: asEnum(item.academicStatus, STUDENT_ACADEMIC_STATUSES),
      gradingSystem: asEnum(item.gradingSystem, STUDENT_GRADING_SYSTEMS),
      scoreValue: asStr(item.scoreValue),
      maxScale: asStr(item.maxScale),
      activeBacklogs: item.activeBacklogs != null ? String(item.activeBacklogs) : '',
      remarks: asStr(item.remarks),
    }))

  const rawSkills = Array.isArray(p.skills) ? p.skills : []
  const skills: SkillFormItem[] = rawSkills
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      clientKey: createClientKey(),
      id: typeof item.id === 'string' ? item.id : null,
      name: asStr(item.name),
      category: asStr(item.category),
      proficiencyLevel: asEnum(item.proficiencyLevel, STUDENT_SKILL_PROFICIENCIES),
      duration: asStr(item.duration),
    }))

  const rawCerts = Array.isArray(p.certifications) ? p.certifications : []
  const certifications: CertificationFormItem[] = rawCerts
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      clientKey: createClientKey(),
      id: typeof item.id === 'string' ? item.id : null,
      name: asStr(item.name),
      provider: asStr(item.provider),
      completionDate: asStr(item.completionDate),
      credentialId: asStr(item.credentialId),
      remarks: asStr(item.remarks),
    }))

  const cp =
    p.careerPreference && typeof p.careerPreference === 'object' && !Array.isArray(p.careerPreference)
      ? (p.careerPreference as Record<string, unknown>)
      : null

  return {
    companyId,
    code: asStr(p.code),
    name: asStr(p.name),
    phone: asStr(p.phone),
    dateOfBirth: asStr(p.dateOfBirth),
    gender: asEnum(p.gender, STUDENT_GENDERS),
    registrationDate: asStr(p.registrationDate) || defaults.registrationDate,
    registrationSource: asEnum(p.registrationSource, STUDENT_REGISTRATION_SOURCES),
    registrationSourceOther: asStr(p.registrationSourceOther),
    internalRemarks: asStr(p.internalRemarks),

    alternatePhone: asStr(p.alternatePhone),
    email: asStr(p.email),
    addressLine1: asStr(p.addressLine1),
    addressLine2: asStr(p.addressLine2),
    city: asStr(p.city),
    district: asStr(p.district),
    state: asStr(p.state),
    postalCode: asStr(p.postalCode),
    country: asStr(p.country) || defaults.country,
    emergencyContactName: asStr(p.emergencyContactName),
    emergencyContactRelation: asStr(p.emergencyContactRelation),
    emergencyContactPhone: asStr(p.emergencyContactPhone),

    educations,

    courseId: asStr(p.courseId),
    batchId: asStr(p.batchId),
    enrolledAt: asStr(p.enrolledAt),
    trainingMode: asEnum(p.trainingMode, STUDENT_TRAINING_MODES),
    status: asEnum(p.status, STUDENT_STATUSES) || 'ENQUIRY',

    careerPreference: {
      experienceType: asEnum(cp?.experienceType, STUDENT_EXPERIENCE_TYPES) || 'FRESHER',
      totalExperienceYears: asStr(cp?.totalExperienceYears),
      previousCompany: asStr(cp?.previousCompany),
      previousDesignation: asStr(cp?.previousDesignation),
      currentCtcAmount: asStr(cp?.currentCtcAmount),
      currentCtcFrequency: asEnum(cp?.currentCtcFrequency, STUDENT_CTC_FREQUENCIES) || 'ANNUAL',
      expectedCtcAmount: asStr(cp?.expectedCtcAmount),
      expectedCtcFrequency: asEnum(cp?.expectedCtcFrequency, STUDENT_CTC_FREQUENCIES) || 'ANNUAL',
      preferredJobRoles: asStringArray(cp?.preferredJobRoles),
      preferredLocations: asStringArray(cp?.preferredLocations),
      willingToRelocate:
        cp?.willingToRelocate === true
          ? 'YES'
          : cp?.willingToRelocate === false
            ? 'NO'
            : 'UNSPECIFIED',
      availabilityStatus: asEnum(cp?.availabilityStatus, STUDENT_AVAILABILITY_STATUSES),
      noticePeriodDays: cp?.noticePeriodDays != null ? String(cp.noticePeriodDays) : '',
      remarks: asStr(cp?.remarks),
    },

    skills,
    certifications,
    languagesKnown: asStringArray(p.languagesKnown),
    linkedinUrl: asStr(p.linkedinUrl),
    githubUrl: asStr(p.githubUrl),
    portfolioUrl: asStr(p.portfolioUrl),
  }
}

export function hasCareerPreferenceInput(cp: CareerPreferenceFormState): boolean {
  return Boolean(
    cp.experienceType === 'EXPERIENCED' ||
      cp.expectedCtcAmount.trim() ||
      cp.preferredJobRoles.length > 0 ||
      cp.preferredLocations.length > 0 ||
      cp.willingToRelocate !== 'UNSPECIFIED' ||
      cp.availabilityStatus ||
      cp.noticePeriodDays.trim() ||
      cp.remarks.trim()
  )
}

export function buildApiPayloadFromFormState(
  state: StudentRegistrationFormState
): Record<string, unknown> {
  const cp = state.careerPreference
  const isExperienced = cp.experienceType === 'EXPERIENCED'

  const careerPreferencePayload = hasCareerPreferenceInput(cp)
    ? {
        experienceType: cp.experienceType,
        totalExperienceYears: isExperienced ? cp.totalExperienceYears.trim() || null : null,
        previousCompany: isExperienced ? cp.previousCompany.trim() || null : null,
        previousDesignation: isExperienced ? cp.previousDesignation.trim() || null : null,
        currentCtcAmount: isExperienced ? cp.currentCtcAmount.trim() || null : null,
        currentCtcFrequency:
          isExperienced && cp.currentCtcAmount.trim() ? cp.currentCtcFrequency : null,
        expectedCtcAmount: cp.expectedCtcAmount.trim() || null,
        expectedCtcFrequency: cp.expectedCtcAmount.trim() ? cp.expectedCtcFrequency : null,
        preferredJobRoles: cp.preferredJobRoles,
        preferredLocations: cp.preferredLocations,
        willingToRelocate:
          cp.willingToRelocate === 'YES'
            ? true
            : cp.willingToRelocate === 'NO'
              ? false
              : null,
        availabilityStatus: cp.availabilityStatus || null,
        noticePeriodDays: cp.noticePeriodDays.trim() ? Number(cp.noticePeriodDays.trim()) : null,
        remarks: cp.remarks.trim() || null,
      }
    : null

  const educationsPayload = state.educations.map((edu, index) => ({
    level: edu.level,
    degreeName: edu.degreeName.trim() || null,
    specialization: edu.specialization.trim() || null,
    institution: edu.institution.trim() || null,
    boardOrUniversity: edu.boardOrUniversity.trim() || null,
    startYear: edu.startYear.trim() ? Number(edu.startYear.trim()) : null,
    passingYear: edu.passingYear.trim() ? Number(edu.passingYear.trim()) : null,
    academicStatus: edu.academicStatus || null,
    gradingSystem: edu.gradingSystem || null,
    scoreValue: edu.scoreValue.trim() || null,
    maxScale:
      edu.gradingSystem === 'PERCENTAGE'
        ? edu.scoreValue.trim()
          ? '100'
          : null
        : edu.maxScale.trim() || null,
    activeBacklogs: edu.activeBacklogs.trim() ? Number(edu.activeBacklogs.trim()) : null,
    remarks: edu.remarks.trim() || null,
    sortOrder: index,
  }))

  const skillsPayload = state.skills
    .filter((s) => s.name.trim().length > 0)
    .map((s) => ({
      name: s.name.trim(),
      category: s.category.trim() || null,
      proficiencyLevel: s.proficiencyLevel || null,
      duration: s.duration.trim() || null,
    }))

  const certificationsPayload = state.certifications
    .filter((c) => c.name.trim().length > 0)
    .map((c) => ({
      name: c.name.trim(),
      provider: c.provider.trim() || null,
      completionDate: c.completionDate.trim() || null,
      credentialId: c.credentialId.trim() || null,
      remarks: c.remarks.trim() || null,
    }))

  return {
    code: state.code.trim() || null,
    name: state.name.trim() || null,
    phone: state.phone.trim() || null,
    dateOfBirth: state.dateOfBirth.trim() || null,
    gender: state.gender || null,
    registrationDate: state.registrationDate.trim() || null,
    registrationSource: state.registrationSource || null,
    registrationSourceOther:
      state.registrationSource === 'OTHER' ? state.registrationSourceOther.trim() || null : null,
    internalRemarks: state.internalRemarks.trim() || null,

    alternatePhone: state.alternatePhone.trim() || null,
    email: state.email.trim() || null,
    addressLine1: state.addressLine1.trim() || null,
    addressLine2: state.addressLine2.trim() || null,
    city: state.city.trim() || null,
    district: state.district.trim() || null,
    state: state.state.trim() || null,
    postalCode: state.postalCode.trim() || null,
    country: state.country.trim() || null,
    emergencyContactName: state.emergencyContactName.trim() || null,
    emergencyContactRelation: state.emergencyContactRelation.trim() || null,
    emergencyContactPhone: state.emergencyContactPhone.trim() || null,

    courseId: state.courseId || null,
    batchId: state.batchId || null,
    enrolledAt: state.batchId && state.enrolledAt.trim() ? state.enrolledAt.trim() : null,
    trainingMode: state.trainingMode || null,
    status: state.status || 'ENQUIRY',

    educations: educationsPayload,
    careerPreference: careerPreferencePayload,
    skills: skillsPayload,
    certifications: certificationsPayload,
    languagesKnown: state.languagesKnown,
    linkedinUrl: state.linkedinUrl.trim() || null,
    githubUrl: state.githubUrl.trim() || null,
    portfolioUrl: state.portfolioUrl.trim() || null,
  }
}

export function hasMeaningfulDraftContent(state: StudentRegistrationFormState): boolean {
  return Boolean(
    state.code.trim() ||
      state.name.trim() ||
      state.phone.trim() ||
      state.dateOfBirth.trim() ||
      state.gender ||
      state.registrationSource ||
      state.internalRemarks.trim() ||
      state.alternatePhone.trim() ||
      state.email.trim() ||
      state.addressLine1.trim() ||
      state.addressLine2.trim() ||
      state.city.trim() ||
      state.district.trim() ||
      state.state.trim() ||
      state.postalCode.trim() ||
      state.emergencyContactName.trim() ||
      state.emergencyContactRelation.trim() ||
      state.emergencyContactPhone.trim() ||
      state.educations.length > 0 ||
      state.courseId ||
      state.batchId ||
      state.trainingMode ||
      hasCareerPreferenceInput(state.careerPreference) ||
      state.skills.some((s) => s.name.trim()) ||
      state.certifications.some((c) => c.name.trim()) ||
      state.languagesKnown.length > 0 ||
      state.linkedinUrl.trim() ||
      state.githubUrl.trim() ||
      state.portfolioUrl.trim()
  )
}

export function mapFieldToStep(field: string): RegistrationStepId {
  const root = field.split('.')[0]
  if (
    root === 'code' ||
    root === 'name' ||
    root === 'phone' ||
    root === 'dateOfBirth' ||
    root === 'gender' ||
    root === 'registrationDate' ||
    root === 'registrationSource' ||
    root === 'registrationSourceOther' ||
    root === 'internalRemarks'
  ) {
    return 'PERSONAL'
  }
  if (
    root === 'alternatePhone' ||
    root === 'email' ||
    root === 'addressLine1' ||
    root === 'addressLine2' ||
    root === 'city' ||
    root === 'district' ||
    root === 'state' ||
    root === 'postalCode' ||
    root === 'country' ||
    root === 'emergencyContactName' ||
    root === 'emergencyContactRelation' ||
    root === 'emergencyContactPhone'
  ) {
    return 'CONTACT'
  }
  if (root === 'educations') return 'EDUCATION'
  if (
    root === 'courseId' ||
    root === 'batchId' ||
    root === 'enrolledAt' ||
    root === 'trainingMode' ||
    root === 'status'
  ) {
    return 'TRAINING'
  }
  if (root === 'careerPreference') return 'CAREER'
  if (
    root === 'skills' ||
    root === 'certifications' ||
    root === 'languagesKnown' ||
    root === 'linkedinUrl' ||
    root === 'githubUrl' ||
    root === 'portfolioUrl'
  ) {
    return 'SKILLS'
  }
  return 'PERSONAL'
}

export function validateQuickRegistrationEssentials(
  state: StudentRegistrationFormState
): { valid: boolean; errors: FieldErrorMap } {
  const payload = buildApiPayloadFromFormState(state)
  const parsed = studentFinalSubmitSchema.safeParse(payload)
  if (parsed.success) {
    return { valid: true, errors: {} }
  }
  const errors: FieldErrorMap = {}
  for (const issue of parsed.error.issues) {
    const field = issue.path.join('.')
    if (
      field === 'code' ||
      field === 'name' ||
      field === 'phone' ||
      field === 'registrationSourceOther'
    ) {
      if (!errors[field]) errors[field] = issue.message
    }
  }
  const essentialValid =
    !errors.code && !errors.name && !errors.phone && !errors.registrationSourceOther
  return { valid: essentialValid, errors }
}

export function validateDraftPayloadClient(
  state: StudentRegistrationFormState
): { valid: boolean; data?: StudentDraftPayloadInput; errors: FieldErrorMap } {
  const payload = buildApiPayloadFromFormState(state)
  const parsed = studentDraftPayloadSchema.safeParse(payload)
  if (parsed.success) {
    return { valid: true, data: parsed.data, errors: {} }
  }
  const errors: FieldErrorMap = {}
  for (const issue of parsed.error.issues) {
    const field = issue.path.join('.') || 'body'
    if (!errors[field]) errors[field] = issue.message
  }
  return { valid: false, errors }
}

export function validateFinalSubmitClient(
  state: StudentRegistrationFormState
): {
  valid: boolean
  errors: FieldErrorMap
  firstStep: RegistrationStepId | null
  firstField: string | null
} {
  const payload = buildApiPayloadFromFormState(state)
  const parsed = studentFinalSubmitSchema.safeParse(payload)
  if (parsed.success) {
    return { valid: true, errors: {}, firstStep: null, firstField: null }
  }
  const errors: FieldErrorMap = {}
  let firstField: string | null = null
  for (const issue of parsed.error.issues) {
    const field = issue.path.join('.') || 'body'
    if (!firstField) firstField = field
    if (!errors[field]) errors[field] = issue.message
  }
  return {
    valid: false,
    errors,
    firstStep: firstField ? mapFieldToStep(firstField) : 'PERSONAL',
    firstField,
  }
}

export function getMissingMandatoryFields(
  state: StudentRegistrationFormState
): Array<{ field: string; label: string; step: RegistrationStepId }> {
  const missing: Array<{ field: string; label: string; step: RegistrationStepId }> = []
  if (!state.code.trim()) {
    missing.push({ field: 'code', label: 'Manual Student ID', step: 'PERSONAL' })
  }
  if (!state.name.trim()) {
    missing.push({ field: 'name', label: 'Full Name', step: 'PERSONAL' })
  }
  if (!state.phone.trim()) {
    missing.push({ field: 'phone', label: 'Primary Mobile Number', step: 'PERSONAL' })
  }
  if (state.registrationSource === 'OTHER' && !state.registrationSourceOther.trim()) {
    missing.push({
      field: 'registrationSourceOther',
      label: 'Registration Source Details',
      step: 'PERSONAL',
    })
  }
  return missing
}

export function isStepCompleted(
  stepId: RegistrationStepId,
  state: StudentRegistrationFormState,
  documents: ReadonlyArray<DraftDocumentItem>
): boolean {
  switch (stepId) {
    case 'PERSONAL':
      return Boolean(
        state.code.trim() &&
          state.name.trim() &&
          state.phone.trim() &&
          (state.registrationSource !== 'OTHER' || state.registrationSourceOther.trim())
      )
    case 'CONTACT':
      return Boolean(
        state.email.trim() ||
          state.alternatePhone.trim() ||
          state.addressLine1.trim() ||
          state.city.trim() ||
          state.emergencyContactName.trim()
      )
    case 'EDUCATION':
      return state.educations.length > 0
    case 'TRAINING':
      return Boolean(state.courseId || state.batchId || state.trainingMode)
    case 'CAREER':
      return hasCareerPreferenceInput(state.careerPreference)
    case 'SKILLS':
      return Boolean(
        state.skills.some((s) => s.name.trim()) ||
          state.certifications.some((c) => c.name.trim()) ||
          state.languagesKnown.length > 0 ||
          state.linkedinUrl.trim() ||
          state.githubUrl.trim() ||
          state.portfolioUrl.trim()
      )
    case 'DOCUMENTS':
      return documents.length > 0
    case 'REVIEW':
      return false
  }
}

export function hasDuplicateSkillName(
  skills: ReadonlyArray<SkillFormItem>,
  candidateName: string,
  excludeClientKey?: string
): boolean {
  const target = normalizeSkillName(candidateName)
  if (!target) return false
  return skills.some(
    (s) => s.clientKey !== excludeClientKey && normalizeSkillName(s.name) === target
  )
}
