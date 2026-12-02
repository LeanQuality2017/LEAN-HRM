import { Prisma } from '@prisma/client'
import { add, div, serializeMoney, toDecimal, ZERO } from '@/lib/payroll/money'

export const MAX_INSTITUTE_MONEY = new Prisma.Decimal('9999999999.99')

const NON_NEGATIVE_MONEY_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/

export function parseNonNegativeMoney(input: unknown, fieldLabel = 'Amount'): Prisma.Decimal {
  let text: string

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new Error(`${fieldLabel} must be a finite non-negative amount`)
    }
    text = input.toString()
  } else if (input instanceof Prisma.Decimal) {
    text = input.toString()
  } else if (typeof input === 'string') {
    text = input.trim()
  } else {
    throw new Error(`${fieldLabel} must be a non-negative amount with at most 2 decimal places`)
  }

  if (!NON_NEGATIVE_MONEY_PATTERN.test(text)) {
    throw new Error(`${fieldLabel} must be a non-negative amount with at most 2 decimal places`)
  }

  const amount = new Prisma.Decimal(text)
  if (amount.greaterThan(MAX_INSTITUTE_MONEY)) {
    throw new Error(`${fieldLabel} cannot exceed ${MAX_INSTITUTE_MONEY.toFixed(2)}`)
  }

  return amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

export function parseCourseCreateFee(input: unknown): Prisma.Decimal {
  if (input === undefined || (typeof input === 'string' && input.trim() === '')) {
    return ZERO
  }
  return parseNonNegativeMoney(input, 'fee')
}

export function parseCourseUpdateFee(input: unknown): Prisma.Decimal | undefined {
  if (input === undefined) return undefined
  return parseNonNegativeMoney(input, 'fee')
}

export function parsePlacementSalary(input: unknown): Prisma.Decimal | null | undefined {
  if (input === undefined) return undefined
  if (input === null || (typeof input === 'string' && input.trim() === '')) return null
  return parseNonNegativeMoney(input, 'salary')
}

export function computeAveragePlacementSalary(
  rows: ReadonlyArray<{ salary: Prisma.Decimal | string | null | undefined }>
): string | null {
  const recordedSalaries = rows
    .map((row) => row.salary)
    .filter((salary): salary is Prisma.Decimal | string => (
      salary !== null && salary !== undefined && String(salary).trim() !== ''
    ))

  if (recordedSalaries.length === 0) return null

  const total = recordedSalaries.reduce<Prisma.Decimal>(
    (acc, salary) => add(acc, toDecimal(salary)),
    ZERO
  )
  const average = div(total, new Prisma.Decimal(recordedSalaries.length))
  return serializeMoney(average)
}
