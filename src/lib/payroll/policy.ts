import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { zonedDateKey } from '@/lib/shared/timezone'

export const SUPPORTED_WORKING_DAYS_BASES = ['FIXED_30', 'FIXED_26', 'CALENDAR'] as const
export const SUPPORTED_LOP_MODES = ['BASIC', 'GROSS'] as const
export const SUPPORTED_CURRENCIES = ['INR'] as const

export const PAYROLL_POLICY_REASON_MIN = 10
export const PAYROLL_POLICY_REASON_MAX = 500
export const MONTH_END_CUTOFF_DAY = 31
export const DEFAULT_REGULARISATION_WINDOW_DAYS = 7
export const MAX_REGULARISATION_WINDOW_DAYS = 90

/**
 * Resolves the effective regularisation window in calendar days.
 * Respects any configured value in [1, 90]; falls back to the owner-approved
 * 7-day default only when no effective company policy exists.
 */
export function resolveRegularisationWindowDays(
  policy: { regularisationWindowDays?: number | null } | null | undefined
): number {
  const configured = policy?.regularisationWindowDays
  if (
    typeof configured === 'number' &&
    Number.isInteger(configured) &&
    configured >= 1 &&
    configured <= MAX_REGULARISATION_WINDOW_DAYS
  ) {
    return configured
  }
  return DEFAULT_REGULARISATION_WINDOW_DAYS
}

export interface EligibleRegularisationWindow {
  earliestAllowedDateKey: string
  todayDateKey: string
  currentMonthWindowDays: number
  previousMonthWindowDays: number
  hasDifferentPreviousWindow: boolean
}

/**
 * Computes the date-picker lower bound and policy summary by evaluating each
 * candidate date's own effective payroll-month policy (matching backend
 * POST /api/attendance/regularisation semantics).
 */
export function computeEligibleRegularisationWindow(
  versions: ReadonlyArray<PolicyVersionRecord>,
  legacyRule: LegacyPayRuleRecord | null,
  now: Date = new Date(),
  timeZone: string = 'Asia/Kolkata'
): EligibleRegularisationWindow {
  const tz = isValidIanaTimeZone(timeZone) ? timeZone : 'Asia/Kolkata'
  const todayKey = zonedDateKey(now, tz)
  const [yStr, mStr, dStr] = todayKey.split('-')
  const todayYear = Number(yStr)
  const todayMonth = Number(mStr)
  const todayDay = Number(dStr)
  const todayUtc = new Date(Date.UTC(todayYear, todayMonth - 1, todayDay, 0, 0, 0, 0))

  const prevYear = todayMonth === 1 ? todayYear - 1 : todayYear
  const prevMonth = todayMonth === 1 ? 12 : todayMonth - 1

  const currentMonthWindowDays = resolveRegularisationWindowDays(
    resolveEffectivePayRuleFromVersions(versions, legacyRule, todayYear, todayMonth)
  )
  const previousMonthWindowDays = resolveRegularisationWindowDays(
    resolveEffectivePayRuleFromVersions(versions, legacyRule, prevYear, prevMonth)
  )

  let earliestEligibleMs = todayUtc.getTime()
  const dayMs = 86400000

  for (let offset = 1; offset <= MAX_REGULARISATION_WINDOW_DAYS; offset++) {
    const candidate = new Date(todayUtc.getTime() - offset * dayMs)
    const candidateYear = candidate.getUTCFullYear()
    const candidateMonth = candidate.getUTCMonth() + 1
    const policyForDate = resolveEffectivePayRuleFromVersions(
      versions,
      legacyRule,
      candidateYear,
      candidateMonth
    )
    const windowForDate = resolveRegularisationWindowDays(policyForDate)
    if (offset <= windowForDate) {
      earliestEligibleMs = candidate.getTime()
    }
  }

  return {
    earliestAllowedDateKey: new Date(earliestEligibleMs).toISOString().slice(0, 10),
    todayDateKey: todayKey,
    currentMonthWindowDays,
    previousMonthWindowDays,
    hasDifferentPreviousWindow: currentMonthWindowDays !== previousMonthWindowDays,
  }
}

