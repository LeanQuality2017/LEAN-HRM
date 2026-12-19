import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import {
  STUDENT_ACADEMIC_STATUSES,
  STUDENT_AVAILABILITY_STATUSES,
  STUDENT_CTC_FREQUENCIES,
  STUDENT_DRAFT_STEPS,
  STUDENT_EDUCATION_LEVELS,
  STUDENT_EXPERIENCE_TYPES,
  STUDENT_GENDERS,
  STUDENT_GRADING_SYSTEMS,
  STUDENT_ID_CORRECTION_REASON_MIN,
  STUDENT_REGISTRATION_SOURCES,
  STUDENT_SKILL_PROFICIENCIES,
  STUDENT_STATUSES,
  STUDENT_TRAINING_MODES,
} from '@/lib/constants'
import { parseNonNegativeMoney } from '@/lib/institute/money'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const PHONE_RE = /^\+?\d{7,15}$/
const POSTAL_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{2,14}$/

function nullableNumberInput<T extends z.ZodType<number, unknown>>(schema: T) {
  return z.preprocess((value) => {
    if (value === undefined) return undefined
    if (value === null) return null
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed === '') return null
      const parsed = Number(trimmed)
      return Number.isFinite(parsed) ? parsed : Number.NaN
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return Number.NaN
    }
    return value
  }, schema.nullish())
}

export const studentCodeSchema = z
  .string()
  .trim()
  .min(1, 'Student ID is required')
  .max(64, 'Student ID cannot exceed 64 characters')

export const studentNameSchema = z
  .string()
  .trim()
  .min(1, 'Full Name is required')
  .max(120, 'Full Name cannot exceed 120 characters')

export const studentEmailSchema = z
  .string()
  .trim()
  .email('Enter a valid email address.')
  .max(120, 'Email cannot exceed 120 characters')
  .transform((v) => v.toLowerCase())

export const optionalStudentEmailSchema = z
  .union([
    z.string().trim().length(0).transform(() => null),
    studentEmailSchema,
  ])
  .nullish()

export function normalizePhoneNumber(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-()]/g, '')
  if (!PHONE_RE.test(cleaned)) {
    throw new Error('Enter a valid phone number (7 to 15 digits, optional leading +)')
  }
  return cleaned
}

export const requiredPhoneSchema = z
  .string()
  .trim()
  .min(1, 'Primary mobile number is required')
  .max(30, 'Phone number cannot exceed 30 characters')
  .superRefine((val, ctx) => {
    try {
      normalizePhoneNumber(val)
    } catch (err) {
      ctx.addIssue({
        code: 'custom',
        message: err instanceof Error ? err.message : 'Invalid phone number',
      })
    }
  })
  .transform((val) => normalizePhoneNumber(val))

export const optionalPhoneSchema = z
  .union([
    z.string().trim().length(0).transform(() => null),
    z
      .string()
      .trim()
      .max(30, 'Phone number cannot exceed 30 characters')
      .superRefine((val, ctx) => {
        try {
          normalizePhoneNumber(val)
        } catch (err) {
          ctx.addIssue({
            code: 'custom',
            message: err instanceof Error ? err.message : 'Invalid phone number',
          })
        }
      })
      .transform((val) => normalizePhoneNumber(val)),
  ])
  .nullish()

export function normalizePostalCode(raw: string): string {
  const trimmed = raw.trim()
  if (!POSTAL_RE.test(trimmed)) {
    throw new Error('Enter a valid postal / PIN code (3 to 15 characters)')
  }
  return trimmed
}

export const optionalPostalCodeSchema = z
  .union([
    z.string().trim().length(0).transform(() => null),
    z
      .string()
      .trim()
      .max(15, 'Postal / PIN code cannot exceed 15 characters')
      .superRefine((val, ctx) => {
        try {
          normalizePostalCode(val)
        } catch (err) {
          ctx.addIssue({
            code: 'custom',
            message: err instanceof Error ? err.message : 'Invalid postal code',
          })
        }
      })
      .transform((val) => normalizePostalCode(val)),
  ])
  .nullish()

export function parseCalendarDate(raw: string): Date {
  const trimmed = raw.trim()
  const datePart = trimmed.length >= 10 && ISO_DATE_RE.test(trimmed.slice(0, 10))
    ? trimmed.slice(0, 10)
    : trimmed
  if (!ISO_DATE_RE.test(datePart)) {
    throw new Error('Date must be in YYYY-MM-DD format')
  }
  const [year, month, day] = datePart.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error('Date is not a valid calendar date')
  }
  return parsed
}

