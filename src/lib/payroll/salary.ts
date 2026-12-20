import { Prisma } from '@prisma/client'
import { add, mul, round, sub, toDecimal, ZERO } from './money'

export interface SalaryComponentInput {
  name: string
  type: string // 'EARNING' | 'DEDUCTION'
  amount: Prisma.Decimal | string | number
  isTaxable?: boolean
  isStatutory?: boolean
}

export interface SalaryStructureInput {
  id?: string
  companyId?: string | null
  sourceProposalId?: string | null
  effectiveFrom: Date | string
  effectiveTo?: Date | string | null
  components: SalaryComponentInput[]
}

export interface SalaryRevisionInput {
  id?: string
  previousBase: Prisma.Decimal | string | number
  newBase: Prisma.Decimal | string | number
  effectiveFrom: Date | string
  reason?: string | null
}

export interface EmployeeSalaryInput {
  id: string
  baseSalary?: Prisma.Decimal | string | number
  salaryStructures?: SalaryStructureInput[]
  salaryRevisions?: SalaryRevisionInput[]
  /** Optional assignment list to detect ambiguous legacy (companyId = null) salary ownership on shared employees. */
  assignments?: Array<{ companyId: string }>
}

export interface ResolvedComponent {
  name: string
  type: 'EARNING' | 'DEDUCTION'
  amount: Prisma.Decimal
  isTaxable: boolean
  isStatutory: boolean
}

export interface ResolvedSalaryStructure {
  components: ResolvedComponent[]
  gross: Prisma.Decimal
  basic: Prisma.Decimal
  hra: Prisma.Decimal
  specialAllowance: Prisma.Decimal
  fixedDeductions: Prisma.Decimal
  /** True when components were synthesized from baseSalary/revision instead of an authoritative SalaryStructure. */
  isSynthesized: boolean
  /** True when a SalaryRevision is strictly newer than the active SalaryStructure. */
  revisionSupersedesStructure: boolean
  /** True when multiple structures overlap ambiguously for the same company and period. */
  hasAmbiguousOverlap?: boolean
  /** True when an unscoped legacy structure (companyId = null) belongs to a shared multi-company employee. */
  hasAmbiguousLegacyOwnership?: boolean
  /** True when structure belongs to the requested company (false for legacy companyId=null). */
  isCompanyScoped?: boolean
}

export interface ResolveStructureOptions {
  /** Authoritative payroll companyId; excludes structures belonging to other companies. */
  companyId?: string
  /** Optional total distinct company assignments for this employee to detect ambiguous legacy ownership. */
  companyAssignmentCount?: number
}

/**
 * Resolves the effective salary component breakdown for an employee in a given month/year.
 * Handles:
 * - Strict company isolation when options.companyId is provided (excludes other-company structures)
 * - Priority for company-scoped approved structures over legacy companyId=null structures
 * - Preventing legacy EmployeeSalaryRevision from silently overriding approved modern structures
 * - Ambiguous overlap detection for the same company and payroll period
 * - Synthesizing standard structure (50% Basic, 30% HRA, 20% Special Allowance) if un-decomposed
 * - Zero salary handling
 */