/**
 * Owner-approved organization policy: automatic overtime payment is disabled (0.00).
 * Centralized restriction enforced by the Settings API and UI without scattering
 * company-name checks across the application. Existing historical records and
 * engine OT calculation capabilities remain preserved.
 */
export const AUTO_OVERTIME_PAYMENT_ALLOWED = false

const DECIMAL_STR_REGEX = /^\d+(\.\d{1,2})?$/
const EFFECTIVE_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/
const ZERO = new Prisma.Decimal('0.00')
const MAX_OT_MULTIPLIER = new Prisma.Decimal('4.00')

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || tz.trim() === '') return false
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export const schedulePayrollPolicySchema = z
  .object({
    companyId: z.string().trim().min(1, 'Company is required'),
    workingDaysBasis: z.enum(SUPPORTED_WORKING_DAYS_BASES),
    lopDeductionMode: z.enum(SUPPORTED_LOP_MODES),
    lopDivisor: z.string().trim().nullable().optional(),
    otMultiplier: z
      .string()
      .trim()
      .regex(DECIMAL_STR_REGEX, 'OT multiplier must be a decimal with up to 2 places (e.g. 0.00)'),
    payrollCutoffDay: z
      .number()
      .int('Cutoff day must be a whole number')
      .refine(
        (day) => (day >= 1 && day <= 27) || day === MONTH_END_CUTOFF_DAY,
        'Cutoff day must be between 1 and 27, or 31 for month-end'
      ),
    regularisationWindowDays: z
      .number()
      .int('Regularisation window must be a whole number')
      .min(1, 'Regularisation window must be at least 1 day')
      .max(90, 'Regularisation window cannot exceed 90 days'),
    currency: z.enum(SUPPORTED_CURRENCIES),
    timezone: z
      .string()
      .trim()
      .min(1, 'Timezone is required')
      .refine(isValidIanaTimeZone, 'Invalid IANA timezone'),
    effectiveMonth: z
      .string()
      .trim()
      .regex(EFFECTIVE_MONTH_REGEX, 'Effective period must be in YYYY-MM format'),
    changeReason: z
      .string()
      .trim()
      .min(PAYROLL_POLICY_REASON_MIN, `Change reason must be at least ${PAYROLL_POLICY_REASON_MIN} characters`)
      .max(PAYROLL_POLICY_REASON_MAX, `Change reason must be at most ${PAYROLL_POLICY_REASON_MAX} characters`),
  })
  .superRefine((val, ctx) => {
    // Decimal range check for OT multiplier
    try {
      const ot = new Prisma.Decimal(val.otMultiplier)
      if (ot.lessThan(ZERO) || ot.greaterThan(MAX_OT_MULTIPLIER)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['otMultiplier'],
          message: 'OT multiplier must be between 0.00 and 4.00',
        })
      }
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['otMultiplier'],
        message: 'Invalid OT multiplier value',
      })
    }

    // Divisor consistency validation: FIXED_30 derives 30 from basis; reject conflicting custom divisor
    const rawDivisor = val.lopDivisor ?? null
    if (rawDivisor !== null && rawDivisor !== '') {
      if (val.workingDaysBasis === 'FIXED_30') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lopDivisor'],
          message: 'Custom LOP divisor is not allowed for FIXED_30; 30 days is derived automatically.',
        })
        return
      }
      if (!DECIMAL_STR_REGEX.test(rawDivisor)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lopDivisor'],
          message: 'LOP divisor must be a positive decimal with up to 2 places',
        })
        return
      }
      const div = new Prisma.Decimal(rawDivisor)
      if (div.lessThanOrEqualTo(ZERO) || div.greaterThan(new Prisma.Decimal('31.00'))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lopDivisor'],
          message: 'LOP divisor must be between 0.01 and 31.00',
        })
      }
    }
  })

