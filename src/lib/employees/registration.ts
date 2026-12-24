import { z } from 'zod'
import {
  EMPLOYEE_BLOOD_GROUPS,
  EMPLOYEE_GENDERS,
  EMPLOYEE_MARITAL_STATUSES,
} from '@/lib/constants'

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024 // 2 MB
export const ALLOWED_PHOTO_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const
export type AllowedPhotoMime = (typeof ALLOWED_PHOTO_MIMES)[number]

export interface EmployeeAddress {
  line1: string
  line2?: string | null
  city: string
  district: string
  state: string
  postalCode: string
  country: string
}

export interface EmergencyContactInput {
  name: string
  relationship: string
  mobile: string
}

export interface EmployeeRegistrationPayload {
  // Step 1: Basic & Personal
  employeeCode?: string
  firstName?: string
  middleName?: string
  lastName?: string
  preferredName?: string
  dateOfBirth?: string // YYYY-MM-DD
  gender?: string
  maritalStatus?: string
  bloodGroup?: string
  // Company assignments (preserved from existing multi-company rules)
  primaryCompanyId?: string
  companyIds?: string[]
  // Step 2: Contact
  officialEmail?: string
  primaryMobile?: string
  personalEmail?: string
  alternateMobile?: string
  // Step 3: Addresses
  permanentAddress?: Partial<EmployeeAddress>
  currentAddress?: Partial<EmployeeAddress>
  sameAsPermanent?: boolean
  // Step 4: Emergency Contacts (at least 1 required before completion)
  emergencyContacts?: Array<Partial<EmergencyContactInput>>
}

export const REGISTRATION_STEPS = [
  { step: 1, key: 'basic', label: 'Basic & Personal', shortLabel: 'Basic' },
  { step: 2, key: 'contact', label: 'Contact Info', shortLabel: 'Contact' },
  { step: 3, key: 'address', label: 'Addresses', shortLabel: 'Address' },
  { step: 4, key: 'emergency', label: 'Emergency Contact', shortLabel: 'Emergency' },
  { step: 5, key: 'review', label: 'Review & Register', shortLabel: 'Review' },
] as const

// ============ NORMALIZATION ============

export function normalizeEmployeeCode(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase()
}

export function normalizeEmail(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

export function normalizeMobile(value: string | null | undefined): string {
  const raw = (value ?? '').trim()
  if (!raw) return ''
  // Keep optional leading '+' and digits only
  const hasPlus = raw.startsWith('+')
  const digits = raw.replace(/\D/g, '')
  return hasPlus ? `+${digits}` : digits
}

export function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ')
}

export function buildDisplayName(p: {
  firstName?: string | null
  middleName?: string | null
  lastName?: string | null
}): string {
  return [p.firstName, p.middleName, p.lastName]
    .map((part) => normalizeText(part))
    .filter(Boolean)
    .join(' ')
}

export function getInitials(
  firstName?: string | null,
  lastName?: string | null,
  fallback?: string | null
): string {
  const f = normalizeText(firstName)
  const l = normalizeText(lastName)
  if (f && l) return `${f[0]}${l[0]}`.toUpperCase()
  if (f) return f.slice(0, 2).toUpperCase()
  const fb = normalizeText(fallback)
  if (!fb) return 'EM'
  const parts = fb.split(' ').filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
  return parts[0].slice(0, 2).toUpperCase()
}

// ============ DATE OF BIRTH & AGE ============

export function parseIsoDateOnly(value: string | null | undefined): Date | null {
  if (!value) return null
  const trimmed = value.trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (!m) return null
  const year = Number.parseInt(m[1], 10)
  const month = Number.parseInt(m[2], 10)
  const day = Number.parseInt(m[3], 10)
  const dt = new Date(Date.UTC(year, month - 1, day))
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null
  }
  return dt
}

export function calculateAge(
  dobIso: string | null | undefined,
  referenceDate: Date = new Date()
): number | null {
  const dob = parseIsoDateOnly(dobIso)
  if (!dob) return null
  const refYear = referenceDate.getUTCFullYear()
  const refMonth = referenceDate.getUTCMonth()
  const refDay = referenceDate.getUTCDate()
  if (dob.getTime() > Date.UTC(refYear, refMonth, refDay)) return null

  let age = refYear - dob.getUTCFullYear()
  const birthMonth = dob.getUTCMonth()
  const birthDay = dob.getUTCDate()
  if (refMonth < birthMonth || (refMonth === birthMonth && refDay < birthDay)) {
    age -= 1
  }
  return age >= 0 ? age : null
}

