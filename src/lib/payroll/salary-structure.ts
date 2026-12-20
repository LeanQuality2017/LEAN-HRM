import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { add, div, mul, round, serializeMoney, sub, ZERO } from './money'

export const SALARY_PROPOSAL_STATUS = {
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const
export const SALARY_PROPOSAL_STATUSES = [
  SALARY_PROPOSAL_STATUS.DRAFT,
  SALARY_PROPOSAL_STATUS.PENDING_APPROVAL,
  SALARY_PROPOSAL_STATUS.APPROVED,
  SALARY_PROPOSAL_STATUS.REJECTED,
] as const
export type SalaryProposalStatus = (typeof SALARY_PROPOSAL_STATUSES)[number]

export const SALARY_STRUCTURE_LIFECYCLE_STATES = ['SCHEDULED', 'ACTIVE', 'SUPERSEDED'] as const
export type SalaryStructureLifecycleState = (typeof SALARY_STRUCTURE_LIFECYCLE_STATES)[number]

export const SALARY_COMPONENT_TYPES = ['EARNING', 'DEDUCTION'] as const
export type SalaryComponentType = (typeof SALARY_COMPONENT_TYPES)[number]

export const SALARY_COMPONENT_CALC_TYPE = {
  FIXED_AMOUNT: 'FIXED_AMOUNT',
  PERCENTAGE: 'PERCENTAGE',
} as const
export const SALARY_COMPONENT_CALC_TYPES = [
  SALARY_COMPONENT_CALC_TYPE.FIXED_AMOUNT,
  SALARY_COMPONENT_CALC_TYPE.PERCENTAGE,
] as const
export type SalaryComponentCalcType = (typeof SALARY_COMPONENT_CALC_TYPES)[number]

export const SALARY_PERCENTAGE_BASIS = {
  BASIC: 'BASIC',
} as const
export const SUPPORTED_PERCENTAGE_BASES = [SALARY_PERCENTAGE_BASIS.BASIC] as const
export type SalaryPercentageBasis = (typeof SUPPORTED_PERCENTAGE_BASES)[number]

export const STANDARD_EARNING_CODES = [
  'BASIC',
  'HRA',
  'SPECIAL_ALLOWANCE',
  'CONVEYANCE',
  'OTHER_ALLOWANCE',
] as const

export const RESERVED_STATUTORY_CODES = new Set([
  'PF',
  'EPF',
  'EPS',
  'ESI',
  'ESIC',
  'PT',
  'PROFESSIONAL_TAX',
  'TDS',
  'INCOME_TAX',
  'LWF',
  'OVERTIME',
  'OT',
  'LOP',
])

export const SALARY_CHANGE_REASON_MAX = 500
export const SALARY_REVIEW_COMMENT_MAX = 500

const DECIMAL_INPUT_REGEX = /^-?\d+(\.\d{1,4})?$/
const DATE_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const HUNDRED = new Prisma.Decimal('100')
const TWELVE = new Prisma.Decimal('12')

export class SalaryStructureValidationError extends Error {
  readonly code: string
  readonly field?: string

  constructor(message: string, code: string = 'INVALID_SALARY_STRUCTURE', field?: string) {
    super(message)
    this.name = 'SalaryStructureValidationError'
    this.code = code
    this.field = field
  }
}

export function normalizeComponentCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^A-Z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function parseStrictDecimal(value: unknown, fieldName: string): Prisma.Decimal {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new SalaryStructureValidationError(
        `${fieldName} must be a finite number`,
        'INVALID_NUMBER',
        fieldName
      )
    }
    return new Prisma.Decimal(value.toString())
  }
  if (value instanceof Prisma.Decimal) {
    if (value.isNaN() || !value.isFinite()) {
      throw new SalaryStructureValidationError(
        `${fieldName} must be a finite decimal`,
        'INVALID_NUMBER',
        fieldName
      )
    }
    return value
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || !DECIMAL_INPUT_REGEX.test(trimmed)) {
      throw new SalaryStructureValidationError(
        `${fieldName} must be a valid decimal string (up to 4 decimal places)`,
        'INVALID_NUMBER',
        fieldName
      )
    }
    const dec = new Prisma.Decimal(trimmed)
    if (dec.isNaN() || !dec.isFinite()) {
      throw new SalaryStructureValidationError(
        `${fieldName} must be a finite decimal`,
        'INVALID_NUMBER',
        fieldName
      )
    }
    return dec
  }
  throw new SalaryStructureValidationError(
    `${fieldName} is required and must be numeric`,
    'INVALID_NUMBER',
    fieldName
  )
}

export interface SalaryComponentCalcInput {
  code?: string | null
  displayName: string
  type: SalaryComponentType
  calculationType: SalaryComponentCalcType
  fixedAmount?: Prisma.Decimal | string | number | null
  percentageValue?: Prisma.Decimal | string | number | null
  percentageBasis?: string | null
  isTaxable?: boolean
  isStatutory?: boolean
  sortOrder?: number
}

export interface ResolvedSalaryComponent {
  code: string
  displayName: string
  type: SalaryComponentType
  calculationType: SalaryComponentCalcType
  fixedAmount: Prisma.Decimal | null
  percentageValue: Prisma.Decimal | null
  percentageBasis: SalaryPercentageBasis | null
  resolvedAmount: Prisma.Decimal
  isTaxable: boolean
  isStatutory: boolean
  sortOrder: number
}

