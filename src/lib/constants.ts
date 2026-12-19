import { Prisma } from '@prisma/client'

// UniHR shared constants (SQLite has no enums)
export const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  COMPANY_ADMIN: 'COMPANY_ADMIN',
  HR: 'HR',
  MANAGER: 'MANAGER',
  EMPLOYEE: 'EMPLOYEE',
} as const
export type Role = (typeof ROLES)[keyof typeof ROLES]

export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  COMPANY_ADMIN: 'Company Admin',
  HR: 'HR',
  MANAGER: 'Manager',
  EMPLOYEE: 'Employee',
}

export const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'LEAVE', 'WFH', 'HOLIDAY', 'WEEK_OFF', 'LOP'] as const
export const ATTENDANCE_SOURCES = ['WEB', 'BIOMETRIC', 'MANUAL'] as const
export const LEAVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const
export const PAYROLL_STATUSES = ['DRAFT', 'LOCKED', 'PROCESSED', 'PAID'] as const
export const FULL_AND_FINAL_STATUSES = ['DRAFT', 'PREPARED', 'APPROVED', 'PAID'] as const
export type FullAndFinalStatus = (typeof FULL_AND_FINAL_STATUSES)[number]
export const FULL_AND_FINAL_LINE_TYPES = ['ADDITION', 'DEDUCTION'] as const
export type FullAndFinalLineType = (typeof FULL_AND_FINAL_LINE_TYPES)[number]
export const FULL_AND_FINAL_LINE_CATEGORIES = [
  'LEAVE_ENCASHMENT',
  'GRATUITY',
  'BONUS',
  'NOTICE_PERIOD_RECOVERY',
  'ASSET_RECOVERY',
  'LOAN_RECOVERY',
  'OTHER',
] as const
export type FullAndFinalLineCategory = (typeof FULL_AND_FINAL_LINE_CATEGORIES)[number]
export const REPORT_STATUSES = ['SUBMITTED', 'REVIEWED'] as const
export const JOB_STATUSES = ['OPEN', 'ON_HOLD', 'CLOSED'] as const
export const APP_STATUSES = ['NEW', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED'] as const
export const REVIEW_STATUSES = ['PENDING', 'COMPLETED'] as const
export const STUDENT_STATUSES = ['ENQUIRY', 'ENROLLED', 'IN_TRAINING', 'TRAINED', 'PLACED', 'DROPPED'] as const
export const STUDENT_GENDERS = ['FEMALE', 'MALE', 'NON_BINARY', 'PREFER_NOT_TO_SAY'] as const
export type StudentGender = (typeof STUDENT_GENDERS)[number]
export const STUDENT_REGISTRATION_SOURCES = [
  'WALK_IN',
  'REFERRAL',
  'COLLEGE',
  'SOCIAL_MEDIA',
  'WEBSITE',
  'PLACEMENT_DRIVE',
  'OTHER',
] as const
export type StudentRegistrationSource = (typeof STUDENT_REGISTRATION_SOURCES)[number]
export const STUDENT_EDUCATION_LEVELS = ['SSLC', 'HSC', 'DIPLOMA', 'UG', 'PG', 'OTHER'] as const
export type StudentEducationLevel = (typeof STUDENT_EDUCATION_LEVELS)[number]
export const STUDENT_ACADEMIC_STATUSES = ['COMPLETED', 'PURSUING', 'DISCONTINUED'] as const
export type StudentAcademicStatus = (typeof STUDENT_ACADEMIC_STATUSES)[number]
export const STUDENT_GRADING_SYSTEMS = ['PERCENTAGE', 'CGPA', 'GRADE', 'OTHER'] as const
export type StudentGradingSystem = (typeof STUDENT_GRADING_SYSTEMS)[number]
export const STUDENT_TRAINING_MODES = ['CLASSROOM', 'ONLINE', 'HYBRID'] as const
export type StudentTrainingMode = (typeof STUDENT_TRAINING_MODES)[number]
export const STUDENT_EXPERIENCE_TYPES = ['FRESHER', 'EXPERIENCED'] as const
export type StudentExperienceType = (typeof STUDENT_EXPERIENCE_TYPES)[number]
export const STUDENT_CTC_FREQUENCIES = ['ANNUAL', 'MONTHLY'] as const
export type StudentCtcFrequency = (typeof STUDENT_CTC_FREQUENCIES)[number]
export const STUDENT_AVAILABILITY_STATUSES = [
  'IMMEDIATE',
  'SERVING_NOTICE',
  'AVAILABLE_FROM_DATE',
  'NOT_LOOKING',
] as const
export type StudentAvailabilityStatus = (typeof STUDENT_AVAILABILITY_STATUSES)[number]
export const STUDENT_SKILL_PROFICIENCIES = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT'] as const
export type StudentSkillProficiency = (typeof STUDENT_SKILL_PROFICIENCIES)[number]
export const STUDENT_DRAFT_STATUSES = ['DRAFT', 'CONVERTED'] as const
export type StudentDraftStatus = (typeof STUDENT_DRAFT_STATUSES)[number]
export const STUDENT_DRAFT_STEPS = [
  'PERSONAL',
  'CONTACT',
  'EDUCATION',
  'TRAINING',
  'CAREER',
  'SKILLS',
  'DOCUMENTS',
] as const
export type StudentDraftStep = (typeof STUDENT_DRAFT_STEPS)[number]
export const STUDENT_ID_CORRECTION_REASON_MIN = 5
export const BATCH_STATUSES = ['UPCOMING', 'ONGOING', 'COMPLETED'] as const
export const ENROLL_STATUSES = ['ACTIVE', 'COMPLETED', 'DROPPED'] as const
export const PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'CARD'] as const
export const FEE_PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE'] as const
export const PAYROLL_PAYMENT_MODES = ['BANK_TRANSFER', 'CHEQUE', 'CASH', 'UPI'] as const
export type PayrollPaymentMode = (typeof PAYROLL_PAYMENT_MODES)[number]
export const FEE_KINDS = ['PAYMENT', 'REFUND'] as const
export const FEE_STATUSES = ['PENDING', 'CONFIRMED', 'BOUNCED', 'VOID'] as const
// Minimum character length for both fee refund and fee void reasons
export const FEE_REASON_MIN = 10