export function resolveStructure(
  employee: EmployeeSalaryInput,
  month: number,
  year: number,
  options?: ResolveStructureOptions
): ResolvedSalaryStructure {
  const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
  const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))
  const targetCompanyId = options?.companyId

  // Find latest salary revision effective on or before the month end
  const revisions = (employee.salaryRevisions ?? [])
    .filter((r) => new Date(r.effectiveFrom) <= monthEnd)
    .sort((a, b) => new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime())
  const latestRevision = revisions[0]

  // Filter structures active during the payroll month and isolate by company when provided
  const activeMatching = (employee.salaryStructures ?? [])
    .filter((s) => {
      if (targetCompanyId && s.companyId != null && s.companyId !== targetCompanyId) {
        return false
      }
      const from = new Date(s.effectiveFrom)
      const to = s.effectiveTo ? new Date(s.effectiveTo) : null
      return from <= monthEnd && (!to || to >= monthStart)
    })

  // Prefer company-owned structures over legacy (companyId == null) structures
  const companyOwnedActive = targetCompanyId
    ? activeMatching.filter((s) => s.companyId === targetCompanyId)
    : []
  const candidatePool = companyOwnedActive.length > 0 ? companyOwnedActive : activeMatching

  const structures = [...candidatePool].sort(
    (a, b) => new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime()
  )

  const activeStructure = structures[0]
  const hasAmbiguousOverlap = structures.length > 1
  const distinctCompanyCount =
    options?.companyAssignmentCount ??
    (employee.assignments ? new Set(employee.assignments.map((a) => a.companyId)).size : 0)
  const hasAmbiguousLegacyOwnership = Boolean(
    targetCompanyId &&
      activeStructure &&
      activeStructure.companyId == null &&
      distinctCompanyCount > 1
  )
  const isModernApprovedStructure = Boolean(
    activeStructure && (activeStructure.companyId != null || activeStructure.sourceProposalId != null)
  )

  // Check if a newer revision supersedes the active LEGACY structure.
  // Approved modern structures (companyId or sourceProposalId set) MUST NEVER be silently
  // overridden by legacy EmployeeSalaryRevision rows.
  const structureEffectiveFrom = activeStructure ? new Date(activeStructure.effectiveFrom) : null
  const revisionEffectiveFrom = latestRevision ? new Date(latestRevision.effectiveFrom) : null

  let components: ResolvedComponent[] = []
  let isSynthesized = false
  const revisionSupersedesStructure = Boolean(
    activeStructure &&
      !isModernApprovedStructure &&
      revisionEffectiveFrom &&
      structureEffectiveFrom &&
      revisionEffectiveFrom > structureEffectiveFrom
  )

  if (
    activeStructure &&
    (isModernApprovedStructure ||
      !revisionEffectiveFrom ||
      (structureEffectiveFrom && structureEffectiveFrom >= revisionEffectiveFrom))
  ) {
    // Structure is authoritative and up-to-date
    components = activeStructure.components.map((c) => ({
      name: c.name.trim().toUpperCase(),
      type: c.type.toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
      amount: round(toDecimal(c.amount)),
      isTaxable: c.isTaxable !== false,
      isStatutory: c.isStatutory === true,
    }))
  } else {
    // Synthesize component breakdown from latest revision or baseSalary
    isSynthesized = true
    const effectiveBase = latestRevision
      ? toDecimal(latestRevision.newBase)
      : toDecimal(employee.baseSalary ?? ZERO)

    if (effectiveBase.isZero() || effectiveBase.isNegative()) {
      components = [
        { name: 'BASIC', type: 'EARNING', amount: ZERO, isTaxable: true, isStatutory: true },
        { name: 'HRA', type: 'EARNING', amount: ZERO, isTaxable: true, isStatutory: false },
        { name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: ZERO, isTaxable: true, isStatutory: false },
      ]
    } else {
      // 50% Basic, 30% HRA, remainder to Special Allowance (avoiding rounding mismatch)
      const basic = round(mul(effectiveBase, new Prisma.Decimal('0.50')))
      const hra = round(mul(effectiveBase, new Prisma.Decimal('0.30')))
      const specialAllowance = sub(effectiveBase, add(basic, hra))

      components = [
        { name: 'BASIC', type: 'EARNING', amount: basic, isTaxable: true, isStatutory: true },
        { name: 'HRA', type: 'EARNING', amount: hra, isTaxable: true, isStatutory: false },
        { name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: specialAllowance, isTaxable: true, isStatutory: false },
      ]
    }
  }

  // Aggregate totals
  let gross = ZERO
  let basic = ZERO
  let hra = ZERO
  let specialAllowance = ZERO
  let fixedDeductions = ZERO

  for (const comp of components) {
    if (comp.type === 'EARNING') {
      gross = add(gross, comp.amount)
      if (comp.name === 'BASIC') basic = add(basic, comp.amount)
      else if (comp.name === 'HRA') hra = add(hra, comp.amount)
      else if (comp.name === 'SPECIAL_ALLOWANCE') specialAllowance = add(specialAllowance, comp.amount)
    } else {
      fixedDeductions = add(fixedDeductions, comp.amount)
    }
  }

  return {
    components,
    gross,
    basic,
    hra,
    specialAllowance,
    fixedDeductions,
    isSynthesized,
    revisionSupersedesStructure,
    hasAmbiguousOverlap,
    hasAmbiguousLegacyOwnership,
    isCompanyScoped: Boolean(activeStructure && activeStructure.companyId != null),
  }
}

