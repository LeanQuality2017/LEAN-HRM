import { Prisma } from '@prisma/client'
import { toDecimal } from './money'
import { resolveStructure, EmployeeSalaryInput } from './salary'
import type { CompanyPayRuleInput } from './attendance'

export interface PayRuleWithLopMode extends CompanyPayRuleInput {
  lopDeductionMode?: string | null
}

export type EmployeeSalaryRateInput = EmployeeSalaryInput & {
  employeeCode?: string | null
}

export interface PerDayRateParams {
  employee: EmployeeSalaryRateInput | null
  payRule: PayRuleWithLopMode
  month: number
  year: number
}

/**
 * Returns the effective LOP divisor for a company's pay rule in a given month/year.
 * Supports CALENDAR, FIXED_26, FIXED_30, and explicit lopDivisor.
 */
export function getLopDivisor(
  payRule: CompanyPayRuleInput,
  month: number,
  year: number
): Prisma.Decimal {
  const calendarDaysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  let divisor: Prisma.Decimal
  const basis = payRule.workingDaysBasis?.toUpperCase() ?? 'CALENDAR'

  if (basis === 'FIXED_26') {
    divisor = new Prisma.Decimal('26.00')
  } else if (basis === 'FIXED_30') {
    divisor = new Prisma.Decimal('30.00')
  } else {
    divisor = new Prisma.Decimal(calendarDaysInMonth)
  }

  if (payRule.lopDivisor !== null && payRule.lopDivisor !== undefined) {
    const dec = toDecimal(payRule.lopDivisor)
    if (!dec.isZero()) {
      divisor = dec
    }
  }

  return divisor
}

/**
 * Single source of truth for per-day rate calculation across payroll LOP and late punch adjustments.
 * Formula: baseAmount / divisor
 *
 * Supports lopDeductionMode: 'GROSS' (default) vs 'BASIC'.
 * If BASIC is specified but employee has no BASIC component, falls back to gross and logs a warning.
 */
export function perDayRate(params: PerDayRateParams): Prisma.Decimal {
  const { employee, payRule, month, year } = params
  const divisor = getLopDivisor(payRule, month, year)
  if (divisor.isZero()) {
    return new Prisma.Decimal('0.00')
  }

  const structure = employee ? resolveStructure(employee, month, year) : null
  const lopMode = payRule.lopDeductionMode?.toUpperCase() ?? 'GROSS'

  let baseAmount: Prisma.Decimal
  if (lopMode === 'BASIC') {
    if (structure && structure.basic.greaterThan(new Prisma.Decimal('0.00'))) {
      baseAmount = structure.basic
    } else {
      console.warn(
        `[rate] lopDeductionMode is BASIC but employee ${employee?.employeeCode || employee?.id || 'unknown'} has no BASIC salary component. Falling back to gross.`
      )
      baseAmount = structure
        ? structure.gross
        : (employee?.baseSalary ? new Prisma.Decimal(employee.baseSalary.toString()) : new Prisma.Decimal('0.00'))
    }
  } else {
    baseAmount = structure
      ? structure.gross
      : (employee?.baseSalary ? new Prisma.Decimal(employee.baseSalary.toString()) : new Prisma.Decimal('0.00'))
  }

  return baseAmount.dividedBy(divisor).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}