// Minimum length for a free-text reason on a payroll revert. Enforced in the
// revert dialog, the revert API schema, and covered by tests/lib/payroll/reason-min.test.ts.
export const PAYROLL_REASON_MIN = 5

// Minimum length for full & final settlement reasons (manual line items and
// exit-month payroll overlap reviews). Amounts require a human explanation.
export const FULL_AND_FINAL_REASON_MIN = 10

export const FEE_KIND = {
  PAYMENT: 'PAYMENT',
  REFUND: 'REFUND',
} as const
export const FEE_STATUS = {
  PENDING: 'PENDING',
  CONFIRMED: 'CONFIRMED',
  BOUNCED: 'BOUNCED',
  VOID: 'VOID',
} as const
export const PLACEMENT_STATUSES = ['PLACED', 'JOINED', 'WITHDRAWN'] as const
export const COMPANY_TYPES = ['NORMAL', 'INSTITUTE'] as const

export const COMPANY_MAIL_STATUSES = ['CONNECTED', 'DISCONNECTED', 'REAUTH_REQUIRED'] as const
export const COMPANY_MAIL_STATUS = {
  CONNECTED: 'CONNECTED',
  DISCONNECTED: 'DISCONNECTED',
  REAUTH_REQUIRED: 'REAUTH_REQUIRED',
} as const
export const COMPANY_MAIL_FOLDERS = ['INBOX', 'SENT'] as const
export const COMPANY_MAIL_FOLDER = {
  INBOX: 'INBOX',
  SENT: 'SENT',
} as const
export const COMPANY_MAIL_SYNC_STATUS = {
  IDLE: 'IDLE',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
} as const
export const COMPANY_MAIL_MESSAGE_SYNC_STATUS = {
  SYNCED: 'SYNCED',
  SENT_VIA_HRMS: 'SENT_VIA_HRMS',
} as const

