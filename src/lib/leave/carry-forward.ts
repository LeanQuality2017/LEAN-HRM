import { Prisma } from '@prisma/client'
import { toDecimal } from './accrual'

export const MAX_MONTHLY_CARRY_FORWARD = new Prisma.Decimal('1.00')
export const MAX_YEARLY_CARRY_FORWARD = new Prisma.Decimal('6.00')

const ZERO = new Prisma.Decimal('0.00')

export interface EarnedUnusedInput {
  credited: Prisma.Decimal | string | number
  used?: Prisma.Decimal | string | number
  encashed?: Prisma.Decimal | string | number
  lapsed?: Prisma.Decimal | string | number
  pending?: Prisma.Decimal | string | number
  alreadyCarriedForwardThisYear?: Prisma.Decimal | string | number
}

/**
 * Computes remaining earned unused leave eligible for monthly carry-forward.
 * Excludes used, encashed, lapsed, pending reservations, AND previously
 * carried-forward days so carried-forward days never generate extra entitlement.
 */
export function computeEligibleUnusedForCarryForward(
  input: EarnedUnusedInput
): Prisma.Decimal {
  const credited = Prisma.Decimal.max(ZERO, toDecimal(input.credited))
  const used = Prisma.Decimal.max(ZERO, toDecimal(input.used))
  const encashed = Prisma.Decimal.max(ZERO, toDecimal(input.encashed))
  const lapsed = Prisma.Decimal.max(ZERO, toDecimal(input.lapsed))
  const pending = Prisma.Decimal.max(ZERO, toDecimal(input.pending))
  const alreadyCarried = Prisma.Decimal.max(ZERO, toDecimal(input.alreadyCarriedForwardThisYear))

  return Prisma.Decimal.max(
    ZERO,
    credited.sub(used).sub(encashed).sub(lapsed).sub(pending).sub(alreadyCarried)
  ).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

export interface MonthlyCarryForwardInput {
  eligibleUnused: Prisma.Decimal | string | number
  alreadyCarriedForwardThisYear: Prisma.Decimal | string | number
}

export interface MonthlyCarryForwardResult {
  credit: Prisma.Decimal
  remainingYearlyCapAfter: Prisma.Decimal
}

export interface CarryForwardAllocationInput {
  credited: Prisma.Decimal | string | number
  carriedForward?: Prisma.Decimal | string | number
  credit: Prisma.Decimal | string | number
}

export interface CarryForwardAllocationResult {
  credited: Prisma.Decimal
  carriedForward: Prisma.Decimal
  applied: Prisma.Decimal
}

/**
 * Reclassifies unused earned credited days into carriedForward for L04.
 * Keeps total entitlement (`credited + carriedForward`) unchanged, never lets
 * credited go negative, and preserves any existing carried-forward opening balance.
 */
export function applyCarryForwardAllocation(
  input: CarryForwardAllocationInput
): CarryForwardAllocationResult {
  const credited = Prisma.Decimal.max(ZERO, toDecimal(input.credited))
  const carriedForward = Prisma.Decimal.max(ZERO, toDecimal(input.carriedForward))
  const requested = Prisma.Decimal.max(ZERO, toDecimal(input.credit))
  const applied = Prisma.Decimal.min(requested, credited).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP
  )

  return {
    credited: credited.sub(applied).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    carriedForward: carriedForward.add(applied).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    applied,
  }
}

/**
 * Pure L04 carry-forward calculation:
 * - Maximum 1.00 eligible unused day per month.
 * - Maximum 6.00 days per leave year.
 * - Never negative.
 */
export function computeMonthlyCarryForward(
  input: MonthlyCarryForwardInput
): MonthlyCarryForwardResult {
  const unused = Prisma.Decimal.max(ZERO, toDecimal(input.eligibleUnused))
  const already = Prisma.Decimal.max(ZERO, toDecimal(input.alreadyCarriedForwardThisYear))
  const remainingYearlyCap = Prisma.Decimal.max(ZERO, MAX_YEARLY_CARRY_FORWARD.sub(already))

  if (unused.lessThanOrEqualTo(ZERO) || remainingYearlyCap.lessThanOrEqualTo(ZERO)) {
    return {
      credit: ZERO,
      remainingYearlyCapAfter: remainingYearlyCap,
    }
  }

  const credit = Prisma.Decimal.min(
    MAX_MONTHLY_CARRY_FORWARD,
    unused,
    remainingYearlyCap
  ).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)

  return {
    credit,
    remainingYearlyCapAfter: Prisma.Decimal.max(ZERO, remainingYearlyCap.sub(credit)),
  }
}