export interface SalaryStructureSummary {
  monthlyBasic: Prisma.Decimal
  monthlyTotalEarnings: Prisma.Decimal
  monthlyGross: Prisma.Decimal
  monthlyFixedDeductions: Prisma.Decimal
  annualizedGross: Prisma.Decimal
  annualizedFixedDeductions: Prisma.Decimal
  preStatutoryBalance: Prisma.Decimal
}

export interface SerializedSalaryStructureSummary {
  monthlyBasic: string
  monthlyTotalEarnings: string
  monthlyGross: string
  monthlyFixedDeductions: string
  annualizedGross: string
  annualizedFixedDeductions: string
  preStatutoryBalance: string
}

export interface SalaryCalculationResult {
  components: ResolvedSalaryComponent[]
  summary: SalaryStructureSummary
  serializedSummary: SerializedSalaryStructureSummary
}

/**
 * Single authoritative salary structure calculation function shared by
 * backend validation, draft persistence, approval, and live UI preview APIs.
 *
 * Pure and DB-free. Uses Prisma.Decimal exclusively with deterministic ROUND_HALF_UP.
 */
export function calculateSalaryStructure(
  inputs: ReadonlyArray<SalaryComponentCalcInput>
): SalaryCalculationResult {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new SalaryStructureValidationError(
      'At least one salary component (including BASIC) is required',
      'EMPTY_COMPONENTS',
      'components'
    )
  }

  const seenCodes = new Set<string>()
  let basicIndex = -1

  // First pass: normalize, validate uniqueness/reserved codes/dependencies, and resolve FIXED_AMOUNT
  const intermediate: Array<{
    code: string
    displayName: string
    type: SalaryComponentType
    calculationType: SalaryComponentCalcType
    fixedAmount: Prisma.Decimal | null
    percentageValue: Prisma.Decimal | null
    percentageBasis: SalaryPercentageBasis | null
    isTaxable: boolean
    isStatutory: boolean
    sortOrder: number
  }> = []

  for (let i = 0; i < inputs.length; i++) {
    const raw = inputs[i]
    const displayName = (raw.displayName ?? '').trim()
    if (!displayName) {
      throw new SalaryStructureValidationError(
        `Component at index ${i} must have a display name`,
        'MISSING_DISPLAY_NAME',
        `components.${i}.displayName`
      )
    }

    const code = normalizeComponentCode(raw.code && raw.code.trim() ? raw.code : displayName)
    if (!code) {
      throw new SalaryStructureValidationError(
        `Component "${displayName}" produces an empty normalized identifier`,
        'INVALID_COMPONENT_CODE',
        `components.${i}.code`
      )
    }

    if (RESERVED_STATUTORY_CODES.has(code)) {
      throw new SalaryStructureValidationError(
        `Component code "${code}" is reserved for statutory or system payroll calculations`,
        'RESERVED_COMPONENT_CODE',
        `components.${i}.code`
      )
    }

    if (raw.isStatutory === true) {
      throw new SalaryStructureValidationError(
        `Manual salary components cannot be marked statutory ("${code}")`,
        'STATUTORY_FLAG_FORBIDDEN',
        `components.${i}.isStatutory`
      )
    }

    if (seenCodes.has(code)) {
      throw new SalaryStructureValidationError(
        `Duplicate component identifier "${code}" is not allowed`,
        'DUPLICATE_COMPONENT',
        `components.${i}.code`
      )
    }
    seenCodes.add(code)

    const type = raw.type
    if (type !== 'EARNING' && type !== 'DEDUCTION') {
      throw new SalaryStructureValidationError(
        `Component "${code}" must be EARNING or DEDUCTION`,
        'INVALID_COMPONENT_TYPE',
        `components.${i}.type`
      )
    }

    const calcType = raw.calculationType
    if (calcType !== 'FIXED_AMOUNT' && calcType !== 'PERCENTAGE') {
      throw new SalaryStructureValidationError(
        `Component "${code}" must use FIXED_AMOUNT or PERCENTAGE calculation`,
        'INVALID_CALCULATION_TYPE',
        `components.${i}.calculationType`
      )
    }

    if (code === 'BASIC') {
      if (type !== 'EARNING') {
        throw new SalaryStructureValidationError(
          'BASIC must be an EARNING component',
          'INVALID_BASIC',
          `components.${i}.type`
        )
      }
      if (calcType !== 'FIXED_AMOUNT') {
        throw new SalaryStructureValidationError(
          'BASIC must be manually entered as a FIXED_AMOUNT and cannot be a percentage',
          'PERCENTAGE_BASIC_FORBIDDEN',
          `components.${i}.calculationType`
        )
      }
      basicIndex = i
    }

    if (calcType === 'FIXED_AMOUNT') {
      const amount = round(parseStrictDecimal(raw.fixedAmount, `components.${i}.fixedAmount`))
      if (code === 'BASIC' && amount.lessThanOrEqualTo(ZERO)) {
        throw new SalaryStructureValidationError(
          'BASIC salary must be a positive monetary amount',
          'INVALID_BASIC_AMOUNT',
          `components.${i}.fixedAmount`
        )
      }
      if (amount.isNegative()) {
        throw new SalaryStructureValidationError(
          `Component "${code}" cannot have a negative amount`,
          'NEGATIVE_AMOUNT',
          `components.${i}.fixedAmount`
        )
      }

      intermediate.push({
        code,
        displayName,
        type,
        calculationType: 'FIXED_AMOUNT',
        fixedAmount: amount,
        percentageValue: null,
        percentageBasis: null,
        isTaxable: type === 'EARNING' ? raw.isTaxable !== false : false,
        isStatutory: false,
        sortOrder: raw.sortOrder ?? i,
      })
    } else {
      const pctBasisRaw = (raw.percentageBasis ?? '').trim().toUpperCase()
      if (!pctBasisRaw) {
        throw new SalaryStructureValidationError(
          `Percentage component "${code}" must declare an explicit calculation basis`,
          'MISSING_PERCENTAGE_BASIS',
          `components.${i}.percentageBasis`
        )
      }
      if (pctBasisRaw === code) {
        throw new SalaryStructureValidationError(
          `Component "${code}" cannot reference itself as its calculation basis`,
          'CIRCULAR_DEPENDENCY',
          `components.${i}.percentageBasis`
        )
      }
      if (!SUPPORTED_PERCENTAGE_BASES.includes(pctBasisRaw as SalaryPercentageBasis)) {
        throw new SalaryStructureValidationError(
          `Unsupported calculation basis "${pctBasisRaw}" for component "${code}". Supported bases: ${SUPPORTED_PERCENTAGE_BASES.join(', ')}`,
          'UNSUPPORTED_PERCENTAGE_BASIS',
          `components.${i}.percentageBasis`
        )
      }

      const pctValue = parseStrictDecimal(raw.percentageValue, `components.${i}.percentageValue`)
      if (pctValue.lessThanOrEqualTo(ZERO) || pctValue.greaterThan(HUNDRED)) {
        throw new SalaryStructureValidationError(
          `Percentage value for "${code}" must be greater than 0 and at most 100`,
          'INVALID_PERCENTAGE',
          `components.${i}.percentageValue`
        )
      }

      intermediate.push({
        code,
        displayName,
        type,
        calculationType: 'PERCENTAGE',
        fixedAmount: null,
        percentageValue: pctValue.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
        percentageBasis: pctBasisRaw as SalaryPercentageBasis,
        isTaxable: type === 'EARNING' ? raw.isTaxable !== false : false,
        isStatutory: false,
        sortOrder: raw.sortOrder ?? i,
      })
    }
  }

  if (basicIndex === -1) {
    throw new SalaryStructureValidationError(
      'Exactly one manual FIXED_AMOUNT BASIC earning component is required',
      'MISSING_BASIC',
      'components'
    )
  }

  const authoritativeBasic = intermediate[basicIndex].fixedAmount!

  // Second pass: resolve all components deterministically using authoritative BASIC
  const resolvedComponents: ResolvedSalaryComponent[] = []
  let monthlyTotalEarnings = ZERO
  let monthlyFixedDeductions = ZERO

  for (const comp of intermediate) {
    const resolvedAmount =
      comp.calculationType === 'FIXED_AMOUNT'
        ? comp.fixedAmount!
        : round(div(mul(authoritativeBasic, comp.percentageValue!), HUNDRED))

    if (comp.type === 'EARNING') {
      monthlyTotalEarnings = add(monthlyTotalEarnings, resolvedAmount)
    } else {
      monthlyFixedDeductions = add(monthlyFixedDeductions, resolvedAmount)
    }

    resolvedComponents.push({
      code: comp.code,
      displayName: comp.displayName,
      type: comp.type,
      calculationType: comp.calculationType,
      fixedAmount: comp.fixedAmount,
      percentageValue: comp.percentageValue,
      percentageBasis: comp.percentageBasis,
      resolvedAmount,
      isTaxable: comp.isTaxable,
      isStatutory: false,
      sortOrder: comp.sortOrder,
    })
  }

  const monthlyGross = monthlyTotalEarnings
  const annualizedGross = round(mul(monthlyGross, TWELVE))
  const annualizedFixedDeductions = round(mul(monthlyFixedDeductions, TWELVE))
  const preStatutoryBalance = round(sub(monthlyGross, monthlyFixedDeductions))

  const summary: SalaryStructureSummary = {
    monthlyBasic: round(authoritativeBasic),
    monthlyTotalEarnings: round(monthlyTotalEarnings),
    monthlyGross: round(monthlyGross),
    monthlyFixedDeductions: round(monthlyFixedDeductions),
    annualizedGross,
    annualizedFixedDeductions,
    preStatutoryBalance,
  }

  return {
    components: resolvedComponents,
    summary,
    serializedSummary: {
      monthlyBasic: serializeMoney(summary.monthlyBasic),
      monthlyTotalEarnings: serializeMoney(summary.monthlyTotalEarnings),
      monthlyGross: serializeMoney(summary.monthlyGross),
      monthlyFixedDeductions: serializeMoney(summary.monthlyFixedDeductions),
      annualizedGross: serializeMoney(summary.annualizedGross),
      annualizedFixedDeductions: serializeMoney(summary.annualizedFixedDeductions),
      preStatutoryBalance: serializeMoney(summary.preStatutoryBalance),
    },
  }
}