export const ATTENDANCE_STATUS = {
  PRESENT: 'PRESENT',
  LATE: 'LATE',
  HALF_DAY: 'HALF_DAY',
  ABSENT: 'ABSENT',
  LEAVE: 'LEAVE',
  WFH: 'WFH',
  HOLIDAY: 'HOLIDAY',
  WEEK_OFF: 'WEEK_OFF',
  LOP: 'LOP',
} as const

export const LEAVE_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
} as const

export const LEAVE_ACCRUAL_ENTRY_TYPE = {
  ACCRUAL: 'ACCRUAL',
  OPENING_LEGACY: 'OPENING_LEGACY',
} as const
export const LEAVE_ACCRUAL_ENTRY_TYPES = ['ACCRUAL', 'OPENING_LEGACY'] as const

export const LEAVE_ACCRUAL_RUN_STATUS = {
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  PARTIAL_FAILED: 'PARTIAL_FAILED',
  FAILED: 'FAILED',
} as const
export const LEAVE_ACCRUAL_RUN_STATUSES = [
  'RUNNING',
  'COMPLETED',
  'PARTIAL_FAILED',
  'FAILED',
] as const

export const PAYROLL_STATUS = {
  DRAFT: 'DRAFT',
  LOCKED: 'LOCKED',
  PROCESSED: 'PROCESSED',
  PAID: 'PAID',
} as const

export const FULL_AND_FINAL_STATUS = {
  DRAFT: 'DRAFT',
  PREPARED: 'PREPARED',
  APPROVED: 'APPROVED',
  PAID: 'PAID',
} as const

export const FULL_AND_FINAL_LINE_TYPE = {
  ADDITION: 'ADDITION',
  DEDUCTION: 'DEDUCTION',
} as const

export const REPORT_STATUS = {
  SUBMITTED: 'SUBMITTED',
  REVIEWED: 'REVIEWED',
} as const

export const REVIEW_STATUS = {
  PENDING: 'PENDING',
  COMPLETED: 'COMPLETED',
} as const

export const REGULARISATION_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const
export const REGULARISATION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const

export const APP_STATUS = {
  NEW: 'NEW',
  SCREENING: 'SCREENING',
  INTERVIEW: 'INTERVIEW',
  OFFER: 'OFFER',
  HIRED: 'HIRED',
  REJECTED: 'REJECTED',
} as const

export const STUDENT_STATUS = {
  ENQUIRY: 'ENQUIRY',
  ENROLLED: 'ENROLLED',
  IN_TRAINING: 'IN_TRAINING',
  TRAINED: 'TRAINED',
  PLACED: 'PLACED',
  DROPPED: 'DROPPED',
} as const

