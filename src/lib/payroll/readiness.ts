import { Prisma } from '@prisma/client'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { PT_CONFIG } from './statutory-config'
import { resolveCompanyPayRuleForPeriod, getCurrentPayrollMonth } from './policy'

export type PayrollConfigState =
  | 'NOT_CONFIGURED'
  | 'CONFIGURED'
  | 'REQUIRES_REVIEW'
  | 'MISSING_PREREQUISITES'

export type PayrollOverallReadiness =
  | 'READY'
  | 'NOT_CONFIGURED'
  | 'MISSING_PREREQUISITES'
  | 'REQUIRES_REVIEW'

export interface ApprovedPayrollPolicyTargets {
  readonly workingDaysBasis: 'FIXED_30'
  readonly lopDeductionMode: 'BASIC'
  readonly otMultiplier: '0.00'
  readonly autoOvertimePayment: 'DISABLED'
  readonly attendanceHoursPreserved: true
  readonly payrollCutoffDay: 31
  readonly regularisationWindowDays: 7
  readonly currency: 'INR'
}

export const APPROVED_PAYROLL_POLICY_TARGETS: ApprovedPayrollPolicyTargets = {
  workingDaysBasis: 'FIXED_30',
  lopDeductionMode: 'BASIC',
  otMultiplier: '0.00',
  autoOvertimePayment: 'DISABLED',
  attendanceHoursPreserved: true,
  payrollCutoffDay: 31,
  regularisationWindowDays: 7,
  currency: 'INR',
} as const

export interface StoredCompanyPayRuleSnapshot {
  workingDaysBasis: string
  lopDeductionMode: string
  lopDivisor: string | null
  effectiveLopDivisor: string
  otMultiplier: string
  payrollCutoffDay: number
  currency: string
  timezone: string
  regularisationWindowDays: number
}

export interface PolicyFieldCheck {
  field:
    | 'workingDaysBasis'
    | 'lopDeductionMode'
    | 'otPayment'
    | 'payrollCutoff'
    | 'currency'
    | 'timezone'
  label: string
  storedValue: string | null
  targetValue: string
  state: PayrollConfigState
  note?: string
}

export interface SalaryReadinessSummary {
  activeEmployees: number
  withEffectiveStructure: number
  missingSalaryStructure: number
  validBasicStructure: number
  missingBasicComponent: number
  duplicateBasicComponents: number
  invalidSalaryConfiguration: number
  salaryRevisionConflicts: number
}

export interface StatutoryReadinessSummary {
  withStatutoryProfile: number
  missingStatutoryProfile: number
  missingTdsRegime: number
  invalidOrIncompleteConfig: number
}

export interface PayrollHistorySummary {
  draftRuns: number
  lockedRuns: number
  processedRuns: number
  paidRuns: number
  totalRuns: number
}

export interface ActivationRequirement {
  code: string
  severity: 'blocker' | 'review' | 'info'
  title: string
  detail: string
  count?: number
}

export interface PayrollReadinessReport {
  company: {
    id: string
    code: string
    name: string
    type: string
    timezone: string
    isActive: boolean
  }
  evaluatedAt: string
  operationalPayrollEnabled: boolean
  configurationState: PayrollConfigState
  overallStatus: PayrollOverallReadiness
  policy: {
    payRuleExists: boolean
    stored: StoredCompanyPayRuleSnapshot | null
    target: ApprovedPayrollPolicyTargets
    fieldChecks: PolicyFieldCheck[]
  }
  salary: SalaryReadinessSummary
  statutory: StatutoryReadinessSummary
  history: PayrollHistorySummary
  activationRequirements: ActivationRequirement[]
}

export interface ReadinessCompanyInput {
  id: string
  code: string
  name: string
  type: string
  timezone: string
  isActive: boolean
}