export function deriveSalaryStructureLifecycleState(
  structure: { effectiveFrom: Date | string; effectiveTo?: Date | string | null },
  asOf: Date = new Date()
): SalaryStructureLifecycleState {
  const fromMs = new Date(structure.effectiveFrom).getTime()
  const toMs = structure.effectiveTo ? new Date(structure.effectiveTo).getTime() : null
  const nowMs = asOf.getTime()

  if (fromMs > nowMs) return 'SCHEDULED'
  if (toMs !== null && toMs < nowMs) return 'SUPERSEDED'
  return 'ACTIVE'
}

export interface ComparableComponent {
  code: string
  displayName: string
  type: 'EARNING' | 'DEDUCTION'
  resolvedAmount: Prisma.Decimal | string | number
}

export interface ComponentDiffEntry {
  code: string
  displayName: string
  type: 'EARNING' | 'DEDUCTION'
  previousAmount: string | null
  proposedAmount: string | null
  difference: string
}

export interface SalaryStructureComparison {
  isInitialSetup: boolean
  existingMonthlyGross: string | null
  proposedMonthlyGross: string
  monthlyDifference: string | null
  annualizedDifference: string | null
  incrementPercentage: string | null
  additions: ComponentDiffEntry[]
  removals: ComponentDiffEntry[]
  changes: ComponentDiffEntry[]
}