export function formatCalendarDate(date: Date | string | null | undefined): string | null {
  if (!date) return null
  if (date instanceof Date) {
    return date.toISOString().slice(0, 10)
  }
  return String(date).slice(0, 10)
}

export const optionalDateStringSchema = z
  .union([
    z.string().trim().length(0).transform(() => null),
    z
      .string()
      .trim()
      .superRefine((val, ctx) => {
        try {
          parseCalendarDate(val)
        } catch (err) {
          ctx.addIssue({
            code: 'custom',
            message: err instanceof Error ? err.message : 'Invalid date',
          })
        }
      })
      .transform((val) => parseCalendarDate(val).toISOString().slice(0, 10)),
  ])
  .nullish()

export const optionalDobStringSchema = optionalDateStringSchema.superRefine((val, ctx) => {
  if (!val) return
  const todayUtc = new Date().toISOString().slice(0, 10)
  if (val > todayUtc) {
    ctx.addIssue({
      code: 'custom',
      message: 'Date of birth cannot be in the future',
    })
  }
})

function validateHttpUrl(raw: string): string {
  const trimmed = raw.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Enter a valid URL starting with http:// or https://')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL must start with http:// or https://')
  }
  return trimmed
}

export const optionalHttpUrlSchema = z
  .union([
    z.string().trim().length(0).transform(() => null),
    z
      .string()
      .trim()
      .max(300, 'URL cannot exceed 300 characters')
      .superRefine((val, ctx) => {
        try {
          validateHttpUrl(val)
        } catch (err) {
          ctx.addIssue({
            code: 'custom',
            message: err instanceof Error ? err.message : 'Invalid URL',
          })
        }
      })
      .transform((val) => validateHttpUrl(val)),
  ])
  .nullish()

export function optionalShortString(max = 120) {
  return z
    .string()
    .trim()
    .max(max, `Maximum ${max} characters allowed`)
    .transform((v) => (v === '' ? null : v))
    .nullish()
}

export function normalizeSkillName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function deduplicateStringArray(values: readonly string[] | null | undefined): string[] {
  if (!values) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of values) {
    const cleaned = raw.trim().replace(/\s+/g, ' ')
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(cleaned)
  }
  return result
}

export const stringListSchema = z
  .array(z.string().trim().min(1).max(80))
  .max(50, 'Maximum 50 entries allowed')
  .transform((arr) => deduplicateStringArray(arr))

const optionalMoneyInput = z
  .union([z.string(), z.number(), z.instanceof(Prisma.Decimal)])
  .nullish()
  .superRefine((input, ctx) => {
    if (input === undefined || input === null) return
    if (typeof input === 'string' && input.trim() === '') return
    try {
      parseNonNegativeMoney(input, 'CTC amount')
    } catch (err) {
      ctx.addIssue({
        code: 'custom',
        message: err instanceof Error ? err.message : 'Invalid CTC amount',
      })
    }
  })
  .transform((input): string | null | undefined => {
    if (input === undefined) return undefined
    if (input === null || (typeof input === 'string' && input.trim() === '')) return null
    return parseNonNegativeMoney(input, 'CTC amount').toFixed(2)
  })

const optionalDecimalScoreInput = z
  .union([z.string(), z.number(), z.instanceof(Prisma.Decimal)])
  .nullish()
  .superRefine((input, ctx) => {
    if (input === undefined || input === null) return
    if (typeof input === 'string' && input.trim() === '') return
    const text = input instanceof Prisma.Decimal ? input.toString() : String(input).trim()
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Score must be a non-negative number with up to 2 decimal places',
      })
    }
  })
  .transform((input): string | null | undefined => {
    if (input === undefined) return undefined
    if (input === null || (typeof input === 'string' && input.trim() === '')) return null
    const text = input instanceof Prisma.Decimal ? input.toString() : String(input).trim()
    return new Prisma.Decimal(text).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2)
  })

