import {
  EMPLOYEE_GENDERS,
} from '@/lib/constants'
import {
  normalizeEmail,
  normalizeMobile,
  normalizeText,
  parseIsoDateOnly,
  type EmployeeAddress,
  type EmergencyContactInput,
} from '@/lib/employees/registration'

export type ProfileTabKey =
  | 'overview'
  | 'employment'
  | 'education'
  | 'work-history'
  | 'lifecycle'
  | 'personal'
  | 'contact'
  | 'address'
  | 'emergency'
  | 'requests'
  | 'history'

export interface ProfileCompletionInput {
  employeeCode?: string | null
  firstName?: string | null
  lastName?: string | null
  dateOfBirth?: string | Date | null
  gender?: string | null
  officialEmail?: string | null
  primaryMobile?: string | null
  permanentAddress?: EmployeeAddress | null
  currentAddress?: EmployeeAddress | null
  sameAsPermanent?: boolean
  emergencyContacts?: EmergencyContactInput[] | null
}

export interface MissingProfileField {
  key: string
  label: string
  section: Extract<ProfileTabKey, 'personal' | 'contact' | 'address' | 'emergency'>
}

export interface ProfileCompletionResult {
  percentage: number
  completedCount: number
  totalCount: number
  missingFields: MissingProfileField[]
  isComplete: boolean
}

const mobileRegex = /^\+?\d{7,15}$/

function isAddressComplete(addr: EmployeeAddress | null | undefined): boolean {
  if (!addr) return false
  return Boolean(
    normalizeText(addr.line1) &&
      normalizeText(addr.city) &&
      normalizeText(addr.district) &&
      normalizeText(addr.state) &&
      normalizeText(addr.postalCode) &&
      normalizeText(addr.country)
  )
}

function toDobIso(val: string | Date | null | undefined): string | null {
  if (!val) return null
  if (typeof val === 'string') return val.slice(0, 10)
  if (Number.isNaN(val.getTime())) return null
  return val.toISOString().slice(0, 10)
}

/**
 * Pure calculation of approved Employee profile completion percentage.
 * - Evaluates ONLY approved, currently implemented E02C/E02D required fields.
 * - Optional fields (middle name, preferred name, marital status, blood group,
 *   personal email, alternate mobile, photo) do NOT reduce completion.
 * - Pending change requests MUST NEVER be merged into `input`.
 * - Does NOT penalize future E03–E08 sections (employment, education, bank, etc.).
 * - Safe for incomplete legacy employees without requiring backfill.
 */
export function calculateEmployeeProfileCompletion(
  input: ProfileCompletionInput
): ProfileCompletionResult {
  const checks: Array<{
    key: string
    label: string
    section: Extract<ProfileTabKey, 'personal' | 'contact' | 'address' | 'emergency'>
    complete: boolean
  }> = [
    {
      key: 'employeeCode',
      label: 'Employee ID',
      section: 'personal',
      complete: Boolean(normalizeText(input.employeeCode)),
    },
    {
      key: 'firstName',
      label: 'First name',
      section: 'personal',
      complete: Boolean(normalizeText(input.firstName)),
    },
    {
      key: 'lastName',
      label: 'Last name',
      section: 'personal',
      complete: Boolean(normalizeText(input.lastName)),
    },
    {
      key: 'dateOfBirth',
      label: 'Date of birth',
      section: 'personal',
      complete: parseIsoDateOnly(toDobIso(input.dateOfBirth)) !== null,
    },
    {
      key: 'gender',
      label: 'Gender',
      section: 'personal',
      complete: Boolean(
        input.gender && (EMPLOYEE_GENDERS as readonly string[]).includes(input.gender)
      ),
    },
    {
      key: 'officialEmail',
      label: 'Official email',
      section: 'contact',
      complete: Boolean(normalizeEmail(input.officialEmail)),
    },
    {
      key: 'primaryMobile',
      label: 'Primary mobile',
      section: 'contact',
      complete: mobileRegex.test(normalizeMobile(input.primaryMobile)),
    },
    {
      key: 'permanentAddress',
      label: 'Permanent address',
      section: 'address',
      complete: isAddressComplete(input.permanentAddress),
    },
    {
      key: 'currentAddress',
      label: 'Current address',
      section: 'address',
      complete: input.sameAsPermanent
        ? isAddressComplete(input.permanentAddress)
        : isAddressComplete(input.currentAddress),
    },
    {
      key: 'emergencyContacts',
      label: 'Emergency contact',
      section: 'emergency',
      complete: Boolean(
        input.emergencyContacts?.some(
          (c) =>
            normalizeText(c.name) &&
            normalizeText(c.relationship) &&
            mobileRegex.test(normalizeMobile(c.mobile))
        )
      ),
    },
  ]

  const totalCount = checks.length
  const completedCount = checks.filter((c) => c.complete).length
  const missingFields: MissingProfileField[] = checks
    .filter((c) => !c.complete)
    .map(({ key, label, section }) => ({ key, label, section }))

  const percentage = totalCount === 0 ? 100 : Math.round((completedCount / totalCount) * 100)

  return {
    percentage,
    completedCount,
    totalCount,
    missingFields,
    isComplete: missingFields.length === 0,
  }
}
