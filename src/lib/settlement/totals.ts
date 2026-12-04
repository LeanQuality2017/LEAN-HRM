import { Prisma } from '@prisma/client'
import { add, max, round, sub, toDecimal, ZERO } from '@/lib/payroll/money'
import { FULL_AND_FINAL_LINE_TYPE } from '@/lib/constants'

export interface FullAndFinalLineInput {
  type: string
  amount: Prisma.Decimal | string | number
}

export interface FullAndFinalTotals {
  totalAdditions: Prisma.Decimal
  totalDeductions: Prisma.Decimal
  netPayable: Prisma.Decimal
  recoverableBalance: Prisma.Decimal
}

/**
 * Derives settlement totals from the auto-computed final-period salary net plus
 * the SUPER_ADMIN manual line items.
 *
 * Invariant: netPayable is never negative. When deductions exceed additions the
 * difference is surfaced as recoverableBalance, matching the existing
 * settlement.ts net-never-negative behaviour without reusing its divisors or
 * automatic leave encashment defaults.
 */
export function computeFullAndFinalTotals(
  finalSalaryNet: Prisma.Decimal | string | number | null | undefined,
  lineItems: readonly FullAndFinalLineInput[]
): FullAndFinalTotals {
  let additions = round(max(ZERO, toDecimal(finalSalaryNet)))
  let deductions = ZERO

  for (const item of lineItems) {
    const amount = round(toDecimal(item.amount))
    if (!amount.greaterThan(ZERO)) {
      throw new Error('Full and final line item amount must be greater than 0')
    }

    if (item.type === FULL_AND_FINAL_LINE_TYPE.ADDITION) {
      additions = add(additions, amount)
    } else if (item.type === FULL_AND_FINAL_LINE_TYPE.DEDUCTION) {
      deductions = add(deductions, amount)
    } else {
      throw new Error(`Unknown full and final line item type: ${item.type}`)
    }
  }

  const totalAdditions = round(additions)
  const totalDeductions = round(deductions)
  const difference = sub(totalAdditions, totalDeductions)

  return {
    totalAdditions,
    totalDeductions,
    netPayable: difference.isNegative() ? ZERO : round(difference),
    recoverableBalance: difference.isNegative()
      ? round(sub(totalDeductions, totalAdditions))
      : ZERO,
  }
}
