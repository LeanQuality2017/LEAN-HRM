import { z } from 'zod'
import { EMPLOYEE_EXPERIENCE_TYPES, todayISO } from '@/lib/constants'
import { cleanOptionalText, parseIsoDateStrict, toIsoDateOnly } from '@/lib/employees/employment-policy'

// ============ PURE VALIDATION & CALCULATION HELPERS (NO DB IMPORT) ============

export const MIN_YEAR_OF_PASSING = 1950
export const MAX_YEAR_OF_PASSING_OFFSET = 10

export function getMaxYearOfPassing(referenceYear: number = new Date().getUTCFullYear()): number {
  return referenceYear + MAX_YEAR_OF_PASSING_OFFSET
}

export const employeeEducationCreateSchema = z
  .object({
    qualification: z
      .string()
      .trim()
      .min(1, 'Qualification is required')
      .max(120, 'Qualification cannot exceed 120 characters'),
    specialization: z
      .string()
      .max(120, 'Specialization cannot exceed 120 characters')
      .optional()
      .nullable()
      .transform((v) => cleanOptionalText(v)),
    institution: z
      .string()
      .trim()
      .min(1, 'College / University is required')
      .max(160, 'College / University cannot exceed 160 characters'),
    yearOfPassing: z
      .number({ message: 'Year of passing must be a valid 4-digit year' })
      .int('Year of passing must be a whole year')
      .min(MIN_YEAR_OF_PASSING, `Year of passing must be ${MIN_YEAR_OF_PASSING} or later`)
      .max(getMaxYearOfPassing(), `Year of passing cannot exceed ${getMaxYearOfPassing()}`),
    isHighest: z.boolean().default(false),
  })
  .strict()

export const employeeEducationUpdateSchema = z
  .object({
    qualification: z
      .string()
      .trim()
      .min(1, 'Qualification is required')
      .max(120, 'Qualification cannot exceed 120 characters')
      .optional(),
    specialization: z
      .string()
      .max(120, 'Specialization cannot exceed 120 characters')
      .optional()
      .nullable()
      .transform((v) => (v === undefined ? undefined : cleanOptionalText(v))),
    institution: z
      .string()
      .trim()
      .min(1, 'College / University is required')
      .max(160, 'College / University cannot exceed 160 characters')
      .optional(),
    yearOfPassing: z
      .number({ message: 'Year of passing must be a valid 4-digit year' })
      .int('Year of passing must be a whole year')
      .min(MIN_YEAR_OF_PASSING, `Year of passing must be ${MIN_YEAR_OF_PASSING} or later`)
      .max(getMaxYearOfPassing(), `Year of passing cannot exceed ${getMaxYearOfPassing()}`)
      .optional(),
    isHighest: z.boolean().optional(),
  })
  .strict()

export const employeeExperienceTypeSchema = z
  .object({
    experienceType: z.enum(EMPLOYEE_EXPERIENCE_TYPES, {
      message: 'Select Fresher or Experienced',
    }),
  })
  .strict()

const isoDateField = (label: string) =>
  z
    .string()
    .trim()
    .refine((v) => parseIsoDateStrict(v) !== null, `${label} must be a valid date (YYYY-MM-DD)`)

export const employeeWorkExperienceCreateSchema = z
  .object({
    companyName: z
      .string()
      .trim()
      .min(1, 'Company name is required')
      .max(160, 'Company name cannot exceed 160 characters'),
    designation: z
      .string()
      .trim()
      .min(1, 'Designation is required')
      .max(120, 'Designation cannot exceed 120 characters'),
    joiningDate: isoDateField('Joining date'),
    lastWorkingDate: isoDateField('Last working date'),
  })
  .strict()