/**
 * Compares a current approved salary structure against a proposed structure.
 * Computes incrementPercentage ONLY when previous gross is strictly positive.
 */
export function compareSalaryStructures(
  current: ReadonlyArray<ComparableComponent> | null | undefined,
  proposed: ReadonlyArray<ComparableComponent>
): SalaryStructureComparison {
  const proposedMap = new Map<string, ComparableComponent & { dec: Prisma.Decimal }>()
  let proposedGross = ZERO

  for (const c of proposed) {
    const code = normalizeComponentCode(c.code)
    const dec = round(parseStrictDecimal(c.resolvedAmount, `proposed.${code}`))
    proposedMap.set(code, { ...c, code, dec })
    if (c.type === 'EARNING') proposedGross = add(proposedGross, dec)
  }

  const currentMap = new Map<string, ComparableComponent & { dec: Prisma.Decimal }>()
  let currentGross = ZERO
  let hasCurrent = false

  if (current && current.length > 0) {
    hasCurrent = true
    for (const c of current) {
      const code = normalizeComponentCode(c.code)
      const dec = round(parseStrictDecimal(c.resolvedAmount, `current.${code}`))
      currentMap.set(code, { ...c, code, dec })
      if (c.type === 'EARNING') currentGross = add(currentGross, dec)
    }
  }

  const isInitialSetup = !hasCurrent || currentGross.lessThanOrEqualTo(ZERO)
  const monthlyDiff = isInitialSetup ? null : round(sub(proposedGross, currentGross))
  const annualizedDiff = monthlyDiff === null ? null : round(mul(monthlyDiff, TWELVE))
  const incrementPct = isInitialSetup
    ? null
    : round(mul(div(sub(proposedGross, currentGross), currentGross), HUNDRED)).toFixed(2)

  const additions: ComponentDiffEntry[] = []
  const removals: ComponentDiffEntry[] = []
  const changes: ComponentDiffEntry[] = []

  for (const [code, nextComp] of proposedMap.entries()) {
    const prevComp = currentMap.get(code)
    if (!prevComp) {
      additions.push({
        code,
        displayName: nextComp.displayName,
        type: nextComp.type,
        previousAmount: null,
        proposedAmount: serializeMoney(nextComp.dec),
        difference: serializeMoney(nextComp.dec),
      })
    } else if (!prevComp.dec.equals(nextComp.dec) || prevComp.type !== nextComp.type) {
      changes.push({
        code,
        displayName: nextComp.displayName,
        type: nextComp.type,
        previousAmount: serializeMoney(prevComp.dec),
        proposedAmount: serializeMoney(nextComp.dec),
        difference: serializeMoney(sub(nextComp.dec, prevComp.dec)),
      })
    }
  }

  for (const [code, prevComp] of currentMap.entries()) {
    if (!proposedMap.has(code)) {
      removals.push({
        code,
        displayName: prevComp.displayName,
        type: prevComp.type,
        previousAmount: serializeMoney(prevComp.dec),
        proposedAmount: null,
        difference: serializeMoney(sub(ZERO, prevComp.dec)),
      })
    }
  }

  return {
    isInitialSetup,
    existingMonthlyGross: isInitialSetup ? null : serializeMoney(currentGross),
    proposedMonthlyGross: serializeMoney(proposedGross),
    monthlyDifference: monthlyDiff === null ? null : serializeMoney(monthlyDiff),
    annualizedDifference: annualizedDiff === null ? null : serializeMoney(annualizedDiff),
    incrementPercentage: incrementPct,
    additions,
    removals,
    changes,
  }
}

export type ComponentComparisonStatus = 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED'

export interface DetailedComponentComparisonRow {
  code: string
  displayName: string
  type: 'EARNING' | 'DEDUCTION'
  status: ComponentComparisonStatus
  previousAmount: string | null
  proposedAmount: string | null
  difference: string
  calculationType: 'FIXED_AMOUNT' | 'PERCENTAGE'
  percentageValue: string | null
  percentageBasis: string | null
}

export interface DetailedSalaryComparison {
  isInitialSetup: boolean
  isReduction: boolean
  isRedistribution: boolean
  previousMonthlyBasic: string | null
  proposedMonthlyBasic: string
  previousMonthlyGross: string | null
  proposedMonthlyGross: string
  monthlyDifference: string | null
  previousAnnualizedGross: string | null
  proposedAnnualizedGross: string
  annualizedDifference: string | null
  incrementPercentage: string | null
  previousFixedDeductions: string | null
  proposedFixedDeductions: string
  previousPreStatutoryBalance: string | null
  proposedPreStatutoryBalance: string
  componentRows: DetailedComponentComparisonRow[]
}