// ============ ADDRESS SYNC ============

export function copyAddress(src?: Partial<EmployeeAddress> | null): EmployeeAddress {
  return {
    line1: src?.line1 ?? '',
    line2: src?.line2 ?? '',
    city: src?.city ?? '',
    district: src?.district ?? '',
    state: src?.state ?? '',
    postalCode: src?.postalCode ?? '',
    country: src?.country ?? 'India',
  }
}

export function syncCurrentAddress(
  permanent: Partial<EmployeeAddress> | undefined,
  current: Partial<EmployeeAddress> | undefined,
  sameAsPermanent: boolean
): Partial<EmployeeAddress> {
  if (!sameAsPermanent) return current ?? {}
  return copyAddress(permanent)
}

// ============ SCHEMAS ============

const mobileRegex = /^\+?\d{7,15}$/
const employeeCodeRegex = /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/
const postalCodeRegex = /^[A-Za-z0-9][A-Za-z0-9 -]{2,11}$/

export const addressDraftSchema = z.object({
  line1: z.string().max(200).optional(),
  line2: z.string().max(200).optional().nullable(),
  city: z.string().max(100).optional(),
  district: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  postalCode: z.string().max(20).optional(),
  country: z.string().max(100).optional(),
})

export const addressCompleteSchema = z.object({
  line1: z.string().trim().min(1, 'Address line 1 is required').max(200),
  line2: z.string().trim().max(200).optional().nullable(),
  city: z.string().trim().min(1, 'City is required').max(100),
  district: z.string().trim().min(1, 'District is required').max(100),
  state: z.string().trim().min(1, 'State is required').max(100),
  postalCode: z
    .string()
    .trim()
    .min(3, 'Postal code is required')
    .max(12)
    .regex(postalCodeRegex, 'Enter a valid postal code'),
  country: z.string().trim().min(1, 'Country is required').max(100),
})

export const emergencyContactDraftSchema = z.object({
  name: z.string().max(120).optional(),
  relationship: z.string().max(80).optional(),
  mobile: z.string().max(24).optional(),
})

export const emergencyContactCompleteSchema = z.object({
  name: z.string().trim().min(1, 'Contact name is required').max(120),
  relationship: z.string().trim().min(1, 'Relationship is required').max(80),
  mobile: z
    .string()
    .transform(normalizeMobile)
    .refine((v) => mobileRegex.test(v), 'Enter a valid mobile number (7–15 digits)'),
})

export const employeeDraftPayloadSchema = z.object({
  employeeCode: z.string().max(40).optional(),
  firstName: z.string().max(100).optional(),
  middleName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  preferredName: z.string().max(100).optional(),
  dateOfBirth: z.string().max(20).optional(),
  gender: z.string().max(40).optional(),
  maritalStatus: z.string().max(40).optional(),
  bloodGroup: z.string().max(16).optional(),
  primaryCompanyId: z.string().max(64).optional(),
  companyIds: z.array(z.string().max(64)).max(20).optional(),
  officialEmail: z.string().max(160).optional(),
  primaryMobile: z.string().max(24).optional(),
  personalEmail: z.string().max(160).optional(),
  alternateMobile: z.string().max(24).optional(),
  permanentAddress: addressDraftSchema.optional(),
  currentAddress: addressDraftSchema.optional(),
  sameAsPermanent: z.boolean().optional(),
  emergencyContacts: z.array(emergencyContactDraftSchema).max(5).optional(),
})

export const employeeDraftCreateSchema = z.object({
  currentStep: z.number().int().min(1).max(5).optional(),
  data: employeeDraftPayloadSchema.optional(),
})

export const employeeDraftUpdateSchema = z.object({
  currentStep: z.number().int().min(1).max(5).optional(),
  expectedVersion: z.number().int().min(1),
  data: employeeDraftPayloadSchema,
})