export const employeeWorkExperienceUpdateSchema = z
  .object({
    companyName: z
      .string()
      .trim()
      .min(1, 'Company name is required')
      .max(160, 'Company name cannot exceed 160 characters')
      .optional(),
    designation: z
      .string()
      .trim()
      .min(1, 'Designation is required')
      .max(120, 'Designation cannot exceed 120 characters')
      .optional(),
    joiningDate: isoDateField('Joining date').optional(),
    lastWorkingDate: isoDateField('Last working date').optional(),
  })
  .strict()

/**
 * Validates chronological order and non-future dates for previous employment.
 */
export function validateWorkExperienceDates(
  joiningDate: string,
  lastWorkingDate: string,
  todayIso: string = todayISO()
): string | null {
  const start = parseIsoDateStrict(joiningDate)
  const end = parseIsoDateStrict(lastWorkingDate)
  if (!start) return 'Joining date must be a valid date (YYYY-MM-DD)'
  if (!end) return 'Last working date must be a valid date (YYYY-MM-DD)'
  const startIso = toIsoDateOnly(start)!
  const endIso = toIsoDateOnly(end)!
  if (endIso < startIso) {
    return 'Last working date cannot be earlier than joining date'
  }
  const today = todayIso.slice(0, 10)
  if (startIso > today) {
    return 'Joining date for previous employment cannot be in the future'
  }
  if (endIso > today) {
    return 'Last working date for previous employment cannot be in the future'
  }
  return null
}

// ============ DATE INTERVAL MERGING & EXPERIENCE DURATION ============

const MS_PER_DAY = 24 * 60 * 60 * 1000

export interface DateInterval {
  start: string // YYYY-MM-DD inclusive
  end: string // YYYY-MM-DD inclusive
}

export interface ExperienceDuration {
  years: number
  months: number
  totalDays: number
  formatted: string
}

export function formatYearsMonths(years: number, months: number): string {
  const parts: string[] = []
  if (years > 0) parts.push(`${years} ${years === 1 ? 'year' : 'years'}`)
  if (months > 0 || parts.length === 0) parts.push(`${months} ${months === 1 ? 'month' : 'months'}`)
  return parts.join(' ')
}

/**
 * Inclusive calendar day count between two YYYY-MM-DD dates.
 */
export function calculateDurationDaysInclusive(startIso: string, endIso: string): number {
  const start = parseIsoDateStrict(startIso)
  const end = parseIsoDateStrict(endIso)
  if (!start || !end) return 0
  if (end.getTime() < start.getTime()) return 0
  return Math.floor((end.getTime() - start.getTime()) / MS_PER_DAY) + 1
}

/**
 * Merges overlapping or directly adjacent (contiguous day) intervals so that
 * overlapping employment periods are never double-counted.
 */
export function mergeDateIntervals(intervals: ReadonlyArray<DateInterval>): DateInterval[] {
  const valid: Array<{ startMs: number; endMs: number }> = []
  for (const iv of intervals) {
    const start = parseIsoDateStrict(iv.start)
    const end = parseIsoDateStrict(iv.end)
    if (!start || !end || end.getTime() < start.getTime()) continue
    valid.push({ startMs: start.getTime(), endMs: end.getTime() })
  }
  if (valid.length === 0) return []

  valid.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)

  const merged: Array<{ startMs: number; endMs: number }> = [valid[0]]
  for (let i = 1; i < valid.length; i++) {
    const curr = valid[i]
    const last = merged[merged.length - 1]
    // Overlapping or immediately adjacent (next calendar day)
    if (curr.startMs <= last.endMs + MS_PER_DAY) {
      if (curr.endMs > last.endMs) last.endMs = curr.endMs
    } else {
      merged.push({ startMs: curr.startMs, endMs: curr.endMs })
    }
  }

  return merged.map((m) => ({
    start: toIsoDateOnly(new Date(m.startMs))!,
    end: toIsoDateOnly(new Date(m.endMs))!,
  }))
}

