import { z } from 'zod'
import { Prisma } from '@prisma/client'
import {
  EMPLOYEE_BLOOD_GROUPS,
  EMPLOYEE_GENDERS,
  EMPLOYEE_MARITAL_STATUSES,
  PROFILE_CHANGE_SECTION,
  type ProfileChangeSection,
} from '@/lib/constants'
import {
  addressCompleteSchema,
  buildDisplayName,
  calculateAge,
  copyAddress,
  emergencyContactCompleteSchema,
  normalizeEmail,
  normalizeMobile,
  normalizeText,
  parseIsoDateOnly,
  type EmployeeAddress,
  type EmergencyContactInput,
} from '@/lib/employees/registration'

// ============ CENTRALIZED FINAL APPROVED FIELD PERMISSION MATRIX (E02D.1) ============
// Owner-approved 2026-12-21:
// - PROTECTED: employeeCode, officialEmail
// - SELF_EDIT: preferredName, personalEmail, alternatePhone, emergencyContacts
// - APPROVAL_REQUIRED: firstName, middleName, lastName, dateOfBirth, gender,
//   maritalStatus, bloodGroup, primaryMobile, permanentAddress, currentAddress,
//   sameAsPermanent

export type ProfileFieldAccess = 'PROTECTED' | 'SELF_EDIT' | 'APPROVAL_REQUIRED'

export const PROFILE_FIELD_POLICY = {
  employeeCode: 'PROTECTED',
  officialEmail: 'PROTECTED',
  preferredName: 'SELF_EDIT',
  personalEmail: 'SELF_EDIT',
  alternatePhone: 'SELF_EDIT',
  emergencyContacts: 'SELF_EDIT',
  firstName: 'APPROVAL_REQUIRED',
  middleName: 'APPROVAL_REQUIRED',
  lastName: 'APPROVAL_REQUIRED',
  dateOfBirth: 'APPROVAL_REQUIRED',
  gender: 'APPROVAL_REQUIRED',
  maritalStatus: 'APPROVAL_REQUIRED',
  bloodGroup: 'APPROVAL_REQUIRED',
  primaryMobile: 'APPROVAL_REQUIRED',
  permanentAddress: 'APPROVAL_REQUIRED',
  currentAddress: 'APPROVAL_REQUIRED',
  sameAsPermanent: 'APPROVAL_REQUIRED',
} as const satisfies Record<string, ProfileFieldAccess>

export type ProfileFieldKey = keyof typeof PROFILE_FIELD_POLICY

export const PROFILE_FIELD_LABELS: Record<ProfileFieldKey, string> = {
  employeeCode: 'Employee ID',
  officialEmail: 'Official Email',
  personalEmail: 'Personal Email',
  alternatePhone: 'Alternate Mobile',
  emergencyContacts: 'Emergency Contacts',
  firstName: 'First Name',
  middleName: 'Middle Name',
  lastName: 'Last Name',
  preferredName: 'Preferred Name',
  dateOfBirth: 'Date of Birth',
  gender: 'Gender',
  maritalStatus: 'Marital Status',
  bloodGroup: 'Blood Group',
  primaryMobile: 'Primary Mobile',
  permanentAddress: 'Permanent Address',
  currentAddress: 'Current Address',
  sameAsPermanent: 'Same as Permanent',
}

export const PROTECTED_FIELDS: readonly ProfileFieldKey[] = [
  'employeeCode',
  'officialEmail',
]

export const SELF_EDIT_FIELDS: readonly ProfileFieldKey[] = [
  'preferredName',
  'personalEmail',
  'alternatePhone',
  'emergencyContacts',
]

export const APPROVAL_SECTION_FIELDS: Record<ProfileChangeSection, readonly ProfileFieldKey[]> = {
  [PROFILE_CHANGE_SECTION.PERSONAL]: [
    'firstName',
    'middleName',
    'lastName',
    'dateOfBirth',
    'gender',
    'maritalStatus',
    'bloodGroup',
  ],
  [PROFILE_CHANGE_SECTION.CONTACT]: ['primaryMobile'],
  [PROFILE_CHANGE_SECTION.ADDRESS]: ['permanentAddress', 'currentAddress', 'sameAsPermanent'],
}

export const CORRECTION_REASON_MIN = 5

export function canAdminFullyScopeEmployee(
  administeredCompanyIds: string[] | null,
  employeeCompanyIds: string[]
): boolean {
  if (administeredCompanyIds === null) return true
  if (employeeCompanyIds.length === 0) return false
  return employeeCompanyIds.every((cid) => administeredCompanyIds.includes(cid))
}