export const employeeRegistrationCompleteSchema = z
  .object({
    employeeCode: z
      .string()
      .transform(normalizeEmployeeCode)
      .refine((v) => employeeCodeRegex.test(v), 'Employee ID must be 2–40 alphanumeric characters (._- allowed)'),
    firstName: z.string().transform(normalizeText).refine((v) => v.length >= 1 && v.length <= 100, 'First name is required'),
    middleName: z.string().transform(normalizeText).optional().default(''),
    lastName: z.string().transform(normalizeText).refine((v) => v.length >= 1 && v.length <= 100, 'Last name is required'),
    preferredName: z.string().transform(normalizeText).optional().default(''),
    dateOfBirth: z
      .string()
      .trim()
      .refine((v) => parseIsoDateOnly(v) !== null, 'Valid date of birth is required (YYYY-MM-DD)')
      .refine((v) => calculateAge(v) !== null, 'Date of birth cannot be in the future'),
    gender: z.enum(EMPLOYEE_GENDERS, { message: 'Select a valid gender' }),
    maritalStatus: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? v : undefined))
      .refine(
        (v) => !v || (EMPLOYEE_MARITAL_STATUSES as readonly string[]).includes(v),
        'Select a valid marital status'
      ),
    bloodGroup: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? v : undefined))
      .refine(
        (v) => !v || (EMPLOYEE_BLOOD_GROUPS as readonly string[]).includes(v),
        'Select a valid blood group'
      ),
    primaryCompanyId: z.string().trim().min(1, 'Select a primary company'),
    companyIds: z.array(z.string().trim().min(1)).optional().default([]),
    officialEmail: z
      .string()
      .transform(normalizeEmail)
      .refine((v) => z.string().email().safeParse(v).success, 'Enter a valid official email address'),
    primaryMobile: z
      .string()
      .transform(normalizeMobile)
      .refine((v) => mobileRegex.test(v), 'Enter a valid primary mobile number (7–15 digits)'),
    personalEmail: z
      .string()
      .optional()
      .transform((v) => normalizeEmail(v))
      .refine(
        (v) => !v || z.string().email().safeParse(v).success,
        'Enter a valid personal email address'
      ),
    alternateMobile: z
      .string()
      .optional()
      .transform((v) => normalizeMobile(v))
      .refine((v) => !v || mobileRegex.test(v), 'Enter a valid alternate mobile number (7–15 digits)'),
    permanentAddress: addressCompleteSchema,
    sameAsPermanent: z.boolean().optional().default(false),
    currentAddress: addressDraftSchema.optional(),
    emergencyContacts: z
      .array(emergencyContactCompleteSchema)
      .min(1, 'At least one emergency contact is required')
      .max(5, 'Maximum 5 emergency contacts allowed'),
  })
  .superRefine((val, ctx) => {
    const resolvedCurrent = val.sameAsPermanent ? val.permanentAddress : val.currentAddress
    const check = addressCompleteSchema.safeParse(resolvedCurrent ?? {})
    if (!check.success) {
      for (const issue of check.error.issues) {
        ctx.addIssue({
          code: 'custom',
          path: ['currentAddress', ...issue.path],
          message: issue.message,
        })
      }
    }
    if (val.alternateMobile && val.alternateMobile === val.primaryMobile) {
      ctx.addIssue({
        code: 'custom',
        path: ['alternateMobile'],
        message: 'Alternate mobile must be different from primary mobile',
      })
    }
    if (val.personalEmail && val.personalEmail === val.officialEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['personalEmail'],
        message: 'Personal email should be different from official email',
      })
    }
  })

export type ValidatedEmployeeRegistration = z.infer<typeof employeeRegistrationCompleteSchema> & {
  resolvedCurrentAddress: EmployeeAddress
  normalizedCompanyIds: string[]
  displayName: string
}

export function validateCompleteRegistration(
  payload: unknown
): { ok: true; data: ValidatedEmployeeRegistration } | { ok: false; fieldErrors: Record<string, string>; message: string } {
  const parsed = employeeRegistrationCompleteSchema.safeParse(payload)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || 'form'
      if (!fieldErrors[key]) fieldErrors[key] = issue.message
    }
    return {
      ok: false,
      fieldErrors,
      message: parsed.error.issues[0]?.message || 'Please complete all required fields',
    }
  }
  const d = parsed.data
  const resolvedCurrentAddress = d.sameAsPermanent
    ? copyAddress(d.permanentAddress)
    : copyAddress(d.currentAddress)
  const normalizedCompanyIds = Array.from(new Set([d.primaryCompanyId, ...(d.companyIds ?? [])]))
  const displayName = buildDisplayName(d)
  return {
    ok: true,
    data: {
      ...d,
      resolvedCurrentAddress,
      normalizedCompanyIds,
      displayName,
    },
  }
}

export interface MissingFieldItem {
  step: number
  label: string
  path: string
}

