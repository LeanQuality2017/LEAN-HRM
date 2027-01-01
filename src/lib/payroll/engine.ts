import { Prisma } from '@prisma/client'
import { add, div, max, mul, round, sub, toDecimal, ZERO } from './money'
import { resolveStructure, EmployeeSalaryInput } from './salary'
import { computeLop, CompanyPayRuleInput, EmployeeDatesInput, AttendanceSummaryInput } from './attendance'
import { epf, eps, esi, pfWages, professionalTax } from './statutory'
import { calculateMonthlyTds, resolveFinancialYear, DeclaredDeductionsInput } from './tds'
import { PayrollCalculationError } from './errors'
import { EPF_CONFIG } from './statutory-config'

export { PayrollCalculationError } from './errors'

export interface StatutoryProfileInput {
  pfApplicable?: boolean
  pfCeiling?: boolean
  esiApplicable?: boolean
  ptState?: string
  tdsRegime?: string | null
}

export interface RunContext {
  runId: string
  companyId?: string
  month: number
  year: number
  /** Authoritative IANA company timezone passed into computeLop (defaults to Asia/Kolkata). */
  timeZone?: string
  employee: EmployeeSalaryInput &
    EmployeeDatesInput & {
      hourlyRate?: Prisma.Decimal | string | number | null
      statutoryProfile?: StatutoryProfileInput | null
    }
  payRule: CompanyPayRuleInput
  summary?: AttendanceSummaryInput | null
  previousTdsDeducted?: Prisma.Decimal | string | number | null
  declaredDeductions?: DeclaredDeductionsInput | null
  totalWorkingDays?: Prisma.Decimal | number
}

export interface PayrollLineDraft {
  runId: string
  employeeId: string
  gross: Prisma.Decimal
  deductions: Prisma.Decimal
  statutory: Prisma.Decimal
  tds: Prisma.Decimal
  net: Prisma.Decimal
  daysPaid: Prisma.Decimal
  lopDays: Prisma.Decimal
  componentBreakdown: string
}

/**
 * Pure calculation engine for a single employee's payslip.
 * Completely dependency-free and DB-free.
 * 
 * Flow:
 * 1. Computes LOP and paid days proration via computeLop
 * 2. Resolves effective salary structure via resolveStructure
 * 3. Prorates earning components
 * 4. Calculates overtime (OT)
 * 5. Calculates statutory deductions (PF, ESI, PT, TDS)
 * 6. Calculates total deductions
 * 7. Applies Negative Net Guard
 * 8. Returns draft PayrollLine with comprehensive JSON snapshot
 */