export interface DetailedComparableComponent extends ComparableComponent {
  calculationType?: string | null
  percentageValue?: Prisma.Decimal | string | number | null
  percentageBasis?: string | null
}

/**
 * Pure server-side detailed component comparison using Prisma.Decimal exclusively.
 * Classifies every earning/deduction component as ADDED, REMOVED, CHANGED, or UNCHANGED.
 * Never fabricates 100% increment on initial setup or divides by zero.
 */
export function buildDetailedSalaryComparison(
  current: ReadonlyArray<DetailedComparableComponent> | null | undefined,
  proposed: ReadonlyArray<DetailedComparableComponent>
): DetailedSalaryComparison {
  const proposedMap = new Map<
    string,
    DetailedComparableComponent & { code: string; dec: Prisma.Decimal }
  >()
  let proposedBasic = ZERO
  let proposedGross = ZERO
  let proposedDed = ZERO

  for (const c of proposed) {
    const code = normalizeComponentCode(c.code)
    const dec = round(parseStrictDecimal(c.resolvedAmount, `proposed.${code}`))
    proposedMap.set(code, { ...c, code, dec })
    if (c.type === 'EARNING') {
      proposedGross = add(proposedGross, dec)
      if (code === 'BASIC') proposedBasic = add(proposedBasic, dec)
    } else {
      proposedDed = add(proposedDed, dec)
    }
  }

  const currentMap = new Map<
    string,
    DetailedComparableComponent & { code: string; dec: Prisma.Decimal }
  >()
  let currentBasic = ZERO
  let currentGross = ZERO
  let currentDed = ZERO
  let hasCurrent = false

  if (current && current.length > 0) {
    hasCurrent = true
    for (const c of current) {
      const code = normalizeComponentCode(c.code)
      const dec = round(parseStrictDecimal(c.resolvedAmount, `current.${code}`))
      currentMap.set(code, { ...c, code, dec })
      if (c.type === 'EARNING') {
        currentGross = add(currentGross, dec)
        if (code === 'BASIC') currentBasic = add(currentBasic, dec)
      } else {
        currentDed = add(currentDed, dec)
      }
    }
  }

  const isInitialSetup = !hasCurrent || currentGross.lessThanOrEqualTo(ZERO)
  const monthlyDiff = isInitialSetup ? null : round(sub(proposedGross, currentGross))
  const annualizedPrev = isInitialSetup ? null : round(mul(currentGross, TWELVE))
  const annualizedProp = round(mul(proposedGross, TWELVE))
  const annualizedDiff = monthlyDiff === null ? null : round(mul(monthlyDiff, TWELVE))
  const incrementPct = isInitialSetup
    ? null
    : round(mul(div(sub(proposedGross, currentGross), currentGross), HUNDRED)).toFixed(2)
  const isReduction = monthlyDiff !== null && monthlyDiff.isNegative()

  const componentRows: DetailedComponentComparisonRow[] = []
  let hasComponentDelta = false

  for (const [code, nextComp] of proposedMap.entries()) {
    const prevComp = currentMap.get(code)
    const calcType: 'FIXED_AMOUNT' | 'PERCENTAGE' =
      nextComp.calculationType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT'
    const pctVal =
      nextComp.percentageValue != null
        ? parseStrictDecimal(nextComp.percentageValue, `proposed.${code}.percentageValue`).toFixed(4)
        : null

    if (!prevComp) {
      hasComponentDelta = true
      componentRows.push({
        code,
        displayName: nextComp.displayName,
        type: nextComp.type,
        status: 'ADDED',
        previousAmount: null,
        proposedAmount: serializeMoney(nextComp.dec),
        difference: serializeMoney(nextComp.dec),
        calculationType: calcType,
        percentageValue: pctVal,
        percentageBasis: nextComp.percentageBasis ?? null,
      })
    } else {
      const diff = round(sub(nextComp.dec, prevComp.dec))
      const changed = !diff.isZero() || prevComp.type !== nextComp.type
      if (changed) hasComponentDelta = true
      componentRows.push({
        code,
        displayName: nextComp.displayName,
        type: nextComp.type,
        status: changed ? 'CHANGED' : 'UNCHANGED',
        previousAmount: serializeMoney(prevComp.dec),
        proposedAmount: serializeMoney(nextComp.dec),
        difference: serializeMoney(diff),
        calculationType: calcType,
        percentageValue: pctVal,
        percentageBasis: nextComp.percentageBasis ?? null,
      })
    }
  }

  for (const [code, prevComp] of currentMap.entries()) {
    if (!proposedMap.has(code)) {
      hasComponentDelta = true
      componentRows.push({
        code,
        displayName: prevComp.displayName,
        type: prevComp.type,
        status: 'REMOVED',
        previousAmount: serializeMoney(prevComp.dec),
        proposedAmount: null,
        difference: serializeMoney(sub(ZERO, prevComp.dec)),
        calculationType:
          prevComp.calculationType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT',
        percentageValue:
          prevComp.percentageValue != null
            ? parseStrictDecimal(prevComp.percentageValue, `current.${code}.percentageValue`).toFixed(4)
            : null,
        percentageBasis: prevComp.percentageBasis ?? null,
      })
    }
  }

  // Sort: earnings first (BASIC pinned at top), then deductions
  componentRows.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'EARNING' ? -1 : 1
    if (a.code === 'BASIC') return -1
    if (b.code === 'BASIC') return 1
    return a.displayName.localeCompare(b.displayName)
  })

  const isRedistribution = Boolean(!isInitialSetup && monthlyDiff && monthlyDiff.isZero() && hasComponentDelta)
  const prevPreStat = isInitialSetup ? null : round(sub(currentGross, currentDed))
  const propPreStat = round(sub(proposedGross, proposedDed))

  return {
    isInitialSetup,
    isReduction,
    isRedistribution,
    previousMonthlyBasic: isInitialSetup ? null : serializeMoney(currentBasic),
    proposedMonthlyBasic: serializeMoney(proposedBasic),
    previousMonthlyGross: isInitialSetup ? null : serializeMoney(currentGross),
    proposedMonthlyGross: serializeMoney(proposedGross),
    monthlyDifference: monthlyDiff === null ? null : serializeMoney(monthlyDiff),
    previousAnnualizedGross: annualizedPrev === null ? null : serializeMoney(annualizedPrev),
    proposedAnnualizedGross: serializeMoney(annualizedProp),
    annualizedDifference: annualizedDiff === null ? null : serializeMoney(annualizedDiff),
    incrementPercentage: incrementPct,
    previousFixedDeductions: isInitialSetup ? null : serializeMoney(currentDed),
    proposedFixedDeductions: serializeMoney(proposedDed),
    previousPreStatutoryBalance: prevPreStat === null ? null : serializeMoney(prevPreStat),
    proposedPreStatutoryBalance: serializeMoney(propPreStat),
    componentRows,
  }
}