export const selfPersonalEditSchema = z
  .object({
    preferredName: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : normalizeText(v)))
      .refine((v) => v === undefined || v.length <= 100, 'Preferred name cannot exceed 100 characters'),
  })
  .strict()

export function getFieldAccess(field: ProfileFieldKey): ProfileFieldAccess {
  return PROFILE_FIELD_POLICY[field]
}

// ============ SCHEMAS (REUSING E02C VALIDATION & NORMALIZATION) ============

const mobileRegex = /^\+?\d{7,15}$/

export const selfContactEditSchema = z
  .object({
    personalEmail: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : normalizeEmail(v)))
      .refine(
        (v) => v === undefined || v === '' || z.string().email().safeParse(v).success,
        'Enter a valid personal email address'
      ),
    alternatePhone: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : normalizeMobile(v)))
      .refine(
        (v) => v === undefined || v === '' || mobileRegex.test(v),
        'Enter a valid alternate mobile number (7–15 digits)'
      ),
  })
  .strict()

export const emergencyContactsEditSchema = z
  .object({
    emergencyContacts: z
      .array(emergencyContactCompleteSchema)
      .min(1, 'At least one emergency contact is required')
      .max(5, 'Maximum 5 emergency contacts allowed'),
  })
  .strict()

export const personalSectionSchema = z
  .object({
    firstName: z
      .string()
      .transform(normalizeText)
      .refine((v) => v.length >= 1 && v.length <= 100, 'First name is required'),
    middleName: z
      .string()
      .optional()
      .nullable()
      .transform((v) => normalizeText(v))
      .refine((v) => v.length <= 100, 'Middle name cannot exceed 100 characters'),
    lastName: z
      .string()
      .transform(normalizeText)
      .refine((v) => v.length >= 1 && v.length <= 100, 'Last name is required'),
    dateOfBirth: z
      .string()
      .trim()
      .refine((v) => parseIsoDateOnly(v) !== null, 'Valid date of birth is required (YYYY-MM-DD)')
      .refine((v) => calculateAge(v) !== null, 'Date of birth cannot be in the future'),
    gender: z.enum(EMPLOYEE_GENDERS, { message: 'Select a valid gender' }),
    maritalStatus: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v && v.trim() ? v.trim() : null))
      .refine(
        (v) => !v || (EMPLOYEE_MARITAL_STATUSES as readonly string[]).includes(v),
        'Select a valid marital status'
      ),
    bloodGroup: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v && v.trim() ? v.trim() : null))
      .refine(
        (v) => !v || (EMPLOYEE_BLOOD_GROUPS as readonly string[]).includes(v),
        'Select a valid blood group'
      ),
  })
  .strict()

export const contactApprovalSectionSchema = z
  .object({
    primaryMobile: z
      .string()
      .transform(normalizeMobile)
      .refine((v) => mobileRegex.test(v), 'Enter a valid primary mobile number (7–15 digits)'),
  })
  .strict()