export const AUDIT_ACTIONS = {
  USER_CREATE: 'USER_CREATE',
  USER_ROLE_CHANGE: 'USER_ROLE_CHANGE',
  USER_DEACTIVATE: 'USER_DEACTIVATE',
  EMPLOYEE_CREATE: 'EMPLOYEE_CREATE',
  EMPLOYEE_SALARY_UPDATE: 'EMPLOYEE_SALARY_UPDATE',
  EMPLOYEE_ASSIGN: 'EMPLOYEE_ASSIGN',
  EMPLOYEE_UNASSIGN: 'EMPLOYEE_UNASSIGN',
  LEAVE_APPROVE: 'LEAVE_APPROVE',
  LEAVE_REJECT: 'LEAVE_REJECT',
  LEAVE_ACCRUAL_RUN: 'LEAVE_ACCRUAL_RUN',
  PAYROLL_GENERATE: 'PAYROLL_GENERATE',
  PAYROLL_LOCK: 'PAYROLL_LOCK',
  PAYROLL_PROCESS: 'PAYROLL_PROCESS',
  PAYROLL_PAY: 'PAYROLL_PAY',
  PAYROLL_MANUAL_EDIT: 'PAYROLL_MANUAL_EDIT',
  ADJUSTMENT_CREATE: 'ADJUSTMENT_CREATE',
  ADJUSTMENT_DROP: 'ADJUSTMENT_DROP',
  WORK_REPORT_REVIEW: 'WORK_REPORT_REVIEW',
  FEE_CREATE: 'FEE_CREATE',
  FEE_VOID: 'FEE_VOID',
  FEE_REFUND: 'FEE_REFUND',
  FEE_CHEQUE_CLEAR: 'FEE_CHEQUE_CLEAR',
  FEE_CHEQUE_BOUNCE: 'FEE_CHEQUE_BOUNCE',
  ASSESSMENT_CREATE: 'ASSESSMENT_CREATE',
  COMPANY_CREATE: 'COMPANY_CREATE',
  COMPANY_DELETE: 'COMPANY_DELETE',
  PASSWORD_CHANGE: 'PASSWORD_CHANGE',
  PASSWORD_RESET: 'PASSWORD_RESET',
  ATTENDANCE_SYNC: 'ATTENDANCE_SYNC',
  EXPORT: 'EXPORT',
  DOCUMENT_UPLOAD: 'DOCUMENT_UPLOAD',
  DOCUMENT_DOWNLOAD: 'DOCUMENT_DOWNLOAD',
  STEP_UP_SUCCESS: 'STEP_UP_SUCCESS',
  STEP_UP_FAILURE: 'STEP_UP_FAILURE',
  SHIFT_CREATE: 'SHIFT_CREATE',
  SHIFT_UPDATE: 'SHIFT_UPDATE',
  SHIFT_DELETE: 'SHIFT_DELETE',
  HOLIDAY_CREATE: 'HOLIDAY_CREATE',
  HOLIDAY_UPDATE: 'HOLIDAY_UPDATE',
  HOLIDAY_DELETE: 'HOLIDAY_DELETE',
  CALENDAR_OVERRIDE_CREATE: 'CALENDAR_OVERRIDE_CREATE',
  CALENDAR_OVERRIDE_UPDATE: 'CALENDAR_OVERRIDE_UPDATE',
  CALENDAR_OVERRIDE_DELETE: 'CALENDAR_OVERRIDE_DELETE',
  COMPANY_WEEK_OFF_UPDATE: 'COMPANY_WEEK_OFF_UPDATE',
  REGULARISATION_SUBMIT: 'REGULARISATION_SUBMIT',
  REGULARISATION_APPROVE: 'REGULARISATION_APPROVE',
  REGULARISATION_REJECT: 'REGULARISATION_REJECT',
  ANNOUNCEMENT_UPDATE: 'ANNOUNCEMENT_UPDATE',
  ANNOUNCEMENT_ARCHIVE: 'ANNOUNCEMENT_ARCHIVE',
  FULL_AND_FINAL_CASE_CREATE: 'FULL_AND_FINAL_CASE_CREATE',
  FULL_AND_FINAL_EXIT_DATE_RECORDED: 'FULL_AND_FINAL_EXIT_DATE_RECORDED',
  FULL_AND_FINAL_SALARY_COMPUTE: 'FULL_AND_FINAL_SALARY_COMPUTE',
  FULL_AND_FINAL_LINE_CREATE: 'FULL_AND_FINAL_LINE_CREATE',
  FULL_AND_FINAL_LINE_UPDATE: 'FULL_AND_FINAL_LINE_UPDATE',
  FULL_AND_FINAL_LINE_DELETE: 'FULL_AND_FINAL_LINE_DELETE',
  FULL_AND_FINAL_OVERLAP_REVIEW: 'FULL_AND_FINAL_OVERLAP_REVIEW',
  FULL_AND_FINAL_PREPARE: 'FULL_AND_FINAL_PREPARE',
  FULL_AND_FINAL_APPROVE: 'FULL_AND_FINAL_APPROVE',
  FULL_AND_FINAL_PAY: 'FULL_AND_FINAL_PAY',
  COMPANY_MAIL_CONNECT_INITIATED: 'COMPANY_MAIL_CONNECT_INITIATED',
  COMPANY_MAIL_CONNECTED: 'COMPANY_MAIL_CONNECTED',
  COMPANY_MAIL_DISCONNECTED: 'COMPANY_MAIL_DISCONNECTED',
  COMPANY_MAIL_SYNC: 'COMPANY_MAIL_SYNC',
  COMPANY_MAIL_SEND: 'COMPANY_MAIL_SEND',
  COMPANY_MAIL_READ: 'COMPANY_MAIL_READ',
  COMPANY_MAIL_ATTACHMENT_DOWNLOAD: 'COMPANY_MAIL_ATTACHMENT_DOWNLOAD',
  ASSET_CREATED: 'ASSET_CREATED',
  ASSET_UPDATED: 'ASSET_UPDATED',
  ASSET_ISSUED: 'ASSET_ISSUED',
  ASSET_RETURNED: 'ASSET_RETURNED',
  ASSET_MARKED_LOST: 'ASSET_MARKED_LOST',
  TRAINING_ASSIGNED: 'TRAINING_ASSIGNED',
  TRAINING_UPDATED: 'TRAINING_UPDATED',
  TRAINING_COMPLETED: 'TRAINING_COMPLETED',
  TRAINING_WAIVED: 'TRAINING_WAIVED',
  STUDENT_CREATE: 'STUDENT_CREATE',
  STUDENT_UPDATE: 'STUDENT_UPDATE',
  STUDENT_ARCHIVE: 'STUDENT_ARCHIVE',
  STUDENT_RESTORE: 'STUDENT_RESTORE',
  STUDENT_ID_CORRECT: 'STUDENT_ID_CORRECT',
  STUDENT_DRAFT_CREATE: 'STUDENT_DRAFT_CREATE',
  STUDENT_DRAFT_UPDATE: 'STUDENT_DRAFT_UPDATE',
  STUDENT_DRAFT_SUBMIT: 'STUDENT_DRAFT_SUBMIT',
  STUDENT_DRAFT_DELETE: 'STUDENT_DRAFT_DELETE',
  STUDENT_EDUCATION_CREATE: 'STUDENT_EDUCATION_CREATE',
  STUDENT_EDUCATION_UPDATE: 'STUDENT_EDUCATION_UPDATE',
  STUDENT_EDUCATION_DELETE: 'STUDENT_EDUCATION_DELETE',
  STUDENT_SKILL_CREATE: 'STUDENT_SKILL_CREATE',
  STUDENT_SKILL_UPDATE: 'STUDENT_SKILL_UPDATE',
  STUDENT_SKILL_DELETE: 'STUDENT_SKILL_DELETE',
  STUDENT_CERTIFICATION_CREATE: 'STUDENT_CERTIFICATION_CREATE',
  STUDENT_CERTIFICATION_UPDATE: 'STUDENT_CERTIFICATION_UPDATE',
  STUDENT_CERTIFICATION_DELETE: 'STUDENT_CERTIFICATION_DELETE',
} as const