export interface SalaryTemplateComponentMetadata {
  code: string
  displayName: string
  type: SalaryComponentType
  calculationType: SalaryComponentCalcType
  isTaxable: boolean
}

/**
 * Strips all monetary values, percentage rates, calculation bases, personal data,
 * identifiers, and history when copying component definitions for a template or
 * another employee.
 */
export function copyComponentStructureOnly(
  components: ReadonlyArray<{
    code?: string | null
    name?: string | null
    displayName?: string | null
    type: string
    calculationType?: string | null
    isTaxable?: boolean
  }>
): SalaryTemplateComponentMetadata[] {
  const seen = new Set<string>()
  const result: SalaryTemplateComponentMetadata[] = []

  for (const comp of components) {
    const rawCode = comp.code || comp.name || comp.displayName || ''
    const code = normalizeComponentCode(rawCode)
    if (!code || RESERVED_STATUTORY_CODES.has(code) || seen.has(code)) continue
    seen.add(code)

    const type: SalaryComponentType = comp.type.toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING'
    const calcType: SalaryComponentCalcType =
      code === 'BASIC'
        ? 'FIXED_AMOUNT'
        : comp.calculationType?.toUpperCase() === 'PERCENTAGE'
          ? 'PERCENTAGE'
          : 'FIXED_AMOUNT'

    result.push({
      code,
      displayName: (comp.displayName || comp.name || code).trim(),
      type,
      calculationType: calcType,
      isTaxable: type === 'EARNING' ? comp.isTaxable !== false : false,
    })
  }

  return result
}

export function parseEffectiveDateKey(dateKey: string): Date {
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new SalaryStructureValidationError(
      'effectiveFrom must be a valid YYYY-MM-DD date',
      'INVALID_EFFECTIVE_DATE',
      'effectiveFrom'
    )
  }
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0))
}

export function isMonthStartDateKey(dateKey: string): boolean {
  return DATE_KEY_REGEX.test(dateKey) && dateKey.endsWith('-01')
}

export function isFuturePayrollMonthStart(dateKey: string, now: Date = new Date()): boolean {
  if (!isMonthStartDateKey(dateKey)) return false
  const candidate = parseEffectiveDateKey(dateKey)
  const nextMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0))
  return candidate.getTime() >= nextMonthStart.getTime()
}

// ============ STRICT ZOD SCHEMAS ============

export const salaryComponentInputSchema = z.object({
  code: z.string().trim().max(64).optional().nullable(),
  displayName: z.string().trim().min(1, 'Component display name is required').max(100),
  type: z.enum(SALARY_COMPONENT_TYPES),
  calculationType: z.enum(SALARY_COMPONENT_CALC_TYPES),
  fixedAmount: z.string().trim().optional().nullable(),
  percentageValue: z.string().trim().optional().nullable(),
  percentageBasis: z.string().trim().optional().nullable(),
  isTaxable: z.boolean().optional(),
  isStatutory: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100).optional(),
})

export interface DraftComponentPayload {
  code: string
  displayName: string
  type: SalaryComponentType
  calculationType: SalaryComponentCalcType
  fixedAmount: string | null
  percentageValue: string | null
  percentageBasis: SalaryPercentageBasis | null
  isTaxable: boolean
  isStatutory: false
  sortOrder: number
}

/**
 * Draft persistence validator (Option A).
 * Preserves blank/null inputs separately from explicit "0" / "0.00" values.
 * Allows missing BASIC, partial component names, and percentage components awaiting BASIC.
 * Still rejects negative amounts, malformed/non-finite numbers, invalid percentages,
 * reserved statutory codes, unsupported percentage bases, and isStatutory=true.
 */