export type SchedulePayrollPolicyInput = z.infer<typeof schedulePayrollPolicySchema>

export interface PolicyValuesSnapshot {
  workingDaysBasis: string
  lopDeductionMode: string
  lopDivisor: string | null
  effectiveLopDivisor: string
  otMultiplier: string
  payrollCutoffDay: number
  regularisationWindowDays: number
  currency: string
  timezone: string
}

export interface PolicyVersionRecord {
  id: string
  companyId: string
  workingDaysBasis: string
  lopDeductionMode: string
  lopDivisor: Prisma.Decimal | null
  otMultiplier: Prisma.Decimal
  payrollCutoffDay: number
  regularisationWindowDays: number
  currency: string
  timezone: string
  effectiveFrom: Date
  changeReason: string
  createdById: string | null
  createdAt: Date
  createdBy?: { name: string | null } | null
}

export interface LegacyPayRuleRecord {
  workingDaysBasis: string
  lopDeductionMode: string
  lopDivisor: Prisma.Decimal | null
  otMultiplier: Prisma.Decimal
  payrollCutoffDay: number
  regularisationWindowDays: number
  currency: string
  timezone: string
  updatedAt?: Date
}

export interface ResolvedPayRule extends PolicyValuesSnapshot {
  source: 'VERSION' | 'LEGACY'
  versionId: string | null
  effectiveFrom: string | null
  changeReason: string | null
  raw: {
    workingDaysBasis: string
    lopDeductionMode: string
    lopDivisor: Prisma.Decimal | null
    otMultiplier: Prisma.Decimal
    payrollCutoffDay: number
    regularisationWindowDays: number
    currency: string
    timezone: string
  }
}

export interface PolicyFieldDiff {
  field: string
  label: string
  previousValue: string
  newValue: string
}

export interface PolicyHistoryEntry {
  id: string
  effectiveMonth: string
  effectiveFromISO: string
  status: 'CURRENT' | 'SCHEDULED' | 'SUPERSEDED'
  createdAtISO: string
  actorName: string
  changeReason: string
  changedFields: PolicyFieldDiff[]
  values: PolicyValuesSnapshot
}

export interface CompanyPayrollPolicyState {
  activePolicy: ResolvedPayRule | null
  scheduledPolicies: PolicyHistoryEntry[]
  history: PolicyHistoryEntry[]
  currentMonth: string
  nextSelectableMonth: string
}

export function parseEffectiveMonth(effectiveMonth: string): Date {
  if (!EFFECTIVE_MONTH_REGEX.test(effectiveMonth)) {
    throw new Error(`Invalid effectiveMonth: ${effectiveMonth}`)
  }
  const [yearStr, monthStr] = effectiveMonth.split('-')
  return new Date(Date.UTC(Number(yearStr), Number(monthStr) - 1, 1, 0, 0, 0, 0))
}