export const ASSET_CATEGORY = {
  LAPTOP: 'LAPTOP',
  MONITOR: 'MONITOR',
  MOBILE: 'MOBILE',
  ACCESS_CARD: 'ACCESS_CARD',
  VEHICLE: 'VEHICLE',
  OTHER: 'OTHER',
} as const

export const ASSET_CATEGORIES = Object.values(ASSET_CATEGORY)

export const ASSET_STATUS = {
  AVAILABLE: 'AVAILABLE',
  ISSUED: 'ISSUED',
  UNDER_REPAIR: 'UNDER_REPAIR',
  LOST: 'LOST',
  RETIRED: 'RETIRED',
} as const

export const ASSET_STATUSES = Object.values(ASSET_STATUS)

export const ASSET_CONDITION = {
  NEW: 'NEW',
  GOOD: 'GOOD',
  FAIR: 'FAIR',
  DAMAGED: 'DAMAGED',
} as const

export const ASSET_CONDITIONS = Object.values(ASSET_CONDITION)

export const ASSET_ASSIGNMENT_OUTCOME = {
  ACTIVE: 'ACTIVE',
  RETURNED: 'RETURNED',
  LOST: 'LOST',
} as const

export const ASSET_ASSIGNMENT_OUTCOMES = Object.values(ASSET_ASSIGNMENT_OUTCOME)