export interface ReadinessPayRuleInput {
  workingDaysBasis: string
  lopDeductionMode: string
  lopDivisor: Prisma.Decimal | string | null
  otMultiplier: Prisma.Decimal | string
  payrollCutoffDay: number
  currency: string
  timezone: string
  regularisationWindowDays: number
}

export interface ReadinessSalaryComponentInput {
  name: string
  type: string
  amount: Prisma.Decimal | string
}

export interface ReadinessSalaryStructureInput {
  companyId?: string | null
  sourceProposalId?: string | null
  effectiveFrom: Date
  effectiveTo: Date | null
  components: ReadinessSalaryComponentInput[]
}

export interface ReadinessSalaryRevisionInput {
  effectiveFrom: Date
}

export interface ReadinessStatutoryProfileInput {
  tdsRegime: string | null
  ptState: string | null
  pfApplicable: boolean
  esiApplicable: boolean
}

export interface ReadinessEmployeeInput {
  salaryStructures: ReadinessSalaryStructureInput[]
  salaryRevisions: ReadinessSalaryRevisionInput[]
  statutoryProfile: ReadinessStatutoryProfileInput | null
  companyAssignmentCount?: number
}

export interface ReadinessRunStatusCount {
  status: string
  count: number
}

export interface EvaluatePayrollReadinessInput {
  company: ReadinessCompanyInput
  payRule: ReadinessPayRuleInput | null
  activeEmployees: ReadinessEmployeeInput[]
  runStatusCounts: ReadinessRunStatusCount[]
  asOf?: Date
  operationalPayrollEnabled?: boolean
}

const VALID_TDS_REGIMES = new Set(['NEW', 'OLD'])
const VALID_COMPONENT_TYPES = new Set(['EARNING', 'DEDUCTION'])
const ZERO = new Prisma.Decimal('0')

function toDecimalSafe(value: Prisma.Decimal | string | null | undefined): Prisma.Decimal | null {
  if (value === null || value === undefined) return null
  if (value instanceof Prisma.Decimal) return value.isNaN() || !value.isFinite() ? null : value
  if (typeof value !== 'string' || value.trim() === '') return null
  try {
    const parsed = new Prisma.Decimal(value)
    return parsed.isNaN() || !parsed.isFinite() ? null : parsed
  } catch {
    return null
  }
}

function resolveEffectiveLopDivisor(
  workingDaysBasis: string,
  lopDivisor: Prisma.Decimal | string | null
): string {
  const custom = toDecimalSafe(lopDivisor)
  if (custom && custom.greaterThan(ZERO)) {
    return custom.toFixed(2)
  }
  if (workingDaysBasis === 'FIXED_26') return '26'
  if (workingDaysBasis === 'FIXED_30') return '30'
  return 'CALENDAR'
}

function isEffectiveAt(
  structure: { effectiveFrom: Date; effectiveTo: Date | null },
  asOf: Date
): boolean {
  const from = structure.effectiveFrom.getTime()
  const to = structure.effectiveTo ? structure.effectiveTo.getTime() : null
  const point = asOf.getTime()
  return from <= point && (to === null || to >= point)
}