const optionalExperienceYearsInput = z
  .union([z.string(), z.number(), z.instanceof(Prisma.Decimal)])
  .nullish()
  .superRefine((input, ctx) => {
    if (input === undefined || input === null) return
    if (typeof input === 'string' && input.trim() === '') return
    const text = input instanceof Prisma.Decimal ? input.toString() : String(input).trim()
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1})?$/.test(text)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Total experience must be a non-negative number with up to 1 decimal place',
      })
      return
    }
    const dec = new Prisma.Decimal(text)
    if (dec.greaterThan('60')) {
      ctx.addIssue({
        code: 'custom',
        message: 'Total experience cannot exceed 60 years',
      })
    }
  })
  .transform((input): string | null | undefined => {
    if (input === undefined) return undefined
    if (input === null || (typeof input === 'string' && input.trim() === '')) return null
    const text = input instanceof Prisma.Decimal ? input.toString() : String(input).trim()
    return new Prisma.Decimal(text).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP).toFixed(1)
  })

export const studentEducationItemSchema = z
  .object({
    id: optionalShortString(64),
    level: z.enum(STUDENT_EDUCATION_LEVELS),
    degreeName: optionalShortString(120),
    specialization: optionalShortString(120),
    institution: optionalShortString(160),
    boardOrUniversity: optionalShortString(160),
    startYear: nullableNumberInput(z.number().int().min(1950).max(2100)),
    passingYear: nullableNumberInput(z.number().int().min(1950).max(2100)),
    academicStatus: z.enum(STUDENT_ACADEMIC_STATUSES).nullish(),
    gradingSystem: z.enum(STUDENT_GRADING_SYSTEMS).nullish(),
    scoreValue: optionalDecimalScoreInput,
    maxScale: optionalDecimalScoreInput,
    activeBacklogs: nullableNumberInput(z.number().int().min(0).max(50)),
    remarks: optionalShortString(500),
    sortOrder: z.coerce.number().int().min(0).max(1000).optional(),
  })
  .superRefine((item, ctx) => {
    if (item.startYear != null && item.passingYear != null && item.passingYear < item.startYear) {
      ctx.addIssue({
        code: 'custom',
        path: ['passingYear'],
        message: 'Passing year cannot be earlier than start year',
      })
    }

    const score = item.scoreValue != null ? new Prisma.Decimal(item.scoreValue) : null
    const maxScale = item.maxScale != null ? new Prisma.Decimal(item.maxScale) : null

    if (score !== null && !item.gradingSystem) {
      ctx.addIssue({
        code: 'custom',
        path: ['gradingSystem'],
        message: 'Grading system is required when score is provided',
      })
      return
    }

    if (item.gradingSystem === 'PERCENTAGE') {
      if (score !== null && (score.lessThan(0) || score.greaterThan(100))) {
        ctx.addIssue({
          code: 'custom',
          path: ['scoreValue'],
          message: 'Percentage must be between 0 and 100',
        })
      }
      if (maxScale !== null && !maxScale.equals(100)) {
        ctx.addIssue({
          code: 'custom',
          path: ['maxScale'],
          message: 'Maximum scale for Percentage must be 100',
        })
      }
    } else if (item.gradingSystem === 'CGPA') {
      if (maxScale === null || maxScale.lessThanOrEqualTo(0) || maxScale.greaterThan(100)) {
        ctx.addIssue({
          code: 'custom',
          path: ['maxScale'],
          message: 'Maximum CGPA scale must be greater than 0 and at most 100',
        })
      } else if (score !== null && (score.lessThan(0) || score.greaterThan(maxScale))) {
        ctx.addIssue({
          code: 'custom',
          path: ['scoreValue'],
          message: `CGPA must be between 0 and ${maxScale.toString()}`,
        })
      }
    } else if (maxScale !== null && maxScale.lessThanOrEqualTo(0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxScale'],
        message: 'Maximum scale must be greater than 0',
      })
    }
  })