export const TRAINING_CATEGORY = {
  COMPLIANCE: 'COMPLIANCE',
  SAFETY: 'SAFETY',
  TECHNICAL: 'TECHNICAL',
  SOFT_SKILLS: 'SOFT_SKILLS',
  ONBOARDING: 'ONBOARDING',
  OTHER: 'OTHER',
} as const

export const TRAINING_CATEGORIES = Object.values(TRAINING_CATEGORY)

export const TRAINING_STATUS = {
  ASSIGNED: 'ASSIGNED',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  WAIVED: 'WAIVED',
} as const

export const TRAINING_STATUSES = Object.values(TRAINING_STATUS)

// Weekday names indexed by JS getUTCDay()/getDay() convention (0 = Sunday)
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

// Role groups for authorization
export const ADMIN_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN]
export const HR_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR]
export const MANAGEMENT_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.MANAGER]
export const STAFF_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.MANAGER, ROLES.EMPLOYEE]
export const INSTITUTE_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN]

import { zonedDateKey } from '@/lib/shared/timezone'

export function fmtDate(d: string | Date, timeZone: string = 'Asia/Kolkata'): string {
  return new Date(d).toLocaleDateString('en-IN', { timeZone, day: '2-digit', month: 'short', year: 'numeric' })
}

export function fmtTime(d: string | Date | null | undefined, timeZone: string = 'Asia/Kolkata'): string {
  if (!d) return '-'
  return new Date(d).toLocaleTimeString('en-IN', { timeZone, hour: '2-digit', minute: '2-digit', hour12: true })
}

export function fmtMoney(n: Prisma.Decimal | number | string | null | undefined): string {
  if (n == null || (typeof n === 'string' && n.trim() === '')) return '—'
  if (typeof n === 'number' && !Number.isFinite(n)) return '—'

  try {
    const amount = n instanceof Prisma.Decimal ? n : new Prisma.Decimal(n.toString())
    if (amount.isNaN() || !amount.isFinite()) return '—'

    const fixed = amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)
    const isNegative = fixed.startsWith('-')
    const unsigned = isNegative ? fixed.slice(1) : fixed
    const [integerPart, decimalPart] = unsigned.split('.')
    const lastThree = integerPart.slice(-3)
    const leadingDigits = integerPart.slice(0, -3)
    const groupedLeadingDigits = leadingDigits.replace(/\B(?=(\d{2})+(?!\d))/g, ',')
    const groupedInteger = leadingDigits ? `${groupedLeadingDigits},${lastThree}` : lastThree

    return `${isNegative ? '-' : ''}₹${groupedInteger}.${decimalPart}`
  } catch {
    return '—'
  }
}

export function todayISO(timeZone: string = 'Asia/Kolkata'): string {
  return zonedDateKey(new Date(), timeZone)
}