export const addressSectionSchema = z
  .object({
    permanentAddress: addressCompleteSchema,
    sameAsPermanent: z.boolean().default(false),
    currentAddress: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((val, ctx) => {
    const resolved = val.sameAsPermanent ? val.permanentAddress : val.currentAddress
    const check = addressCompleteSchema.safeParse(resolved ?? {})
    if (!check.success) {
      for (const issue of check.error.issues) {
        ctx.addIssue({
          code: 'custom',
          path: ['currentAddress', ...issue.path],
          message: issue.message,
        })
      }
    }
  })

// ============ SAFE DTO SELECT & SERIALIZER ============

export const EMPLOYEE_PROFILE_SELECT = {
  id: true,
  userId: true,
  employeeCode: true,
  designation: true,
  status: true,
  joinedAt: true,
  exitDate: true,
  firstName: true,
  middleName: true,
  lastName: true,
  preferredName: true,
  dateOfBirth: true,
  gender: true,
  maritalStatus: true,
  bloodGroup: true,
  personalEmail: true,
  alternatePhone: true,
  permanentAddress: true,
  currentAddress: true,
  sameAsPermanent: true,
  emergencyContacts: true,
  photoFileKey: true,
  photoMime: true,
  createdAt: true,
  updatedAt: true,
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  },
  manager: {
    select: {
      id: true,
      employeeCode: true,
      user: { select: { name: true } },
      assignments: { where: { isActive: true }, select: { companyId: true } },
    },
  },
  assignments: {
    where: { isActive: true },
    select: {
      id: true,
      companyId: true,
      isPrimary: true,
      designation: true,
      company: {
        select: {
          id: true,
          code: true,
          name: true,
        },
      },
    },
    orderBy: { isPrimary: 'desc' as const },
  },
} satisfies Prisma.EmployeeSelect

export type EmployeeProfileRecord = Prisma.EmployeeGetPayload<{
  select: typeof EMPLOYEE_PROFILE_SELECT
}>

export interface EmployeeProfileDTO {
  id: string
  userId: string
  employeeCode: string
  displayName: string
  officialEmail: string
  primaryMobile: string | null
  role: string
  isActive: boolean
  designation: string
  status: string
  joinedAt: string
  exitDate: string | null
  firstName: string | null
  middleName: string | null
  lastName: string | null
  preferredName: string | null
  dateOfBirth: string | null // YYYY-MM-DD
  age: number | null
  gender: string | null
  maritalStatus: string | null
  bloodGroup: string | null
  personalEmail: string | null
  alternatePhone: string | null
  permanentAddress: EmployeeAddress | null
  currentAddress: EmployeeAddress | null
  sameAsPermanent: boolean
  emergencyContacts: EmergencyContactInput[]
  hasPhoto: boolean
  memberSince: string
  manager: {
    id: string
    employeeCode: string
    name: string
  } | null
  assignments: Array<{
    id: string
    companyId: string
    isPrimary: boolean
    designation: string | null
    company: {
      id: string
      code: string
      name: string
    }
  }>
  isSharedEmployee: boolean
}

export function formatIsoDateOnly(d: Date | string | null | undefined): string | null {
  if (!d) return null
  if (typeof d === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10)
    const parsed = new Date(d)
    if (Number.isNaN(parsed.getTime())) return null
    return parsed.toISOString().slice(0, 10)
  }
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 10)
}

export function parseStoredAddress(raw: unknown): EmployeeAddress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const line1 = typeof o.line1 === 'string' ? o.line1.trim() : ''
  const line2 = typeof o.line2 === 'string' ? o.line2.trim() : ''
  const city = typeof o.city === 'string' ? o.city.trim() : ''
  const district = typeof o.district === 'string' ? o.district.trim() : ''
  const state = typeof o.state === 'string' ? o.state.trim() : ''
  const postalCode = typeof o.postalCode === 'string' ? o.postalCode.trim() : ''
  const country = typeof o.country === 'string' ? o.country.trim() : ''
  if (!line1 && !city && !district && !state && !postalCode && !country) return null
  return {
    line1,
    line2: line2 || null,
    city,
    district,
    state,
    postalCode,
    country,
  }
}

export function parseStoredEmergencyContacts(raw: unknown): EmergencyContactInput[] {
  if (!Array.isArray(raw)) return []
  const result: EmergencyContactInput[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const o = item as Record<string, unknown>
    const name = typeof o.name === 'string' ? o.name.trim() : ''
    const relationship = typeof o.relationship === 'string' ? o.relationship.trim() : ''
    const mobile = typeof o.mobile === 'string' ? o.mobile.trim() : ''
    if (name || relationship || mobile) {
      result.push({ name, relationship, mobile })
    }
  }
  return result
}

/**
 * Projects an Employee DB record into a strictly allowlisted DTO.
 * Never includes baseSalary, passwordHash, photoFileKey internals, or
 * out-of-scope company assignments.
 */