function formatDaySuffix(day: number): string {
  const mod100 = day % 100
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`
  const mod10 = day % 10
  if (mod10 === 1) return `${day}st`
  if (mod10 === 2) return `${day}nd`
  if (mod10 === 3) return `${day}rd`
  return `${day}th`
}

function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.trim() === '') return false
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/**
 * Pure aggregate evaluator for company payroll readiness.
 * Never returns employee identities, individual salaries, or compensation breakdowns.
 * Never fabricates active policy values when CompanyPayRule is absent.
 */
export function evaluatePayrollReadiness(
  input: EvaluatePayrollReadinessInput
): PayrollReadinessReport {
  const asOf = input.asOf ?? new Date()
  const operationalPayrollEnabled = input.operationalPayrollEnabled ?? false
  const { company, payRule, activeEmployees, runStatusCounts } = input

  // --- A. Company Configuration ---
  let stored: StoredCompanyPayRuleSnapshot | null = null
  let configurationState: PayrollConfigState = 'NOT_CONFIGURED'

  const otDecimal = payRule ? toDecimalSafe(payRule.otMultiplier) : null
  const effectiveLopDivisor = payRule
    ? resolveEffectiveLopDivisor(payRule.workingDaysBasis, payRule.lopDivisor)
    : null

  if (payRule) {
    stored = {
      workingDaysBasis: payRule.workingDaysBasis,
      lopDeductionMode: payRule.lopDeductionMode,
      lopDivisor: toDecimalSafe(payRule.lopDivisor)?.toFixed(2) ?? null,
      effectiveLopDivisor: effectiveLopDivisor ?? 'CALENDAR',
      otMultiplier: otDecimal ? otDecimal.toFixed(2) : String(payRule.otMultiplier),
      payrollCutoffDay: payRule.payrollCutoffDay,
      currency: payRule.currency,
      timezone: payRule.timezone,
      regularisationWindowDays: payRule.regularisationWindowDays,
    }
  }

  const fieldChecks: PolicyFieldCheck[] = [
    {
      field: 'workingDaysBasis',
      label: 'Working Days Basis',
      storedValue: stored ? stored.workingDaysBasis : null,
      targetValue: APPROVED_PAYROLL_POLICY_TARGETS.workingDaysBasis,
      state: !stored
        ? 'NOT_CONFIGURED'
        : stored.workingDaysBasis === APPROVED_PAYROLL_POLICY_TARGETS.workingDaysBasis &&
            stored.lopDivisor === null
          ? 'CONFIGURED'
          : 'REQUIRES_REVIEW',
      note:
        stored && stored.lopDivisor !== null
          ? `Custom LOP divisor ${stored.lopDivisor} overrides basis`
          : undefined,
    },
    {
      field: 'lopDeductionMode',
      label: 'LOP Deduction Basis',
      storedValue: stored ? stored.lopDeductionMode : null,
      targetValue: APPROVED_PAYROLL_POLICY_TARGETS.lopDeductionMode,
      state: !stored
        ? 'NOT_CONFIGURED'
        : stored.lopDeductionMode === APPROVED_PAYROLL_POLICY_TARGETS.lopDeductionMode
          ? 'CONFIGURED'
          : 'REQUIRES_REVIEW',
    },
    {
      field: 'otPayment',
      label: 'Overtime Payment',
      storedValue: stored
        ? otDecimal && otDecimal.greaterThan(ZERO)
          ? `Enabled (${stored.otMultiplier}x)`
          : otDecimal && otDecimal.equals(ZERO)
            ? 'Disabled (0.00x)'
            : `Invalid (${stored.otMultiplier})`
        : null,
      targetValue: 'Disabled (0.00x)',
      state: !stored
        ? 'NOT_CONFIGURED'
        : otDecimal && otDecimal.equals(ZERO)
          ? 'CONFIGURED'
          : 'REQUIRES_REVIEW',
      note: 'Attendance hours remain tracked regardless of payment setting',
    },
    {
      field: 'payrollCutoff',
      label: 'Payroll Cutoff',
      storedValue: stored
        ? stored.payrollCutoffDay === 31
          ? 'Month-end (28/29/30/31)'
          : `${formatDaySuffix(stored.payrollCutoffDay)} of month`
        : null,
      targetValue: 'Month-end (28/29/30/31)',
      state: !stored
        ? 'NOT_CONFIGURED'
        : stored.payrollCutoffDay === APPROVED_PAYROLL_POLICY_TARGETS.payrollCutoffDay
          ? 'CONFIGURED'
          : 'REQUIRES_REVIEW',
    },
    {
      field: 'currency',
      label: 'Currency',
      storedValue: stored ? stored.currency : null,
      targetValue: APPROVED_PAYROLL_POLICY_TARGETS.currency,
      state: !stored
        ? 'NOT_CONFIGURED'
        : stored.currency.trim().toUpperCase() === APPROVED_PAYROLL_POLICY_TARGETS.currency
          ? 'CONFIGURED'
          : 'REQUIRES_REVIEW',
    },
    {
      field: 'timezone',
      label: 'Time Zone',
      storedValue: stored ? stored.timezone : null,
      targetValue: company.timezone,
      state: !stored
        ? 'NOT_CONFIGURED'
        : isValidTimeZone(stored.timezone) && stored.timezone === company.timezone
          ? 'CONFIGURED'
          : 'REQUIRES_REVIEW',
      note:
        stored && stored.timezone !== company.timezone
          ? `Differs from company timezone (${company.timezone})`
          : undefined,
    },
  ]

  if (stored) {
    const hasReview = fieldChecks.some((fc) => fc.state === 'REQUIRES_REVIEW')
    configurationState = hasReview ? 'REQUIRES_REVIEW' : 'CONFIGURED'
  }

  // --- B. Salary Structure Readiness & C. Statutory Readiness ---
  let withEffectiveStructure = 0
  let missingSalaryStructure = 0
  let validBasicStructure = 0
  let missingBasicComponent = 0
  let duplicateBasicComponents = 0
  let invalidSalaryConfiguration = 0
  let salaryRevisionConflicts = 0

  let withStatutoryProfile = 0
  let missingStatutoryProfile = 0
  let missingTdsRegime = 0
  let invalidOrIncompleteConfig = 0

  for (const emp of activeEmployees) {
    // Exclude structures explicitly owned by another company
    const companyScopedAll = emp.salaryStructures.filter(
      (s) => s.companyId == null || s.companyId === company.id
    )
    const activeAll = companyScopedAll.filter((s) => isEffectiveAt(s, asOf))
    const ownedActive = activeAll.filter((s) => s.companyId === company.id)
    const effectiveStructures = (ownedActive.length > 0 ? ownedActive : activeAll).sort(
      (a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime()
    )

    const latestRevision = emp.salaryRevisions
      .filter((r) => r.effectiveFrom.getTime() <= asOf.getTime())
      .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0]

    if (effectiveStructures.length === 0) {
      missingSalaryStructure++
    } else {
      withEffectiveStructure++
      const activeStructure = effectiveStructures[0]
      let employeeInvalid = false

      // Multiple concurrently effective structures indicate overlap/ambiguity
      if (effectiveStructures.length > 1) {
        employeeInvalid = true
      }

      // Unscoped legacy structure on a shared multi-company employee is ambiguous
      if (
        activeStructure.companyId == null &&
        (emp.companyAssignmentCount ?? 1) > 1
      ) {
        employeeInvalid = true
      }

      const isModernApproved =
        activeStructure.companyId != null || activeStructure.sourceProposalId != null
      if (
        !isModernApproved &&
        latestRevision &&
        latestRevision.effectiveFrom.getTime() > activeStructure.effectiveFrom.getTime()
      ) {
        salaryRevisionConflicts++
      }

      let basicEarningCount = 0
      let positiveBasicEarningCount = 0

      if (activeStructure.components.length === 0) {
        employeeInvalid = true
      }

      for (const comp of activeStructure.components) {
        const nameNorm = comp.name.trim().toUpperCase()
        const typeNorm = comp.type.trim().toUpperCase()
        const amount = toDecimalSafe(comp.amount)

        if (!VALID_COMPONENT_TYPES.has(typeNorm) || !nameNorm) {
          employeeInvalid = true
        }
        if (amount === null || amount.isNegative()) {
          employeeInvalid = true
        }

        if (typeNorm === 'EARNING' && nameNorm === 'BASIC') {
          basicEarningCount++
          if (amount !== null && amount.greaterThan(ZERO)) {
            positiveBasicEarningCount++
          } else {
            employeeInvalid = true
          }
        }
      }

      if (basicEarningCount > 1) {
        duplicateBasicComponents++
        employeeInvalid = true
      } else if (positiveBasicEarningCount === 0) {
        missingBasicComponent++
      } else if (positiveBasicEarningCount === 1 && basicEarningCount === 1 && !employeeInvalid) {
        validBasicStructure++
      }

      if (employeeInvalid) {
        invalidSalaryConfiguration++
      }
    }

    // Statutory Profile checks
    const profile = emp.statutoryProfile
    if (!profile) {
      missingStatutoryProfile++
    } else {
      withStatutoryProfile++
      const regimeNorm = (profile.tdsRegime ?? '').trim().toUpperCase()
      const ptStateNorm = (profile.ptState ?? '').trim().toUpperCase()

      let profileInvalid = false
      if (!regimeNorm) {
        missingTdsRegime++
        profileInvalid = true
      } else if (!VALID_TDS_REGIMES.has(regimeNorm)) {
        profileInvalid = true
      }

      if (!ptStateNorm || !(ptStateNorm in PT_CONFIG)) {
        profileInvalid = true
      }

      if (profileInvalid) {
        invalidOrIncompleteConfig++
      }
    }
  }

  // --- D. Payroll History ---
  const history: PayrollHistorySummary = {
    draftRuns: 0,
    lockedRuns: 0,
    processedRuns: 0,
    paidRuns: 0,
    totalRuns: 0,
  }
  for (const row of runStatusCounts) {
    const status = row.status.trim().toUpperCase()
    const count = row.count
    history.totalRuns += count
    if (status === 'DRAFT') history.draftRuns += count
    else if (status === 'LOCKED') history.lockedRuns += count
    else if (status === 'PROCESSED') history.processedRuns += count
    else if (status === 'PAID') history.paidRuns += count
  }

  // --- E. Activation Requirements ---
  const activationRequirements: ActivationRequirement[] = []

  if (!payRule) {
    activationRequirements.push({
      code: 'MISSING_PAY_RULE',
      severity: 'blocker',
      title: 'Company pay rule is not configured',
      detail:
        'Create a CompanyPayRule record explicitly setting FIXED_30, BASIC LOP mode, 0.00 OT multiplier, cutoff day, currency, and timezone before activating payroll.',
    })
  } else {
    if (stored && stored.workingDaysBasis !== APPROVED_PAYROLL_POLICY_TARGETS.workingDaysBasis) {
      activationRequirements.push({
        code: 'POLICY_WORKING_DAYS_MISMATCH',
        severity: 'review',
        title: 'Working days basis differs from approved policy',
        detail: `Stored basis is ${stored.workingDaysBasis}; approved organization target is ${APPROVED_PAYROLL_POLICY_TARGETS.workingDaysBasis}.`,
      })
    }
    if (stored && stored.lopDeductionMode !== APPROVED_PAYROLL_POLICY_TARGETS.lopDeductionMode) {
      activationRequirements.push({
        code: 'POLICY_LOP_MODE_MISMATCH',
        severity: 'review',
        title: 'LOP deduction mode differs from approved policy',
        detail: `Stored mode is ${stored.lopDeductionMode}; approved organization target is ${APPROVED_PAYROLL_POLICY_TARGETS.lopDeductionMode}.`,
      })
    }
    if (otDecimal && otDecimal.greaterThan(ZERO)) {
      activationRequirements.push({
        code: 'OVERTIME_MULTIPLIER_NON_ZERO',
        severity: 'review',
        title: 'Automatic overtime payment is enabled',
        detail: `Stored otMultiplier is ${stored?.otMultiplier}. Approved organization policy disables automatic overtime payment (0.00) while preserving attendance hours.`,
      })
    }
  }

  if (activeEmployees.length === 0) {
    activationRequirements.push({
      code: 'NO_ACTIVE_EMPLOYEES',
      severity: 'info',
      title: 'No active employee assignments',
      detail: 'Assign active employees to this company before running payroll.',
      count: 0,
    })
  }

  if (missingSalaryStructure > 0) {
    activationRequirements.push({
      code: 'MISSING_SALARY_STRUCTURES',
      severity: 'blocker',
      title: 'Employees missing effective salary structures',
      detail: 'Every active employee needs an effective SalaryStructure before payroll activation.',
      count: missingSalaryStructure,
    })
  }

  if (missingBasicComponent > 0) {
    activationRequirements.push({
      code: 'MISSING_BASIC_COMPONENT',
      severity: 'blocker',
      title: 'Salary structures missing a positive BASIC component',
      detail: 'BASIC-based LOP deduction requires exactly one positive BASIC earning component.',
      count: missingBasicComponent,
    })
  }

  if (duplicateBasicComponents > 0) {
    activationRequirements.push({
      code: 'DUPLICATE_BASIC_COMPONENTS',
      severity: 'blocker',
      title: 'Salary structures contain duplicate BASIC components',
      detail: 'Resolve duplicate BASIC earning entries so BASIC deduction basis is unambiguous.',
      count: duplicateBasicComponents,
    })
  }

  if (invalidSalaryConfiguration > 0) {
    activationRequirements.push({
      code: 'INVALID_SALARY_CONFIGURATION',
      severity: 'blocker',
      title: 'Invalid or overlapping salary configurations detected',
      detail: 'Check for overlapping effective structures, negative amounts, or invalid component definitions.',
      count: invalidSalaryConfiguration,
    })
  }

  if (salaryRevisionConflicts > 0) {
    activationRequirements.push({
      code: 'SALARY_REVISION_CONFLICTS',
      severity: 'review',
      title: 'Salary revisions newer than active structures',
      detail: 'Align SalaryStructure effective dates with the latest EmployeeSalaryRevision records.',
      count: salaryRevisionConflicts,
    })
  }

  if (missingStatutoryProfile > 0) {
    activationRequirements.push({
      code: 'MISSING_STATUTORY_PROFILES',
      severity: 'blocker',
      title: 'Employees missing statutory profiles',
      detail: 'Create StatutoryProfile records (PF, ESI, PT state, TDS regime) for all active employees.',
      count: missingStatutoryProfile,
    })
  }

  if (missingTdsRegime > 0) {
    activationRequirements.push({
      code: 'MISSING_TDS_REGIME',
      severity: 'blocker',
      title: 'Statutory profiles missing TDS regime',
      detail: 'Select a valid TDS regime (NEW or OLD) on every StatutoryProfile record.',
      count: missingTdsRegime,
    })
  }

  if (invalidOrIncompleteConfig > 0) {
    activationRequirements.push({
      code: 'INVALID_STATUTORY_CONFIG',
      severity: 'review',
      title: 'Incomplete or unsupported statutory configuration',
      detail: 'Verify PT state code (TN, KA, MH) and TDS regime on existing statutory profiles.',
      count: invalidOrIncompleteConfig,
    })
  }

  const hasBlockers = activationRequirements.some((req) => req.severity === 'blocker')
  const hasReview = activationRequirements.some((req) => req.severity === 'review')

  let overallStatus: PayrollOverallReadiness
  if (!payRule) {
    overallStatus = 'NOT_CONFIGURED'
  } else if (hasBlockers || activeEmployees.length === 0) {
    overallStatus = 'MISSING_PREREQUISITES'
  } else if (hasReview) {
    overallStatus = 'REQUIRES_REVIEW'
  } else {
    overallStatus = 'READY'
  }

  return {
    company: {
      id: company.id,
      code: company.code,
      name: company.name,
      type: company.type,
      timezone: company.timezone,
      isActive: company.isActive,
    },
    evaluatedAt: asOf.toISOString(),
    operationalPayrollEnabled,
    configurationState,
    overallStatus,
    policy: {
      payRuleExists: Boolean(payRule),
      stored,
      target: APPROVED_PAYROLL_POLICY_TARGETS,
      fieldChecks,
    },
    salary: {
      activeEmployees: activeEmployees.length,
      withEffectiveStructure,
      missingSalaryStructure,
      validBasicStructure,
      missingBasicComponent,
      duplicateBasicComponents,
      invalidSalaryConfiguration,
      salaryRevisionConflicts,
    },
    statutory: {
      withStatutoryProfile,
      missingStatutoryProfile,
      missingTdsRegime,
      invalidOrIncompleteConfig,
    },
    history,
    activationRequirements,
  }
}

export interface ReadinessDbClient {
  company: typeof db.company
  companyPayRule: typeof db.companyPayRule
  companyPayRuleVersion?: typeof db.companyPayRuleVersion
  employeeCompanyAssignment: typeof db.employeeCompanyAssignment
  payrollRun: typeof db.payrollRun
}

/**
 * Loads company-scoped payroll readiness aggregates without mutating database state.
 * Uses bounded parallel queries to avoid N+1 database calls and excludes all PII/salary amounts.
 */
export async function getCompanyPayrollReadiness(
  companyId: string,
  options?: { client?: ReadinessDbClient; asOf?: Date }
): Promise<PayrollReadinessReport | null> {
  const client = options?.client ?? db
  const asOf = options?.asOf ?? new Date()

  const company = await client.company.findUnique({
    where: { id: companyId },
    select: {
      id: true,
      code: true,
      name: true,
      type: true,
      timezone: true,
      isActive: true,
    },
  })

  if (!company) return null

  const currentMonth = getCurrentPayrollMonth(asOf, company.timezone)
  const [curYearStr, curMonthStr] = currentMonth.split('-')
  const [resolvedPayRule, assignments, runGroups] = await Promise.all([
    resolveCompanyPayRuleForPeriod(
      client,
      companyId,
      Number(curYearStr),
      Number(curMonthStr)
    ),
    client.employeeCompanyAssignment.findMany({
      where: {
        companyId,
        employee: { status: 'ACTIVE', ...EXCLUDE_OWNER_EMPLOYEE_WHERE },
      },
      select: {
        employee: {
          select: {
            assignments: {
              select: { companyId: true },
            },
            salaryStructures: {
              select: {
                companyId: true,
                sourceProposalId: true,
                effectiveFrom: true,
                effectiveTo: true,
                components: {
                  select: {
                    name: true,
                    type: true,
                    amount: true,
                  },
                },
              },
            },
            salaryRevisions: {
              select: {
                effectiveFrom: true,
              },
              orderBy: { effectiveFrom: 'desc' },
              take: 5,
            },
            statutoryProfile: {
              select: {
                tdsRegime: true,
                ptState: true,
                pfApplicable: true,
                esiApplicable: true,
              },
            },
          },
        },
      },
    }),
    client.payrollRun.groupBy({
      by: ['status'],
      where: { companyId },
      _count: { _all: true },
    }),
  ])

  const activeEmployees: ReadinessEmployeeInput[] = assignments.map((row) => ({
    salaryStructures: row.employee.salaryStructures,
    salaryRevisions: row.employee.salaryRevisions,
    statutoryProfile: row.employee.statutoryProfile,
    companyAssignmentCount: new Set(row.employee.assignments.map((a) => a.companyId)).size,
  }))

  const runStatusCounts: ReadinessRunStatusCount[] = runGroups.map((group) => ({
    status: group.status,
    count: group._count._all,
  }))

  const payRule = resolvedPayRule ? resolvedPayRule.raw : null

  return evaluatePayrollReadiness({
    company,
    payRule,
    activeEmployees,
    runStatusCounts,
    asOf,
    operationalPayrollEnabled: isPayrollEnabled(),
  })
}