export function validateDraftComponents(
  inputs: ReadonlyArray<{
    code?: string | null
    displayName?: string | null
    type: SalaryComponentType
    calculationType: SalaryComponentCalcType
    fixedAmount?: string | null
    percentageValue?: string | null
    percentageBasis?: string | null
    isTaxable?: boolean
    isStatutory?: boolean
    sortOrder?: number
  }>
): DraftComponentPayload[] {
  const result: DraftComponentPayload[] = []

  for (let i = 0; i < inputs.length; i++) {
    const raw = inputs[i]
    const displayName = (raw.displayName ?? '').trim()
    const rawCodeInput = raw.code && raw.code.trim() ? raw.code : displayName
    const code = rawCodeInput ? normalizeComponentCode(rawCodeInput) : ''

    if (code && RESERVED_STATUTORY_CODES.has(code)) {
      throw new SalaryStructureValidationError(
        `Component code "${code}" is reserved for statutory or system payroll calculations`,
        'RESERVED_COMPONENT_CODE',
        `components.${i}.code`
      )
    }

    if (raw.isStatutory === true) {
      throw new SalaryStructureValidationError(
        `Manual salary components cannot be marked statutory`,
        'STATUTORY_FLAG_FORBIDDEN',
        `components.${i}.isStatutory`
      )
    }

    const type = raw.type
    if (type !== 'EARNING' && type !== 'DEDUCTION') {
      throw new SalaryStructureValidationError(
        `Component must be EARNING or DEDUCTION`,
        'INVALID_COMPONENT_TYPE',
        `components.${i}.type`
      )
    }

    const calcType = code === 'BASIC' ? 'FIXED_AMOUNT' : raw.calculationType
    if (calcType !== 'FIXED_AMOUNT' && calcType !== 'PERCENTAGE') {
      throw new SalaryStructureValidationError(
        `Component must use FIXED_AMOUNT or PERCENTAGE calculation`,
        'INVALID_CALCULATION_TYPE',
        `components.${i}.calculationType`
      )
    }

    let fixedAmount: string | null = null
    let percentageValue: string | null = null
    let percentageBasis: SalaryPercentageBasis | null = null

    if (calcType === 'FIXED_AMOUNT') {
      const trimmed = typeof raw.fixedAmount === 'string' ? raw.fixedAmount.trim() : ''
      if (trimmed !== '') {
        const dec = parseStrictDecimal(trimmed, `components.${i}.fixedAmount`)
        if (dec.isNegative()) {
          throw new SalaryStructureValidationError(
            `Component "${displayName || code || i}" cannot have a negative amount`,
            'NEGATIVE_AMOUNT',
            `components.${i}.fixedAmount`
          )
        }
        // Preserve explicit numeric text (including "0" / "0.00") distinctly from blank/null
        fixedAmount = trimmed
      }
    } else {
      const pctBasisRaw = (raw.percentageBasis ?? '').trim().toUpperCase()
      if (pctBasisRaw) {
        if (!SUPPORTED_PERCENTAGE_BASES.includes(pctBasisRaw as SalaryPercentageBasis)) {
          throw new SalaryStructureValidationError(
            `Unsupported calculation basis "${pctBasisRaw}". Supported bases: ${SUPPORTED_PERCENTAGE_BASES.join(', ')}`,
            'UNSUPPORTED_PERCENTAGE_BASIS',
            `components.${i}.percentageBasis`
          )
        }
        percentageBasis = pctBasisRaw as SalaryPercentageBasis
      } else {
        percentageBasis = 'BASIC'
      }

      const trimmedPct = typeof raw.percentageValue === 'string' ? raw.percentageValue.trim() : ''
      if (trimmedPct !== '') {
        const pctDec = parseStrictDecimal(trimmedPct, `components.${i}.percentageValue`)
        if (pctDec.lessThanOrEqualTo(ZERO) || pctDec.greaterThan(HUNDRED)) {
          throw new SalaryStructureValidationError(
            `Percentage value for "${displayName || code || i}" must be greater than 0 and at most 100`,
            'INVALID_PERCENTAGE',
            `components.${i}.percentageValue`
          )
        }
        percentageValue = trimmedPct
      }
    }

    result.push({
      code,
      displayName,
      type,
      calculationType: calcType,
      fixedAmount,
      percentageValue,
      percentageBasis,
      isTaxable: type === 'EARNING' ? raw.isTaxable !== false : false,
      isStatutory: false,
      sortOrder: raw.sortOrder ?? i,
    })
  }

  return result
}

export const salaryDraftComponentSchema = z.object({
  code: z.string().trim().max(64).optional().nullable(),
  displayName: z.string().trim().max(100).optional().nullable(),
  type: z.enum(SALARY_COMPONENT_TYPES),
  calculationType: z.enum(SALARY_COMPONENT_CALC_TYPES),
  fixedAmount: z.string().trim().optional().nullable(),
  percentageValue: z.string().trim().optional().nullable(),
  percentageBasis: z.string().trim().optional().nullable(),
  isTaxable: z.boolean().optional(),
  isStatutory: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100).optional(),
})

export const salaryStructureCreateSchema = z.object({
  companyId: z.string().trim().min(1, 'companyId is required'),
  employeeId: z.string().trim().min(1, 'employeeId is required'),
  effectiveFrom: z.string().trim().regex(DATE_KEY_REGEX, 'effectiveFrom must be YYYY-MM-DD').optional().nullable().or(z.literal('')),
  isInitialSetup: z.boolean().optional().default(false),
  changeReason: z.string().trim().max(SALARY_CHANGE_REASON_MAX).optional().nullable(),
  components: z.array(salaryDraftComponentSchema).max(40).default([]),
})

