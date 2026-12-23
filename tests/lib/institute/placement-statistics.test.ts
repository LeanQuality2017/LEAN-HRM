import { describe, expect, it } from 'vitest'
import { Prisma } from '@prisma/client'
import { computePlacementStats, type PlacementStatRow } from '@/lib/institute/placement-statistics'

const asOf = new Date('2026-04-01T00:00:00Z')

function row(overrides: Partial<PlacementStatRow>): PlacementStatRow {
    return {
        status: 'OFFER_RECEIVED',
        annualCtcInr: null,
        actualJoiningDate: null,
        confirmedBy: null,
        ...overrides,
    }
}

describe('placement statistics', () => {
    it('counts only confirmed actual joinings as placed', () => {
        const stats = computePlacementStats([
            row({ status: 'JOINED', actualJoiningDate: new Date('2026-03-01T00:00:00Z'), confirmedBy: 'staff-1' }),
            row({ status: 'JOINED', actualJoiningDate: new Date('2026-04-02T00:00:00Z'), confirmedBy: 'staff-1' }),
            row({ status: 'JOINED', actualJoiningDate: new Date('2026-03-01T00:00:00Z'), confirmedBy: ' ' }),
            row({ status: 'PLACED' }),
            row({ status: 'OFFER_ACCEPTED' }),
            row({ status: 'WITHDRAWN' }),
            row({ status: 'REJECTED' }),
        ], asOf)
        expect(stats.totalReferrals).toBe(7)
        expect(stats.confirmedJoined).toBe(1)
        expect(stats.activeReferrals).toBe(1)
        expect(stats.withdrawn).toBe(1)
        expect(stats.rejected).toBe(1)
        expect(stats.placementRatePercent).toBe(14.29)
    })
    it('averages annual CTC with Decimal precision and excludes withdrawn or missing values', () => {
        const stats = computePlacementStats([
            row({ status: 'OFFER_ACCEPTED', annualCtcInr: new Prisma.Decimal('300000.00') }),
            row({ status: 'JOINED', annualCtcInr: '400000.50', actualJoiningDate: new Date('2026-02-01T00:00:00Z'), confirmedBy: 'staff-1' }),
            row({ status: 'WITHDRAWN', annualCtcInr: new Prisma.Decimal('999999.99') }),
            row({ status: 'OFFER_RECEIVED', annualCtcInr: null }),
            row({ status: 'OFFER_RECEIVED', annualCtcInr: '0.00' }),
        ], asOf)
        expect(stats.averageAnnualCtcInr).toBe('233333.50')
        expect(typeof stats.averageAnnualCtcInr).toBe('string')
    })
    it('returns nulls for empty rows and rejects invalid dates', () => {
        expect(computePlacementStats([], asOf)).toEqual({
            totalReferrals: 0,
            confirmedJoined: 0,
            activeReferrals: 0,
            withdrawn: 0,
            rejected: 0,
            averageAnnualCtcInr: null,
            placementRatePercent: null,
        })
        expect(() => computePlacementStats([], new Date('invalid'))).toThrow('Invalid statistics date')
    })
})
