import { z } from 'zod'
import {
  EMPLOYMENT_REASON_MIN,
  EMPLOYMENT_TYPES,
  PROBATION_STATUS,
  PROBATION_STATUSES,
  WORK_MODES,
  type ProbationStatus,
} from '@/lib/constants'

// ============ PURE NORMALIZATION & VALIDATION HELPERS (NO DB IMPORT) ============

export function normalizeMasterName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function cleanOptionalText(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null
  const cleaned = raw.trim().replace(/\s+/g, ' ')
  return cleaned.length > 0 ? cleaned : null
}

const isoDateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/

export function parseIsoDateStrict(raw: string | null | undefined): Date | null {
  if (!raw || !isoDateOnlyRegex.test(raw.trim())) return null
  const s = raw.trim()
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null
  }
  return dt
}

export function toIsoDateOnly(d: Date | string | null | undefined): string | null {
  if (!d) return null
  if (typeof d === 'string') {
    if (isoDateOnlyRegex.test(d.trim().slice(0, 10))) return d.trim().slice(0, 10)
    const parsed = new Date(d)
    if (Number.isNaN(parsed.getTime())) return null
    return parsed.toISOString().slice(0, 10)
  }
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 10)
}

/**
 * Returns true if effectiveDateIso is strictly after todayIso (YYYY-MM-DD).
 * Future-dated employment changes are recorded as scheduled without prematurely
 * overwriting active assignment fields.
 */
export function isFutureEffectiveDate(effectiveDateIso: string, todayIso: string): boolean {
  return effectiveDateIso.slice(0, 10) > todayIso.slice(0, 10)
}

/**
 * Detects whether setting `employeeId -> managerId` would create a self-reference
 * or circular reporting chain inside a company assignment graph.
 */
export function wouldCreateAssignmentCycle(
  employeeId: string,
  managerId: string | null | undefined,
  edges: ReadonlyArray<{ employeeId: string; managerId: string | null }>
): boolean {
  if (!managerId) return false
  if (managerId === employeeId) return true

  const parentMap = new Map<string, string | null>()
  for (const edge of edges) {
    parentMap.set(edge.employeeId, edge.managerId)
  }

  const visited = new Set<string>([employeeId])
  let cursor: string | null | undefined = managerId
  while (cursor) {
    if (visited.has(cursor)) return true
    visited.add(cursor)
    cursor = parentMap.get(cursor) ?? null
  }
  return false
}

/**
 * Validates chronological consistency between original group joining date
 * and a company-specific joining date.
 */
export function validateJoiningDates(input: {
  groupJoinedAt?: string | null
  companyJoinedAt?: string | null
}): string | null {
  const g = parseIsoDateStrict(input.groupJoinedAt ?? null)
  const c = parseIsoDateStrict(input.companyJoinedAt ?? null)
  if (input.groupJoinedAt && !g) return 'Invalid group joining date (expected YYYY-MM-DD)'
  if (input.companyJoinedAt && !c) return 'Invalid company joining date (expected YYYY-MM-DD)'
  if (g && c && c.getTime() < g.getTime()) {
    return 'Company joining date cannot be earlier than original group joining date'
  }
  return null
}

/**
 * Manual & flexible probation validation (owner final decision 2026-12-21):
 * - NO fixed 3-month or 6-month default.
 * - NO automatic confirmation from elapsed dates.
 * - Chronological consistency only.
 */
export function validateProbationDates(input: {
  status: ProbationStatus
  startDate?: string | null
  endDate?: string | null
  confirmedAt?: string | null
}): string | null {
  const start = parseIsoDateStrict(input.startDate ?? null)
  const end = parseIsoDateStrict(input.endDate ?? null)
  const confirmed = parseIsoDateStrict(input.confirmedAt ?? null)

  if (input.startDate && !start) return 'Invalid probation start date (expected YYYY-MM-DD)'
  if (input.endDate && !end) return 'Invalid probation end date (expected YYYY-MM-DD)'
  if (input.confirmedAt && !confirmed) return 'Invalid confirmation date (expected YYYY-MM-DD)'

  if (start && end && end.getTime() < start.getTime()) {
    return 'Probation end date cannot be earlier than probation start date'
  }
  if (start && confirmed && confirmed.getTime() < start.getTime()) {
    return 'Confirmation date cannot be earlier than probation start date'
  }
  if (input.status === PROBATION_STATUS.CONFIRMED && !confirmed) {
    return 'Confirmation date is required when marking probation as confirmed'
  }
  if (input.status === PROBATION_STATUS.EXTENDED && !end) {
    return 'New probation end date is required when extending probation'
  }
  if (
    input.status !== PROBATION_STATUS.CONFIRMED &&
    input.confirmedAt
  ) {
    return 'Confirmation date is only valid when probation status is Confirmed'
  }
  return null
}

// ============ ZOD SCHEMAS ============

const optionalCodeSchema = z
  .string()
  .max(30, 'Code cannot exceed 30 characters')
  .optional()
  .nullable()
  .transform((v) => cleanOptionalText(v))

const optionalDescriptionSchema = z
  .string()
  .max(300, 'Description cannot exceed 300 characters')
  .optional()
  .nullable()
  .transform((v) => cleanOptionalText(v))

export const departmentMasterCreateSchema = z
  .object({
    companyId: z.string().min(1, 'Company is required'),
    name: z
      .string()
      .trim()
      .min(1, 'Department name is required')
      .max(100, 'Department name cannot exceed 100 characters'),
    code: optionalCodeSchema,
    description: optionalDescriptionSchema,
  })
  .strict()

export const departmentMasterUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Department name is required')
      .max(100, 'Department name cannot exceed 100 characters')
      .optional(),
    code: optionalCodeSchema,
    description: optionalDescriptionSchema,
    isActive: z.boolean().optional(),
  })
  .strict()