export const salaryStructureUpdateSchema = z.object({
  expectedVersion: z.number().int().min(1, 'expectedVersion is required'),
  effectiveFrom: z.string().trim().regex(DATE_KEY_REGEX, 'effectiveFrom must be YYYY-MM-DD').optional().nullable().or(z.literal('')),
  changeReason: z.string().trim().max(SALARY_CHANGE_REASON_MAX).optional().nullable(),
  components: z.array(salaryDraftComponentSchema).max(40),
})

export const salaryStructurePreviewSchema = z.object({
  companyId: z.string().trim().min(1).optional(),
  employeeId: z.string().trim().min(1).optional(),
  components: z.array(salaryComponentInputSchema).min(1).max(40),
})

export const salaryStructureSubmitSchema = z.object({
  expectedVersion: z.number().int().min(1, 'expectedVersion is required'),
})

export const salaryStructureApproveSchema = z.object({
  expectedVersion: z.number().int().min(1, 'expectedVersion is required'),
  expectedPreviousStructureId: z.union([z.string().trim().min(1), z.null()]),
  confirmSalaryReduction: z.boolean().optional(),
  reviewComment: z.string().trim().max(SALARY_REVIEW_COMMENT_MAX).optional().nullable(),
})

export const salaryStructureRejectSchema = z.object({
  expectedVersion: z.number().int().min(1, 'expectedVersion is required'),
  reviewComment: z.string().trim().max(SALARY_REVIEW_COMMENT_MAX).optional().nullable(),
})

export const salaryTemplateComponentInputSchema = z
  .object({
    code: z.string().trim().max(64).optional().nullable(),
    displayName: z.string().trim().min(1, 'Component display name is required').max(100),
    type: z.enum(SALARY_COMPONENT_TYPES),
    calculationType: z.enum(SALARY_COMPONENT_CALC_TYPES),
    isTaxable: z.boolean().optional(),
  })
  .strict()

export const salaryTemplateCreateSchema = z
  .object({
    companyId: z.string().trim().min(1, 'companyId is required'),
    name: z.string().trim().min(2, 'Template name must be at least 2 characters').max(100),
    description: z.string().trim().max(300).optional().nullable(),
    sourceEmployeeId: z.string().trim().min(1).optional(),
    components: z.array(salaryTemplateComponentInputSchema).min(1).max(40).optional(),
  })
  .strict()

export const salaryTemplateUpdateSchema = z
  .object({
    name: z.string().trim().min(2, 'Template name must be at least 2 characters').max(100),
    description: z.string().trim().max(300).optional().nullable(),
    components: z.array(salaryTemplateComponentInputSchema).min(1, 'At least one component is required').max(40),
  })
  .strict()

export const salaryTemplateRestoreSchema = z
  .object({
    name: z.string().trim().min(2, 'Template name must be at least 2 characters').max(100).optional(),
  })
  .strict()

/**
 * Validates reusable salary template components strictly.
 * Enforces mandatory fixed BASIC earning, unique normalized codes, and rejects
 * reserved statutory/system codes. Never accepts monetary values or percentages.
 */
export function validateTemplateComponents(
  components: ReadonlyArray<{
    code?: string | null
    displayName: string
    type: SalaryComponentType
    calculationType: SalaryComponentCalcType
    isTaxable?: boolean
  }>
): SalaryTemplateComponentMetadata[] {
  const seen = new Set<string>()
  const result: SalaryTemplateComponentMetadata[] = []
  let hasBasic = false

  for (let i = 0; i < components.length; i++) {
    const raw = components[i]
    const displayName = raw.displayName.trim()
    if (!displayName) {
      throw new SalaryStructureValidationError(
        `Template component at index ${i} requires a display name`,
        'MISSING_DISPLAY_NAME',
        `components.${i}.displayName`
      )
    }

    const code = normalizeComponentCode(raw.code && raw.code.trim() ? raw.code : displayName)
    if (!code) {
      throw new SalaryStructureValidationError(
        `Template component "${displayName}" produces an empty identifier`,
        'INVALID_COMPONENT_CODE',
        `components.${i}.code`
      )
    }

    if (RESERVED_STATUTORY_CODES.has(code)) {
      throw new SalaryStructureValidationError(
        `Component code "${code}" is reserved for statutory or system payroll calculations`,
        'RESERVED_COMPONENT_CODE',
        `components.${i}.code`
      )
    }

    if (seen.has(code)) {
      throw new SalaryStructureValidationError(
        `Duplicate template component "${code}" is not allowed`,
        'DUPLICATE_COMPONENT',
        `components.${i}.code`
      )
    }
    seen.add(code)

    if (code === 'BASIC') {
      if (raw.type !== 'EARNING') {
        throw new SalaryStructureValidationError('BASIC must be an EARNING component', 'INVALID_BASIC')
      }
      if (raw.calculationType !== 'FIXED_AMOUNT') {
        throw new SalaryStructureValidationError(
          'BASIC must use FIXED_AMOUNT calculation',
          'PERCENTAGE_BASIC_FORBIDDEN'
        )
      }
      hasBasic = true
    }

    result.push({
      code,
      displayName,
      type: raw.type,
      calculationType: raw.calculationType,
      isTaxable: raw.type === 'EARNING' ? raw.isTaxable !== false : false,
    })
  }

  if (!hasBasic) {
    throw new SalaryStructureValidationError(
      'Salary template must include one mandatory FIXED_AMOUNT BASIC earning component',
      'MISSING_BASIC'
    )
  }

  return result
}
