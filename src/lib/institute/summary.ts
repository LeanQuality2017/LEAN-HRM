import { Prisma } from '@prisma/client'
import { FEE_KIND, FEE_STATUS } from '@/lib/constants'
import { div, serializeMoney, toDecimal, ZERO } from '@/lib/shared/money'
import { DEFAULT_TIMEZONE, localToUtc, toZonedParts } from '@/lib/shared/timezone'

export type FeeKindSumRow = {
  kind: string
  _sum: {
    amount: Prisma.Decimal | string | number | null
  }
}

export interface ZonedMonthBounds {
  start: Date
  endExclusive: Date
  year: number
  month: number
}

/**
 * Returns the UTC [start, endExclusive) bounds of the calendar month
 * containing `now` in the given IANA timezone (defaults to Asia/Kolkata).
 */
export function getZonedMonthBounds(
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE
): ZonedMonthBounds {
  const { year, month } = toZonedParts(now.toISOString(), timeZone)
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  return {
    start: new Date(localToUtc(year, month, 1, 0, 0, timeZone)),
    endExclusive: new Date(localToUtc(nextYear, nextMonth, 1, 0, 0, timeZone)),
    year,
    month,
  }
}

/**
 * Computes net collected amount from DB groupBy sums scoped to status=CONFIRMED.
 * Confirmed PAYMENT rows add to the total; confirmed REFUND rows subtract.
 * Pending cheques, bounced payments, and void records are excluded by query filter.
 */
export function computeNetFromKindSums(rows: ReadonlyArray<FeeKindSumRow>): Prisma.Decimal {
  let net = ZERO
  for (const row of rows) {
    if (row._sum.amount === null || row._sum.amount === undefined) continue
    const amount = toDecimal(row._sum.amount)
    if (row.kind === FEE_KIND.PAYMENT) {
      net = net.add(amount)
    } else if (row.kind === FEE_KIND.REFUND) {
      net = net.sub(amount)
    }
  }
  return net
}

/**
 * Helper to build the exact Prisma `where` clause for confirmed fee totals.
 */
export function buildConfirmedFeeAggregateWhere(
  scopeFilter: Prisma.FeePaymentWhereInput,
  monthBounds?: Pick<ZonedMonthBounds, 'start' | 'endExclusive'>
): Prisma.FeePaymentWhereInput {
  return {
    ...scopeFilter,
    status: FEE_STATUS.CONFIRMED,
    ...(monthBounds
      ? {
          paidAt: {
            gte: monthBounds.start,
            lt: monthBounds.endExclusive,
          },
        }
      : {}),
  }
}

/**
 * Computes an exact Decimal average from DB aggregate sum and count.
 * Returns null when count is 0 or sum is null.
 */
export function computeAverageFromSumCount(
  sum: Prisma.Decimal | string | number | null | undefined,
  count: number
): string | null {
  if (count <= 0 || sum === null || sum === undefined) return null
  const total = toDecimal(sum)
  const average = div(total, new Prisma.Decimal(count))
  return serializeMoney(average)
}

/**
 * Formats a truthful shown-vs-total count label when display rows may be capped.
 */
export function formatShownOfTotal(
  shownCount: number,
  totalCount: number,
  noun = 'records'
): string {
  if (totalCount === 0 || shownCount === 0) {
    return `Showing 0 of ${totalCount} ${noun}`
  }
  if (shownCount < totalCount) {
    return `Showing latest ${shownCount} of ${totalCount} ${noun}`
  }
  return `Showing 1 to ${shownCount} of ${totalCount} ${noun}`
}