/**
 * Counts exact full calendar months inside a single inclusive [startIso, endIso]
 * range, treating the end date as exclusive `end + 1 day` so that e.g.:
 * - 2020-01-01 to 2021-12-31 => 24 months (2 years 0 months)
 * - 2020-01-01 to 2020-03-31 => 3 months (0 years 3 months)
 * - 2020-01-15 to 2021-01-14 => 12 months (1 year 0 months)
 */
function countCalendarMonthsInclusive(startIso: string, endIso: string): {
  fullMonths: number
  remainderDays: number
} {
  const start = parseIsoDateStrict(startIso)
  const end = parseIsoDateStrict(endIso)
  if (!start || !end || end.getTime() < start.getTime()) {
    return { fullMonths: 0, remainderDays: 0 }
  }

  const endExclusive = new Date(end.getTime() + MS_PER_DAY)
  let fullMonths =
    (endExclusive.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    (endExclusive.getUTCMonth() - start.getUTCMonth())

  // Clamp anchor day to last day of target month when adding fullMonths
  const anchorForMonths = (months: number): Date => {
    const total = start.getUTCFullYear() * 12 + start.getUTCMonth() + months
    const y = Math.floor(total / 12)
    const m = total % 12
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
    const d = Math.min(start.getUTCDate(), lastDay)
    return new Date(Date.UTC(y, m, d))
  }

  let anchor = anchorForMonths(fullMonths)
  if (anchor.getTime() > endExclusive.getTime()) {
    fullMonths -= 1
    anchor = anchorForMonths(fullMonths)
  }

  const remainderDays = Math.max(0, Math.floor((endExclusive.getTime() - anchor.getTime()) / MS_PER_DAY))
  return { fullMonths: Math.max(0, fullMonths), remainderDays }
}

/**
 * Calculates duration for a single inclusive employment period.
 */
export function calculateSingleExperienceDuration(
  joiningDate: string,
  lastWorkingDate: string
): ExperienceDuration {
  const totalDays = calculateDurationDaysInclusive(joiningDate, lastWorkingDate)
  if (totalDays === 0) {
    return { years: 0, months: 0, totalDays: 0, formatted: formatYearsMonths(0, 0) }
  }
  const { fullMonths } = countCalendarMonthsInclusive(joiningDate, lastWorkingDate)
  const years = Math.floor(fullMonths / 12)
  const months = fullMonths % 12
  return {
    years,
    months,
    totalDays,
    formatted: formatYearsMonths(years, months),
  }
}

/**
 * Calculates total previous work experience across multiple records while
 * merging overlapping/adjacent periods so time is never double-counted.
 */
export function calculateWorkExperienceSummary(
  records: ReadonlyArray<{ joiningDate: string; lastWorkingDate: string }>
): {
  recordCount: number
  mergedIntervals: DateInterval[]
  hasOverlaps: boolean
  years: number
  months: number
  totalDays: number
  formatted: string
} {
  const rawIntervals = records.map((r) => ({ start: r.joiningDate, end: r.lastWorkingDate }))
  const rawDaySum = rawIntervals.reduce(
    (sum, iv) => sum + calculateDurationDaysInclusive(iv.start, iv.end),
    0
  )
  const mergedIntervals = mergeDateIntervals(rawIntervals)

  let totalDays = 0
  let totalFullMonths = 0
  let remainderDays = 0

  for (const iv of mergedIntervals) {
    totalDays += calculateDurationDaysInclusive(iv.start, iv.end)
    const part = countCalendarMonthsInclusive(iv.start, iv.end)
    totalFullMonths += part.fullMonths
    remainderDays += part.remainderDays
  }

  // Carry over accumulated remainder days across non-contiguous gaps (30 days/month convention)
  totalFullMonths += Math.floor(remainderDays / 30)

  const years = Math.floor(totalFullMonths / 12)
  const months = totalFullMonths % 12

  return {
    recordCount: records.length,
    mergedIntervals,
    hasOverlaps: totalDays < rawDaySum,
    years,
    months,
    totalDays,
    formatted: formatYearsMonths(years, months),
  }
}