export function formatEffectiveMonth(date: Date): string {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

export function getCurrentPayrollMonth(now: Date = new Date(), timeZone: string = 'Asia/Kolkata'): string {
  const dateKey = zonedDateKey(now, isValidIanaTimeZone(timeZone) ? timeZone : 'Asia/Kolkata')
  return dateKey.slice(0, 7)
}

export function getNextPayrollMonth(now: Date = new Date(), timeZone: string = 'Asia/Kolkata'): string {
  const current = getCurrentPayrollMonth(now, timeZone)
  const [yearStr, monthStr] = current.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  if (month === 12) {
    return `${year + 1}-01`
  }
  return `${year}-${String(month + 1).padStart(2, '0')}`
}

export function isFuturePayrollMonth(
  effectiveMonth: string,
  now: Date = new Date(),
  timeZone: string = 'Asia/Kolkata'
): boolean {
  const nextMonth = getNextPayrollMonth(now, timeZone)
  return effectiveMonth >= nextMonth
}

export function deriveEffectiveLopDivisor(
  workingDaysBasis: string,
  lopDivisor: Prisma.Decimal | string | null | undefined
): string {
  if (lopDivisor !== null && lopDivisor !== undefined) {
    try {
      const dec = lopDivisor instanceof Prisma.Decimal ? lopDivisor : new Prisma.Decimal(lopDivisor)
      if (!dec.isNaN() && dec.isFinite() && dec.greaterThan(ZERO)) {
        return dec.toFixed(2)
      }
    } catch {
      // fall through to basis
    }
  }
  if (workingDaysBasis === 'FIXED_26') return '26'
  if (workingDaysBasis === 'FIXED_30') return '30'
  return 'CALENDAR'
}

export function formatCutoffDayLabel(day: number): string {
  if (day === MONTH_END_CUTOFF_DAY) {
    return 'Month-end (28/29/30/31)'
  }
  const mod100 = day % 100
  if (mod100 >= 11 && mod100 <= 13) return `${day}th of month`
  const mod10 = day % 10
  if (mod10 === 1) return `${day}st of month`
  if (mod10 === 2) return `${day}nd of month`
  if (mod10 === 3) return `${day}rd of month`
  return `${day}th of month`
}

export function formatOtLabel(otMultiplier: string): string {
  try {
    const dec = new Prisma.Decimal(otMultiplier)
    if (dec.equals(ZERO)) return 'Disabled (0.00x)'
    return `Enabled (${dec.toFixed(2)}x)`
  } catch {
    return otMultiplier
  }
}

function toSnapshot(rule: {
  workingDaysBasis: string
  lopDeductionMode: string
  lopDivisor: Prisma.Decimal | string | null
  otMultiplier: Prisma.Decimal | string
  payrollCutoffDay: number
  regularisationWindowDays: number
  currency: string
  timezone: string
}): PolicyValuesSnapshot {
  const lopDivStr =
    rule.lopDivisor === null || rule.lopDivisor === undefined
      ? null
      : (rule.lopDivisor instanceof Prisma.Decimal
          ? rule.lopDivisor
          : new Prisma.Decimal(rule.lopDivisor)
        ).toFixed(2)
  const otRaw = rule.otMultiplier ?? ZERO
  const otStr = (
    otRaw instanceof Prisma.Decimal
      ? otRaw
      : new Prisma.Decimal(otRaw)
  ).toFixed(2)

  return {
    workingDaysBasis: rule.workingDaysBasis,
    lopDeductionMode: rule.lopDeductionMode,
    lopDivisor: lopDivStr,
    effectiveLopDivisor: deriveEffectiveLopDivisor(rule.workingDaysBasis, lopDivStr),
    otMultiplier: otStr,
    payrollCutoffDay: rule.payrollCutoffDay,
    regularisationWindowDays: rule.regularisationWindowDays,
    currency: rule.currency,
    timezone: rule.timezone,
  }
}

export function diffPolicyFields(
  previous: PolicyValuesSnapshot | null,
  next: PolicyValuesSnapshot
): PolicyFieldDiff[] {
  const fields: Array<{
    key: keyof PolicyValuesSnapshot
    label: string
    format?: (v: string | number | null) => string
  }> = [
    { key: 'workingDaysBasis', label: 'Working Days Basis' },
    { key: 'lopDeductionMode', label: 'LOP Deduction Basis' },
    {
      key: 'effectiveLopDivisor',
      label: 'Effective Divisor',
      format: (v) => (v === 'CALENDAR' ? 'Calendar days' : `${v} days`),
    },
    {
      key: 'otMultiplier',
      label: 'Automatic Overtime',
      format: (v) => (v == null ? 'Not configured' : formatOtLabel(String(v))),
    },
    {
      key: 'payrollCutoffDay',
      label: 'Payroll Cutoff',
      format: (v) => (v == null ? 'Not configured' : formatCutoffDayLabel(Number(v))),
    },
    {
      key: 'regularisationWindowDays',
      label: 'Regularisation Window',
      format: (v) => (v == null ? 'Not configured' : `${v} days`),
    },
    { key: 'currency', label: 'Currency' },
    { key: 'timezone', label: 'Time Zone' },
  ]

  const diffs: PolicyFieldDiff[] = []
  for (const f of fields) {
    const prevRaw = previous ? previous[f.key] : null
    const nextRaw = next[f.key]
    const prevFmt =
      prevRaw === null || prevRaw === undefined
        ? 'Not configured'
        : f.format
          ? f.format(prevRaw)
          : String(prevRaw)
    const nextFmt =
      nextRaw === null || nextRaw === undefined
        ? 'Not configured'
        : f.format
          ? f.format(nextRaw)
          : String(nextRaw)

    if (!previous || prevFmt !== nextFmt) {
      diffs.push({
        field: f.key,
        label: f.label,
        previousValue: prevFmt,
        newValue: nextFmt,
      })
    }
  }
  return diffs
}

/**
 * Pure authoritative policy resolution for a given monthly payroll period (year, month).
 * Prefers the latest CompanyPayRuleVersion with effectiveFrom <= periodStart (YYYY-MM-01 UTC).
 * Falls back to legacy CompanyPayRule if no version covers the period.
 * Future-dated versions NEVER affect earlier or current periods.
 */
export function resolveEffectivePayRuleFromVersions(
  versions: ReadonlyArray<PolicyVersionRecord>,
  legacyRule: LegacyPayRuleRecord | null,
  year: number,
  month: number
): ResolvedPayRule | null {
  const periodStartMs = Date.UTC(year, month - 1, 1, 0, 0, 0, 0)

  const matching = versions
    .filter((v) => v.effectiveFrom.getTime() <= periodStartMs)
    .sort((a, b) => {
      const diff = b.effectiveFrom.getTime() - a.effectiveFrom.getTime()
      return diff !== 0 ? diff : b.createdAt.getTime() - a.createdAt.getTime()
    })

  if (matching.length > 0) {
    const chosen = matching[0]
    const snap = toSnapshot(chosen)
    return {
      ...snap,
      source: 'VERSION',
      versionId: chosen.id,
      effectiveFrom: chosen.effectiveFrom.toISOString(),
      changeReason: chosen.changeReason,
      raw: {
        workingDaysBasis: chosen.workingDaysBasis,
        lopDeductionMode: chosen.lopDeductionMode,
        lopDivisor: chosen.lopDivisor,
        otMultiplier: chosen.otMultiplier,
        payrollCutoffDay: chosen.payrollCutoffDay,
        regularisationWindowDays: chosen.regularisationWindowDays,
        currency: chosen.currency,
        timezone: chosen.timezone,
      },
    }
  }

  if (legacyRule) {
    const snap = toSnapshot(legacyRule)
    return {
      ...snap,
      source: 'LEGACY',
      versionId: null,
      effectiveFrom: null,
      changeReason: null,
      raw: {
        workingDaysBasis: legacyRule.workingDaysBasis,
        lopDeductionMode: legacyRule.lopDeductionMode,
        lopDivisor: legacyRule.lopDivisor,
        otMultiplier: legacyRule.otMultiplier,
        payrollCutoffDay: legacyRule.payrollCutoffDay,
        regularisationWindowDays: legacyRule.regularisationWindowDays,
        currency: legacyRule.currency,
        timezone: legacyRule.timezone,
      },
    }
  }

  return null
}

export interface PolicyDbClient {
  companyPayRule: {
    findUnique: (args: {
      where: { companyId: string }
    }) => Promise<LegacyPayRuleRecord | null>
  }
  companyPayRuleVersion?: {
    findMany: (args: {
      where: { companyId: string }
      orderBy: Array<{ effectiveFrom?: 'asc' | 'desc'; createdAt?: 'asc' | 'desc' }>
      include?: { createdBy: { select: { name: true } } }
    }) => Promise<PolicyVersionRecord[]>
  }
}

/**
 * Authoritative DB resolver for a company's payroll policy in a specific month/year.
 */
export async function resolveCompanyPayRuleForPeriod(
  client: PolicyDbClient,
  companyId: string,
  year: number,
  month: number
): Promise<ResolvedPayRule | null> {
  const [versions, legacyRule] = await Promise.all([
    client.companyPayRuleVersion
      ? client.companyPayRuleVersion.findMany({
          where: { companyId },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        })
      : Promise.resolve([]),
    client.companyPayRule.findUnique({
      where: { companyId },
    }),
  ])

  return resolveEffectivePayRuleFromVersions(versions, legacyRule, year, month)
}

/**
 * Loads current active policy, future scheduled policies, and complete audit history
 * for a single company without mutating database state.
 */
export async function getCompanyPayrollPolicyState(
  client: PolicyDbClient,
  companyId: string,
  companyTimeZone: string = 'Asia/Kolkata',
  now: Date = new Date()
): Promise<CompanyPayrollPolicyState> {
  const [versionsDesc, legacyRule] = await Promise.all([
    client.companyPayRuleVersion
      ? client.companyPayRuleVersion.findMany({
          where: { companyId },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
          include: { createdBy: { select: { name: true } } },
        })
      : Promise.resolve([]),
    client.companyPayRule.findUnique({
      where: { companyId },
    }),
  ])

  const currentMonth = getCurrentPayrollMonth(now, companyTimeZone)
  const [curYearStr, curMonthStr] = currentMonth.split('-')
  const curYear = Number(curYearStr)
  const curMonth = Number(curMonthStr)
  const currentPeriodStartMs = Date.UTC(curYear, curMonth - 1, 1, 0, 0, 0, 0)

  const activePolicy = resolveEffectivePayRuleFromVersions(
    versionsDesc,
    legacyRule,
    curYear,
    curMonth
  )

  // Compute chronological diffs oldest -> newest
  const versionsAsc = [...versionsDesc].sort((a, b) => {
    const diff = a.effectiveFrom.getTime() - b.effectiveFrom.getTime()
    return diff !== 0 ? diff : a.createdAt.getTime() - b.createdAt.getTime()
  })

  const legacySnap = legacyRule ? toSnapshot(legacyRule) : null
  const currentVersionId = activePolicy?.source === 'VERSION' ? activePolicy.versionId : null

  const historyAsc: PolicyHistoryEntry[] = []
  let previousSnap: PolicyValuesSnapshot | null = legacySnap

  for (const version of versionsAsc) {
    const values = toSnapshot(version)
    const status: PolicyHistoryEntry['status'] =
      version.effectiveFrom.getTime() > currentPeriodStartMs
        ? 'SCHEDULED'
        : version.id === currentVersionId
          ? 'CURRENT'
          : 'SUPERSEDED'

    historyAsc.push({
      id: version.id,
      effectiveMonth: formatEffectiveMonth(version.effectiveFrom),
      effectiveFromISO: version.effectiveFrom.toISOString(),
      status,
      createdAtISO: version.createdAt.toISOString(),
      actorName: version.createdBy?.name?.trim() || 'System',
      changeReason: version.changeReason,
      changedFields: diffPolicyFields(previousSnap, values),
      values,
    })

    previousSnap = values
  }

  const history = [...historyAsc].reverse()
  const scheduledPolicies = historyAsc.filter((entry) => entry.status === 'SCHEDULED')

  return {
    activePolicy,
    scheduledPolicies,
    history,
    currentMonth,
    nextSelectableMonth: getNextPayrollMonth(now, companyTimeZone),
  }
}
