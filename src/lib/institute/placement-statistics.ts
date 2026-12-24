import { Prisma } from '@prisma/client'
import { add, div, serializeMoney, toDecimal, ZERO } from '@/lib/shared/money'
import { isConfirmedJoining, type JoiningOutcome } from './placement-outcomes'

export type PlacementStatRow = {
    status: string
    annualCtcInr: Prisma.Decimal | string | number | null
    actualJoiningDate: Date | null
    confirmedBy: string | null
}

export type PlacementStats = {
    totalReferrals: number
    confirmedJoined: number
    activeReferrals: number
    withdrawn: number
    rejected: number
    averageAnnualCtcInr: string | null
    placementRatePercent: number | null
}

const ACTIVE_STATUSES: ReadonlySet<string> = new Set([
    'REFERRED',
    'SHORTLISTED',
    'INTERVIEWING',
    'SELECTED',
    'OFFER_RECEIVED',
    'OFFER_ACCEPTED',
    'OFFER_DECLINED',
])

// A student counts as placed only with a confirmed actual joining.
// Average CTC excludes withdrawn offers and rows without an annual CTC value.
export function computePlacementStats(rows: ReadonlyArray<PlacementStatRow>, asOf: Date): PlacementStats {
    if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) throw new Error('Invalid statistics date')
    let confirmedJoined = 0
    let activeReferrals = 0
    let withdrawn = 0
    let rejected = 0
    let ctcCount = 0
    let ctcTotal = ZERO
    for (const row of rows) {
        const outcome: JoiningOutcome = {
            status: row.status,
            actualJoiningDate: row.actualJoiningDate,
            confirmedBy: row.confirmedBy,
        }
        if (isConfirmedJoining(outcome, asOf)) confirmedJoined += 1
        if (ACTIVE_STATUSES.has(row.status)) activeReferrals += 1
        if (row.status === 'WITHDRAWN') withdrawn += 1
        if (row.status === 'REJECTED') rejected += 1
        if (row.status !== 'WITHDRAWN' && row.annualCtcInr !== null && row.annualCtcInr !== undefined) {
            const amount = toDecimal(row.annualCtcInr)
            if (amount.isFinite() && amount.greaterThanOrEqualTo(0)) {
                ctcTotal = add(ctcTotal, amount)
                ctcCount += 1
            }
        }
    }
    const averageAnnualCtcInr = ctcCount > 0 ? serializeMoney(div(ctcTotal, new Prisma.Decimal(ctcCount))) : null
    const placementRatePercent = rows.length > 0
        ? Math.round((confirmedJoined / rows.length) * 10000) / 100
        : null
    return {
        totalReferrals: rows.length,
        confirmedJoined,
        activeReferrals,
        withdrawn,
        rejected,
        averageAnnualCtcInr,
        placementRatePercent,
    }
}
