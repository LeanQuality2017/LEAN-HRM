import { Prisma } from '@prisma/client'

// UniHR shared constants (SQLite has no enums)
export const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  COMPANY_ADMIN: 'COMPANY_ADMIN',
  HR: 'HR',
  MANAGER: 'MANAGER',
  EMPLOYEE: 'EMPLOYEE',
  STUDENT: 'STUDENT',
} as const
export type Role = (typeof ROLES)[keyof typeof ROLES]

export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  COMPANY_ADMIN: 'Company Admin',
  HR: 'HR',
  MANAGER: 'Manager',
  EMPLOYEE: 'Employee',
  STUDENT: 'Student',
}

export const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'LEAVE', 'WFH', 'HOLIDAY', 'WEEK_OFF', 'LOP'] as const
export const ATTENDANCE_SOURCES = ['WEB', 'BIOMETRIC', 'MANUAL'] as const
export const LEAVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const
export const PAYROLL_STATUSES = ['DRAFT', 'LOCKED', 'PROCESSED', 'PAID'] as const
export const REPORT_STATUSES = ['SUBMITTED', 'REVIEWED'] as const
export const JOB_STATUSES = ['OPEN', 'ON_HOLD', 'CLOSED'] as const
export const APP_STATUSES = ['NEW', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED'] as const
export const REVIEW_STATUSES = ['PENDING', 'COMPLETED'] as const
export const STUDENT_STATUSES = ['ENQUIRY', 'ENROLLED', 'IN_TRAINING', 'TRAINED', 'PLACED', 'DROPPED'] as const
export const BATCH_STATUSES = ['UPCOMING', 'ONGOING', 'COMPLETED'] as const
export const ENROLL_STATUSES = ['ACTIVE', 'COMPLETED', 'DROPPED'] as const
export const PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'CARD'] as const
export const FEE_PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE'] as const
export const FEE_KINDS = ['PAYMENT', 'REFUND'] as const
export const FEE_STATUSES = ['PENDING', 'CONFIRMED', 'BOUNCED', 'VOID'] as const
// Minimum character length for both fee refund and fee void reasons
export const FEE_REASON_MIN = 10

// Minimum length for a free-text reason on a payroll revert. Enforced in the
// revert dialog, the revert API schema, and covered by tests/lib/payroll/reason-min.test.ts.
export const PAYROLL_REASON_MIN = 5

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

export const PAYROLL_STATUS = {
  DRAFT: 'DRAFT',
  LOCKED: 'LOCKED',
  PROCESSED: 'PROCESSED',
  PAID: 'PAID',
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
} as const

// Weekday names indexed by JS getUTCDay()/getDay() convention (0 = Sunday)
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

// Role groups for authorization
export const ADMIN_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN]
export const HR_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR]
export const MANAGEMENT_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.MANAGER]
export const STAFF_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR, ROLES.MANAGER, ROLES.EMPLOYEE]
export const INSTITUTE_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN]

import { zonedDateKey } from '@/lib/attendance/timezone'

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