export const studentCareerPreferenceSchema = z
  .object({
    experienceType: z.enum(STUDENT_EXPERIENCE_TYPES).optional(),
    totalExperienceYears: optionalExperienceYearsInput,
    previousCompany: optionalShortString(160),
    previousDesignation: optionalShortString(120),
    currentCtcAmount: optionalMoneyInput,
    currentCtcFrequency: z.enum(STUDENT_CTC_FREQUENCIES).nullish(),
    expectedCtcAmount: optionalMoneyInput,
    expectedCtcFrequency: z.enum(STUDENT_CTC_FREQUENCIES).nullish(),
    preferredJobRoles: stringListSchema.optional(),
    preferredLocations: stringListSchema.optional(),
    willingToRelocate: z.boolean().nullish(),
    availabilityStatus: z.enum(STUDENT_AVAILABILITY_STATUSES).nullish(),
    noticePeriodDays: nullableNumberInput(z.number().int().min(0).max(365)),
    remarks: optionalShortString(1000),
  })
  .superRefine((pref, ctx) => {
    if (pref.currentCtcAmount != null && !pref.currentCtcFrequency) {
      ctx.addIssue({
        code: 'custom',
        path: ['currentCtcFrequency'],
        message: 'Specify whether current CTC is ANNUAL or MONTHLY',
      })
    }
    if (pref.expectedCtcAmount != null && !pref.expectedCtcFrequency) {
      ctx.addIssue({
        code: 'custom',
        path: ['expectedCtcFrequency'],
        message: 'Specify whether expected CTC is ANNUAL or MONTHLY',
      })
    }
  })

export const studentSkillItemSchema = z.object({
  id: optionalShortString(64),
  name: z
    .string()
    .trim()
    .min(1, 'Skill name is required')
    .max(80, 'Skill name cannot exceed 80 characters')
    .transform((v) => v.replace(/\s+/g, ' ')),
  category: optionalShortString(80),
  proficiencyLevel: z.enum(STUDENT_SKILL_PROFICIENCIES).nullish(),
  duration: optionalShortString(64),
})

export const studentSkillListSchema = z
  .array(studentSkillItemSchema)
  .max(100, 'Maximum 100 skills allowed')
  .superRefine((skills, ctx) => {
    const seen = new Set<string>()
    for (let i = 0; i < skills.length; i++) {
      const key = normalizeSkillName(skills[i].name)
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'name'],
          message: `Duplicate skill "${skills[i].name}" (case/whitespace variants are not allowed)`,
        })
      }
      seen.add(key)
    }
  })

export const studentCertificationItemSchema = z.object({
  id: optionalShortString(64),
  name: z
    .string()
    .trim()
    .min(1, 'Certification name is required')
    .max(120, 'Certification name cannot exceed 120 characters'),
  provider: optionalShortString(120),
  completionDate: optionalDateStringSchema,
  credentialId: optionalShortString(120),
  remarks: optionalShortString(500),
})

export const studentTrainingSectionSchema = z.object({
  courseId: optionalShortString(64),
  batchId: optionalShortString(64),
  enrolledAt: optionalDateStringSchema,
  trainingMode: z.enum(STUDENT_TRAINING_MODES).nullish(),
  status: z.enum(STUDENT_STATUSES).optional(),
})

const studentProfileFieldsBase = {
  dateOfBirth: optionalDobStringSchema,
  gender: z.enum(STUDENT_GENDERS).nullish(),
  registrationDate: optionalDateStringSchema,
  registrationSource: z.enum(STUDENT_REGISTRATION_SOURCES).nullish(),
  registrationSourceOther: optionalShortString(160),
  internalRemarks: optionalShortString(2000),

  email: optionalStudentEmailSchema,
  alternatePhone: optionalPhoneSchema,
  addressLine1: optionalShortString(200),
  addressLine2: optionalShortString(200),
  city: optionalShortString(100),
  district: optionalShortString(100),
  state: optionalShortString(100),
  postalCode: optionalPostalCodeSchema,
  country: optionalShortString(100),
  emergencyContactName: optionalShortString(120),
  emergencyContactRelation: optionalShortString(80),
  emergencyContactPhone: optionalPhoneSchema,

  qualification: optionalShortString(120),
  courseId: optionalShortString(64),
  batchId: optionalShortString(64),
  enrolledAt: optionalDateStringSchema,
  trainingMode: z.enum(STUDENT_TRAINING_MODES).nullish(),
  status: z.enum(STUDENT_STATUSES).optional(),

  languagesKnown: stringListSchema.optional(),
  linkedinUrl: optionalHttpUrlSchema,
  githubUrl: optionalHttpUrlSchema,
  portfolioUrl: optionalHttpUrlSchema,

  educations: z.array(studentEducationItemSchema).max(20).optional(),
  careerPreference: studentCareerPreferenceSchema.nullish(),
  skills: studentSkillListSchema.optional(),
  certifications: z.array(studentCertificationItemSchema).max(30).optional(),
}