export const designationMasterCreateSchema = z
  .object({
    companyId: z.string().min(1, 'Company is required'),
    name: z
      .string()
      .trim()
      .min(1, 'Designation name is required')
      .max(100, 'Designation name cannot exceed 100 characters'),
    code: optionalCodeSchema,
    description: optionalDescriptionSchema,
  })
  .strict()

export const designationMasterUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Designation name is required')
      .max(100, 'Designation name cannot exceed 100 characters')
      .optional(),
    code: optionalCodeSchema,
    description: optionalDescriptionSchema,
    isActive: z.boolean().optional(),
  })
  .strict()

export const officeLocationMasterCreateSchema = z
  .object({
    companyId: z.string().min(1, 'Company is required'),
    name: z
      .string()
      .trim()
      .min(1, 'Location name is required')
      .max(100, 'Location name cannot exceed 100 characters'),
    code: optionalCodeSchema,
    city: z.string().trim().min(1, 'City is required').max(80),
    state: z.string().trim().min(1, 'State is required').max(80),
    country: z.string().trim().min(1, 'Country is required').max(80).default('India'),
    address: z
      .string()
      .max(300, 'Address cannot exceed 300 characters')
      .optional()
      .nullable()
      .transform((v) => cleanOptionalText(v)),
  })
  .strict()

export const officeLocationMasterUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Location name is required')
      .max(100, 'Location name cannot exceed 100 characters')
      .optional(),
    code: optionalCodeSchema,
    city: z.string().trim().min(1, 'City is required').max(80).optional(),
    state: z.string().trim().min(1, 'State is required').max(80).optional(),
    country: z.string().trim().min(1, 'Country is required').max(80).optional(),
    address: z
      .string()
      .max(300, 'Address cannot exceed 300 characters')
      .optional()
      .nullable()
      .transform((v) => cleanOptionalText(v)),
    isActive: z.boolean().optional(),
  })
  .strict()

const optionalDateStr = z
  .string()
  .optional()
  .nullable()
  .transform((v) => {
    if (v === undefined) return undefined
    if (v === null || v.trim() === '') return null
    return v.trim()
  })
  .refine(
    (v) => v === undefined || v === null || parseIsoDateStrict(v) !== null,
    'Enter a valid date (YYYY-MM-DD)'
  )

export const employmentAssignmentUpdateSchema = z
  .object({
    companyId: z.string().min(1, 'Company is required'),
    departmentId: z.string().optional().nullable(),
    designationId: z.string().optional().nullable(),
    designationText: z
      .string()
      .max(100, 'Designation cannot exceed 100 characters')
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : cleanOptionalText(v))),
    isPromotion: z.boolean().optional(),
    managerId: z.string().optional().nullable(),
    companyJoinedAt: optionalDateStr,
    groupJoinedAt: optionalDateStr,
    employmentType: z
      .enum(EMPLOYMENT_TYPES)
      .optional()
      .nullable(),
    locationId: z.string().optional().nullable(),
    workMode: z
      .enum(WORK_MODES)
      .optional()
      .nullable(),
    shiftId: z.string().optional().nullable(),
    effectiveDate: z
      .string()
      .trim()
      .refine((v) => parseIsoDateStrict(v) !== null, 'Valid effective date is required (YYYY-MM-DD)'),
    reason: z
      .string()
      .trim()
      .min(EMPLOYMENT_REASON_MIN, `Reason must be at least ${EMPLOYMENT_REASON_MIN} characters`)
      .max(500, 'Reason cannot exceed 500 characters'),
  })
  .strict()

export const employmentTransferSchema = z
  .object({
    targetCompanyId: z.string().min(1, 'Target company is required'),
    sourceCompanyId: z.string().optional().nullable(),
    deactivateSource: z.boolean().default(false),
    departmentId: z.string().optional().nullable(),
    designationId: z.string().optional().nullable(),
    designationText: z
      .string()
      .max(100)
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : cleanOptionalText(v))),
    managerId: z.string().optional().nullable(),
    companyJoinedAt: optionalDateStr,
    employmentType: z.enum(EMPLOYMENT_TYPES).optional().nullable(),
    locationId: z.string().optional().nullable(),
    workMode: z.enum(WORK_MODES).optional().nullable(),
    effectiveDate: z
      .string()
      .trim()
      .refine((v) => parseIsoDateStrict(v) !== null, 'Valid effective date is required (YYYY-MM-DD)'),
    reason: z
      .string()
      .trim()
      .min(EMPLOYMENT_REASON_MIN, `Reason must be at least ${EMPLOYMENT_REASON_MIN} characters`)
      .max(500, 'Reason cannot exceed 500 characters'),
  })
  .strict()

export const employmentProbationUpdateSchema = z
  .object({
    probationStatus: z.enum(PROBATION_STATUSES),
    probationStartDate: optionalDateStr.default(null),
    probationEndDate: optionalDateStr.default(null),
    probationConfirmedAt: optionalDateStr.default(null),
    probationNotes: z
      .string()
      .max(500, 'Notes cannot exceed 500 characters')
      .optional()
      .nullable()
      .transform((v) => cleanOptionalText(v)),
    effectiveDate: z
      .string()
      .trim()
      .refine((v) => parseIsoDateStrict(v) !== null, 'Valid effective date is required (YYYY-MM-DD)'),
    reason: z
      .string()
      .trim()
      .min(EMPLOYMENT_REASON_MIN, `Reason must be at least ${EMPLOYMENT_REASON_MIN} characters`)
      .max(500, 'Reason cannot exceed 500 characters'),
  })
  .strict()