export function serializeEmployeeProfile(
  employee: EmployeeProfileRecord,
  administeredCompanyIds: string[] | null,
  options?: { isSelf?: boolean }
): EmployeeProfileDTO | null {
  const isSelf = Boolean(options?.isSelf)
  const visibleAssignments =
    isSelf || administeredCompanyIds === null
      ? employee.assignments
      : employee.assignments.filter((a) => administeredCompanyIds.includes(a.companyId))

  if (!isSelf && administeredCompanyIds !== null && visibleAssignments.length === 0) {
    return null
  }

  const visibleManager =
    employee.manager &&
    (isSelf ||
      administeredCompanyIds === null ||
      employee.manager.assignments.some((a) => administeredCompanyIds.includes(a.companyId)))
      ? {
          id: employee.manager.id,
          employeeCode: employee.manager.employeeCode,
          name: employee.manager.user.name,
        }
      : null

  const dobIso = formatIsoDateOnly(employee.dateOfBirth)
  const perm = parseStoredAddress(employee.permanentAddress)
  const curr = employee.sameAsPermanent && perm ? copyAddress(perm) : parseStoredAddress(employee.currentAddress)
  const computedName = buildDisplayName({
    firstName: employee.firstName,
    middleName: employee.middleName,
    lastName: employee.lastName,
  })

  const empCompanyIds = employee.assignments.map((a) => a.companyId)
  const isPartialScopeAdmin =
    !isSelf &&
    administeredCompanyIds !== null &&
    !empCompanyIds.every((cid) => administeredCompanyIds.includes(cid))
  const focusAssignment =
    visibleAssignments.find((a) => a.isPrimary) ?? visibleAssignments[0]
  const visibleDesignation = isPartialScopeAdmin
    ? (focusAssignment?.designation ?? '-')
    : employee.designation

  return {
    id: employee.id,
    userId: employee.userId,
    employeeCode: employee.employeeCode,
    displayName: computedName || employee.user.name,
    officialEmail: employee.user.email,
    primaryMobile: employee.user.phone,
    role: employee.user.role,
    isActive: employee.user.isActive,
    designation: visibleDesignation,
    status: employee.status,
    joinedAt: employee.joinedAt.toISOString(),
    exitDate: employee.exitDate ? employee.exitDate.toISOString() : null,
    firstName: employee.firstName,
    middleName: employee.middleName,
    lastName: employee.lastName,
    preferredName: employee.preferredName,
    dateOfBirth: dobIso,
    age: calculateAge(dobIso),
    gender: employee.gender,
    maritalStatus: employee.maritalStatus,
    bloodGroup: employee.bloodGroup,
    personalEmail: employee.personalEmail,
    alternatePhone: employee.alternatePhone,
    permanentAddress: perm,
    currentAddress: curr,
    sameAsPermanent: employee.sameAsPermanent,
    emergencyContacts: parseStoredEmergencyContacts(employee.emergencyContacts),
    hasPhoto: Boolean(employee.photoFileKey),
    memberSince: employee.user.createdAt.toISOString(),
    manager: visibleManager,
    assignments: visibleAssignments.map((a) => ({
      id: a.id,
      companyId: a.companyId,
      isPrimary: a.isPrimary,
      designation: a.designation,
      company: {
        id: a.company.id,
        code: a.company.code,
        name: a.company.name,
      },
    })),
    isSharedEmployee: employee.assignments.length > 1,
  }
}

// ============ SNAPSHOT & STALE-CONFLICT HELPERS ============

export function normalizeAddressForCompare(addr: EmployeeAddress | null): Record<string, string> | null {
  if (!addr) return null
  return {
    line1: normalizeText(addr.line1),
    line2: normalizeText(addr.line2 ?? ''),
    city: normalizeText(addr.city),
    district: normalizeText(addr.district),
    state: normalizeText(addr.state),
    postalCode: normalizeText(addr.postalCode),
    country: normalizeText(addr.country),
  }
}

export function buildSectionBaseline(
  section: ProfileChangeSection,
  employee: {
    firstName: string | null
    middleName: string | null
    lastName: string | null
    preferredName: string | null
    dateOfBirth: Date | string | null
    gender: string | null
    maritalStatus: string | null
    bloodGroup: string | null
    permanentAddress: unknown
    currentAddress: unknown
    sameAsPermanent: boolean
    user: { phone: string | null }
  }
): Record<string, unknown> {
  if (section === PROFILE_CHANGE_SECTION.PERSONAL) {
    return {
      firstName: employee.firstName ?? null,
      middleName: employee.middleName ?? null,
      lastName: employee.lastName ?? null,
      dateOfBirth: formatIsoDateOnly(employee.dateOfBirth),
      gender: employee.gender ?? null,
      maritalStatus: employee.maritalStatus ?? null,
      bloodGroup: employee.bloodGroup ?? null,
    }
  }
  if (section === PROFILE_CHANGE_SECTION.CONTACT) {
    return {
      primaryMobile: employee.user.phone ? normalizeMobile(employee.user.phone) : null,
    }
  }
  return {
    permanentAddress: normalizeAddressForCompare(parseStoredAddress(employee.permanentAddress)),
    currentAddress: normalizeAddressForCompare(parseStoredAddress(employee.currentAddress)),
    sameAsPermanent: Boolean(employee.sameAsPermanent),
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
}

export function snapshotsMatch(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) {
    if (canonicalJson(a[key] ?? null) !== canonicalJson(b[key] ?? null)) {
      return false
    }
  }
  return true
}

export function changedFieldKeys(
  baseline: Record<string, unknown>,
  proposed: Record<string, unknown>
): string[] {
  const changed: string[] = []
  for (const key of Object.keys(proposed)) {
    if (canonicalJson(baseline[key] ?? null) !== canonicalJson(proposed[key] ?? null)) {
      changed.push(key)
    }
  }
  return changed
}