function validateRegistrationSourceOther(
  data: { registrationSource?: string | null; registrationSourceOther?: string | null },
  ctx: z.RefinementCtx
) {
  if (data.registrationSource === 'OTHER' && !data.registrationSourceOther?.trim()) {
    ctx.addIssue({
      code: 'custom',
      path: ['registrationSourceOther'],
      message: 'Please specify registration source details when Other is selected',
    })
  }
}

/**
 * Legacy-compatible student creation schema for POST /api/students.
 * Keeps `phone` optional for existing AddStudentButton and Phase 01 tests while validating all supplied Phase 02A fields.
 */
export const studentCreateSchema = z
  .object({
    companyId: optionalShortString(64).transform((v) => v ?? undefined),
    code: studentCodeSchema,
    name: studentNameSchema,
    phone: optionalPhoneSchema,
    ...studentProfileFieldsBase,
  })
  .superRefine(validateRegistrationSourceOther)

/**
 * Profile update schema for PATCH /api/students and PATCH /api/students/[id].
 * Note: Student ID (`code`) changes are rejected at route level after final submission.
 */
export const studentUpdateSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime().optional(),
    code: studentCodeSchema.optional(),
    name: studentNameSchema.optional(),
    phone: optionalPhoneSchema,
    ...studentProfileFieldsBase,
  })
  .superRefine(validateRegistrationSourceOther)

/**
 * Draft payload schema: allows incomplete/partial fields across steps,
 * while validating format & bounds for any supplied values.
 */
export const studentDraftPayloadSchema = z
  .object({
    code: z
      .union([
        z.string().trim().length(0).transform(() => null),
        studentCodeSchema,
      ])
      .nullish(),
    name: z
      .union([
        z.string().trim().length(0).transform(() => null),
        studentNameSchema,
      ])
      .nullish(),
    phone: optionalPhoneSchema,
    ...studentProfileFieldsBase,
  })

export const studentDraftCreateSchema = z.object({
  companyId: optionalShortString(64).transform((v) => v ?? undefined),
  currentStep: z.enum(STUDENT_DRAFT_STEPS).optional(),
  data: studentDraftPayloadSchema.optional(),
})

export const studentDraftUpdateSchema = z.object({
  expectedVersion: z.coerce.number().int().positive().optional(),
  currentStep: z.enum(STUDENT_DRAFT_STEPS).optional(),
  data: studentDraftPayloadSchema,
})

/**
 * Final submission validation schema: enforces mandatory essential fields
 * (Manual Student ID, Full Name, Primary Mobile Number) and conditional registrationSourceOther.
 */
export const studentFinalSubmitSchema = z
  .object({
    code: studentCodeSchema,
    name: studentNameSchema,
    phone: requiredPhoneSchema,
    ...studentProfileFieldsBase,
  })
  .superRefine(validateRegistrationSourceOther)

export const studentDraftSubmitRequestSchema = z.object({
  expectedVersion: z.coerce.number().int().positive().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
})

export const studentIdCorrectionSchema = z.object({
  newCode: studentCodeSchema,
  reason: z
    .string()
    .trim()
    .min(
      STUDENT_ID_CORRECTION_REASON_MIN,
      `Correction reason must be at least ${STUDENT_ID_CORRECTION_REASON_MIN} characters`
    )
    .max(500, 'Correction reason cannot exceed 500 characters'),
})

export interface ValidationIssueItem {
  field: string
  message: string
}

/**
 * Parses input with a Zod schema and throws ApiError(400) with structured field-level issues on failure.
 */
export function validateStudentBody<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issues: ValidationIssueItem[] = result.error.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }))
    const first = issues[0]
    const prefix = first && first.field !== 'body' ? `${first.field}: ` : ''
    throw new ApiError(400, `${prefix}${first?.message || 'Invalid input'}`, {
      field: first?.field ?? 'body',
      issues,
    })
  }
  return result.data
}

export type StudentEducationInput = z.infer<typeof studentEducationItemSchema>
export type StudentCareerPreferenceInput = z.infer<typeof studentCareerPreferenceSchema>
export type StudentSkillInput = z.infer<typeof studentSkillItemSchema>
export type StudentCertificationInput = z.infer<typeof studentCertificationItemSchema>
export type StudentDraftPayloadInput = z.infer<typeof studentDraftPayloadSchema>
export type StudentFinalSubmitInput = z.infer<typeof studentFinalSubmitSchema>