export function computePayslip(context: RunContext): PayrollLineDraft {
  // 1. Attendance & Proration
  const attendance = computeLop(context.summary, context.payRule, {
    employee: context.employee,
    month: context.month,
    year: context.year,
    totalWorkingDays: context.totalWorkingDays,
    timeZone: context.timeZone,
  })

  // 2. Resolve Structure (strictly isolated by companyId when provided)
  const structure = resolveStructure(context.employee, context.month, context.year, {
    companyId: context.companyId,
  })

  if (structure.hasAmbiguousOverlap) {
    throw new PayrollCalculationError(
      `Ambiguous overlapping salary structures found for employee ${context.employee.id} in payroll period ${context.month}/${context.year}.`
    )
  }

  if (structure.hasAmbiguousLegacyOwnership) {
    throw new PayrollCalculationError(
      `Ambiguous legacy salary ownership for shared employee ${context.employee.id}: an unscoped legacy SalaryStructure cannot be assigned automatically across multiple companies. Create and approve a company-scoped salary structure to resolve.`
    )
  }

  // 3. Prorate Earnings (GROSS mode: combined proration; BASIC mode: employment proration + BASIC-only LOP)
  const lopMode = (context.payRule.lopDeductionMode ?? 'GROSS').trim().toUpperCase()
  const isBasicLopMode = lopMode === 'BASIC'

  const earningComponents = structure.components.filter((c) => c.type === 'EARNING')
  const proratedEarnings: Array<{ name: string; amount: Prisma.Decimal }> = []
  let proratedGross = ZERO
  let proratedBasic = ZERO
  let basicBeforeLop = ZERO
  let lopDeduction = ZERO

  if (isBasicLopMode) {
    if (structure.revisionSupersedesStructure) {
      throw new PayrollCalculationError(
        `BASIC LOP mode requires an updated salary structure after salary revision for employee ${context.employee.id}; refusing to synthesize BASIC as 50% of gross.`
      )
    }
    if (structure.isSynthesized) {
      throw new PayrollCalculationError(
        `BASIC LOP mode requires an authoritative salary structure with a BASIC component for employee ${context.employee.id}; refusing to fabricate BASIC or fall back to GROSS.`
      )
    }

    const basicComponents = earningComponents.filter((c) => c.name === 'BASIC')
    if (basicComponents.length === 0) {
      throw new PayrollCalculationError(
        `BASIC LOP mode requires an authoritative BASIC salary component for employee ${context.employee.id}, but none is configured.`
      )
    }
    if (basicComponents.length > 1) {
      throw new PayrollCalculationError(
        `BASIC LOP mode found multiple ambiguous BASIC salary components (${basicComponents.length}) for employee ${context.employee.id}.`
      )
    }

    const contractualBasic = basicComponents[0].amount
    if (contractualBasic.lessThanOrEqualTo(ZERO)) {
      throw new PayrollCalculationError(
        `BASIC LOP mode requires a positive BASIC salary component for employee ${context.employee.id}, but configured amount is ${contractualBasic.toString()}.`
      )
    }

    if (attendance.employmentProrationFactor.isZero() || structure.gross.isZero()) {
      for (const comp of earningComponents) {
        proratedEarnings.push({ name: comp.name, amount: ZERO })
      }
    } else {
      for (const comp of earningComponents) {
        const employmentProrated = round(mul(comp.amount, attendance.employmentProrationFactor))
        if (comp.name === 'BASIC') {
          basicBeforeLop = employmentProrated
          if (attendance.attendanceLopDays.greaterThan(ZERO) && attendance.lopDivisor.greaterThan(ZERO)) {
            const rawLopDeduction = round(
              div(mul(contractualBasic, attendance.attendanceLopDays), attendance.lopDivisor)
            )
            // Never allow BASIC to become negative solely due to LOP deduction
            lopDeduction = rawLopDeduction.greaterThan(employmentProrated)
              ? employmentProrated
              : rawLopDeduction
          }
          const adjustedBasic = max(ZERO, sub(employmentProrated, lopDeduction))
          proratedEarnings.push({ name: comp.name, amount: adjustedBasic })
          proratedGross = add(proratedGross, adjustedBasic)
          proratedBasic = adjustedBasic
        } else {
          proratedEarnings.push({ name: comp.name, amount: employmentProrated })
          proratedGross = add(proratedGross, employmentProrated)
        }
      }
    }
  } else {
    if (attendance.paidDays.isZero() || structure.gross.isZero()) {
      // Full LOP or Zero salary
      for (const comp of earningComponents) {
        proratedEarnings.push({ name: comp.name, amount: ZERO })
      }
    } else {
      for (const comp of earningComponents) {
        const prorated = round(mul(comp.amount, attendance.prorationFactor))
        proratedEarnings.push({ name: comp.name, amount: prorated })
        proratedGross = add(proratedGross, prorated)
        if (comp.name === 'BASIC') {
          proratedBasic = prorated
        }
      }
    }
  }

  // 4. Overtime Calculation (disabled unless payRule.otMultiplier > 0 is explicitly configured)
  let otAmount = ZERO
  const otMultiplier = toDecimal(context.payRule.otMultiplier ?? ZERO)
  if (attendance.otHours.greaterThan(ZERO) && otMultiplier.greaterThan(ZERO)) {
    let hourlyRate: Prisma.Decimal

    if (context.employee.hourlyRate && !toDecimal(context.employee.hourlyRate).isZero()) {
      hourlyRate = toDecimal(context.employee.hourlyRate)
    } else if (structure.basic.greaterThan(ZERO) && attendance.totalMonthDays.greaterThan(ZERO)) {
      // Standard hourly rate derivation: Basic / (WorkingDays * 8 hours/day)
      const standardMonthlyHours = mul(attendance.totalMonthDays, new Prisma.Decimal('8.00'))
      hourlyRate = round(div(structure.basic, standardMonthlyHours), 4)
    } else {
      hourlyRate = ZERO
    }

    otAmount = round(mul(mul(attendance.otHours, hourlyRate), otMultiplier))
    if (otAmount.greaterThan(ZERO)) {
      proratedEarnings.push({ name: 'OVERTIME', amount: otAmount })
      proratedGross = add(proratedGross, otAmount)
    }
  }

  // 5. Statutory Deductions
  const profile: StatutoryProfileInput = context.employee.statutoryProfile ?? {
    pfApplicable: true,
    pfCeiling: true,
    esiApplicable: false,
    ptState: 'TN',
  }

  // EPF
  let employeePf = ZERO
  let employerEpf = ZERO
  let employerEps = ZERO
  if (profile.pfApplicable !== false && proratedBasic.greaterThan(ZERO)) {
    const eligiblePfWage = pfWages(proratedBasic, profile.pfCeiling !== false)
    employeePf = epf(eligiblePfWage)
    employerEpf = round(mul(eligiblePfWage, EPF_CONFIG.EMPLOYER_EPF_RATE.value))
    employerEps = eps(eligiblePfWage)
  }

  // ESI
  let employeeEsi = ZERO
  let employerEsi = ZERO
  if (profile.esiApplicable === true && proratedGross.greaterThan(ZERO)) {
    const esiResult = esi(proratedGross, true)
    employeeEsi = esiResult.employee
    employerEsi = esiResult.employer
  }

  // Professional Tax
  let pt = ZERO
  if (profile.ptState && proratedGross.greaterThan(ZERO)) {
    pt = professionalTax(profile.ptState, proratedGross)
  }

  // TDS
  let tax = ZERO
  if (profile.tdsRegime && profile.tdsRegime.trim() !== '') {
    const fy = resolveFinancialYear({ year: context.year, month: context.month })
    const monthInFY = context.month >= 4 ? context.month - 3 : context.month + 9
    const remainingMonthsInFY = Math.max(1, 12 - monthInFY + 1)
    const grossAnnualSalary = mul(structure.gross, new Prisma.Decimal('12.00'))

    const tdsResult = calculateMonthlyTds({
      regime: profile.tdsRegime,
      grossAnnualSalary,
      declaredDeductions: context.declaredDeductions ?? null,
      financialYear: fy,
      currentMonth: monthInFY,
      remainingMonthsInFY,
      previousTdsDeducted: context.previousTdsDeducted ? toDecimal(context.previousTdsDeducted) : ZERO,
    })

    tax = tdsResult.monthlyTds
  } else {
    throw new PayrollCalculationError('TDS regime not configured')
  }

  const statutory = add(add(add(employeePf, employeeEsi), pt), tax)

  // 6. Fixed / Non-statutory Deductions
  let otherDeductions = ZERO
  const proratedDeductionsList: Array<{ name: string; amount: Prisma.Decimal }> = []
  for (const comp of structure.components.filter((c) => c.type === 'DEDUCTION')) {
    // If not full LOP (or zero employment window in BASIC mode), apply fixed deduction
    const isZeroWindow = isBasicLopMode ? attendance.employmentProrationFactor.isZero() : attendance.paidDays.isZero()
    const amount = isZeroWindow ? ZERO : comp.amount
    otherDeductions = add(otherDeductions, amount)
    proratedDeductionsList.push({ name: comp.name, amount })
  }

  const totalDeductions = add(statutory, otherDeductions)

  // 7. Net Pay & Negative Net Guard
  const net = sub(proratedGross, totalDeductions)

  if (net.isNegative()) {
    throw new PayrollCalculationError(
      `Negative net salary (Net: ₹${net.toString()}, Gross: ₹${proratedGross.toString()}, Deductions: ₹${totalDeductions.toString()}) for employee ${context.employee.id}. Total deductions exceed gross earnings.`
    )
  }

  // 8. Snapshot Breakdown
  const componentBreakdown = JSON.stringify({
    month: context.month,
    year: context.year,
    earnings: proratedEarnings,
    deductions: proratedDeductionsList,
    statutory: {
      pf: {
        employee: employeePf,
        employerEpf,
        employerEps,
      },
      esi: {
        employee: employeeEsi,
        employer: employerEsi,
      },
      professionalTax: pt,
      tds: tax,
    },
    attendance: {
      totalMonthDays: attendance.totalMonthDays,
      paidDays: attendance.paidDays,
      lopDays: attendance.lopDays,
      lopDivisor: attendance.lopDivisor,
      lopDeductionMode: isBasicLopMode ? 'BASIC' : 'GROSS',
      employmentProrationFactor: attendance.employmentProrationFactor,
      unworkedEmploymentDays: attendance.unworkedEmploymentDays,
      attendanceLopDays: attendance.attendanceLopDays,
      ...(isBasicLopMode ? { basicBeforeLop, lopDeduction } : {}),
      otHours: attendance.otHours,
      otAmount,
    },
  })

  return {
    runId: context.runId,
    employeeId: context.employee.id,
    gross: round(proratedGross),
    deductions: round(totalDeductions),
    statutory: round(statutory),
    tds: round(tax),
    net: round(net),
    daysPaid: attendance.paidDays,
    lopDays: attendance.lopDays,
    componentBreakdown,
  }
}