export function getMissingRequiredFields(payload: EmployeeRegistrationPayload): MissingFieldItem[] {
  const missing: MissingFieldItem[] = []
  if (!normalizeEmployeeCode(payload.employeeCode)) {
    missing.push({ step: 1, label: 'Employee ID', path: 'employeeCode' })
  }
  if (!normalizeText(payload.firstName)) {
    missing.push({ step: 1, label: 'First name', path: 'firstName' })
  }
  if (!normalizeText(payload.lastName)) {
    missing.push({ step: 1, label: 'Last name', path: 'lastName' })
  }
  if (!payload.dateOfBirth || parseIsoDateOnly(payload.dateOfBirth) === null) {
    missing.push({ step: 1, label: 'Date of birth', path: 'dateOfBirth' })
  }
  if (!payload.gender || !(EMPLOYEE_GENDERS as readonly string[]).includes(payload.gender)) {
    missing.push({ step: 1, label: 'Gender', path: 'gender' })
  }
  if (!payload.primaryCompanyId?.trim()) {
    missing.push({ step: 1, label: 'Primary company', path: 'primaryCompanyId' })
  }

  if (!normalizeEmail(payload.officialEmail)) {
    missing.push({ step: 2, label: 'Official email', path: 'officialEmail' })
  }
  if (!normalizeMobile(payload.primaryMobile)) {
    missing.push({ step: 2, label: 'Primary mobile', path: 'primaryMobile' })
  }

  const perm = payload.permanentAddress ?? {}
  if (!normalizeText(perm.line1)) missing.push({ step: 3, label: 'Permanent address line 1', path: 'permanentAddress.line1' })
  if (!normalizeText(perm.city)) missing.push({ step: 3, label: 'Permanent city', path: 'permanentAddress.city' })
  if (!normalizeText(perm.district)) missing.push({ step: 3, label: 'Permanent district', path: 'permanentAddress.district' })
  if (!normalizeText(perm.state)) missing.push({ step: 3, label: 'Permanent state', path: 'permanentAddress.state' })
  if (!normalizeText(perm.postalCode)) missing.push({ step: 3, label: 'Permanent postal code', path: 'permanentAddress.postalCode' })
  if (!normalizeText(perm.country)) missing.push({ step: 3, label: 'Permanent country', path: 'permanentAddress.country' })

  if (!payload.sameAsPermanent) {
    const curr = payload.currentAddress ?? {}
    if (!normalizeText(curr.line1)) missing.push({ step: 3, label: 'Current address line 1', path: 'currentAddress.line1' })
    if (!normalizeText(curr.city)) missing.push({ step: 3, label: 'Current city', path: 'currentAddress.city' })
    if (!normalizeText(curr.district)) missing.push({ step: 3, label: 'Current district', path: 'currentAddress.district' })
    if (!normalizeText(curr.state)) missing.push({ step: 3, label: 'Current state', path: 'currentAddress.state' })
    if (!normalizeText(curr.postalCode)) missing.push({ step: 3, label: 'Current postal code', path: 'currentAddress.postalCode' })
    if (!normalizeText(curr.country)) missing.push({ step: 3, label: 'Current country', path: 'currentAddress.country' })
  }

  const contacts = payload.emergencyContacts ?? []
  const validContact = contacts.find(
    (c) =>
      normalizeText(c.name) &&
      normalizeText(c.relationship) &&
      mobileRegex.test(normalizeMobile(c.mobile))
  )
  if (!validContact) {
    missing.push({ step: 4, label: 'At least one complete emergency contact', path: 'emergencyContacts' })
  }

  return missing
}

export function mergeDraftPayload(
  existing: unknown,
  patch: EmployeeRegistrationPayload
): EmployeeRegistrationPayload {
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as EmployeeRegistrationPayload)
      : {}

  const mergedSame = patch.sameAsPermanent !== undefined ? patch.sameAsPermanent : Boolean(base.sameAsPermanent)
  const mergedPermanent =
    patch.permanentAddress !== undefined
      ? { ...(base.permanentAddress ?? {}), ...patch.permanentAddress }
      : base.permanentAddress
  const mergedCurrentRaw =
    patch.currentAddress !== undefined
      ? { ...(base.currentAddress ?? {}), ...patch.currentAddress }
      : base.currentAddress

  return {
    ...base,
    ...patch,
    sameAsPermanent: mergedSame,
    permanentAddress: mergedPermanent,
    currentAddress: mergedSame ? copyAddress(mergedPermanent) : mergedCurrentRaw,
    emergencyContacts:
      patch.emergencyContacts !== undefined ? patch.emergencyContacts : base.emergencyContacts,
  }
}

// ============ PHOTO MAGIC-BYTE VALIDATION ============

export function detectImageMime(bytes: Uint8Array): AllowedPhotoMime | null {
  if (bytes.byteLength < 12) return null
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png'
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  return null
}
