import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  buildConfirmedFeeAggregateWhere,
  computeAverageFromSumCount,
  computeNetFromKindSums,
  formatShownOfTotal,
  getZonedMonthBounds,
} from '@/lib/institute/summary'

describe('institute summary aggregates', () => {
  it('computes net confirmed totals subtracting historical refunds and preserving decimal precision', () => {
    expect(computeNetFromKindSums([])).toEqual(new Prisma.Decimal('0.00'))

    const net = computeNetFromKindSums([
      { kind: 'PAYMENT', _sum: { amount: new Prisma.Decimal('450000.50') } },
      { kind: 'REFUND', _sum: { amount: new Prisma.Decimal('12500.25') } },
    ])
    expect(net.toFixed(2)).toBe('437500.25')

    const nullSafe = computeNetFromKindSums([
      { kind: 'PAYMENT', _sum: { amount: null } },
      { kind: 'REFUND', _sum: { amount: null } },
    ])
    expect(nullSafe.toFixed(2)).toBe('0.00')
  })

  it('builds confirmed-only where filters with optional zoned month bounds', () => {
    const scopeFilter = { companyId: { in: ['comp_ybw'] } }
    expect(buildConfirmedFeeAggregateWhere(scopeFilter)).toEqual({
      companyId: { in: ['comp_ybw'] },
      status: 'CONFIRMED',
    })

    const bounds = getZonedMonthBounds(new Date('2026-04-30T18:30:00.000Z'), 'Asia/Kolkata')
    // 2026-04-30T18:30:00Z is 2026-05-01 00:00 IST
    expect(bounds.year).toBe(2026)
    expect(bounds.month).toBe(5)
    expect(bounds.start.toISOString()).toBe('2026-04-30T18:30:00.000Z')
    expect(bounds.endExclusive.toISOString()).toBe('2026-05-31T18:30:00.000Z')

    const scopedMonth = buildConfirmedFeeAggregateWhere(scopeFilter, bounds)
    expect(scopedMonth).toEqual({
      companyId: { in: ['comp_ybw'] },
      status: 'CONFIRMED',
      paidAt: {
        gte: bounds.start,
        lt: bounds.endExclusive,
      },
    })
  })

  it('rolls December month bounds into January of the following year in Asia/Kolkata', () => {
    const bounds = getZonedMonthBounds(new Date('2026-12-20T12:00:00.000Z'), 'Asia/Kolkata')
    expect(bounds.year).toBe(2026)
    expect(bounds.month).toBe(12)
    expect(bounds.start.toISOString()).toBe('2026-11-30T18:30:00.000Z')
    expect(bounds.endExclusive.toISOString()).toBe('2026-12-31T18:30:00.000Z')
  })

  it('computes exact Decimal average placement salary from full DB sum and count', () => {
    expect(computeAverageFromSumCount(null, 0)).toBeNull()
    expect(computeAverageFromSumCount(new Prisma.Decimal('0.00'), 0)).toBeNull()
    expect(computeAverageFromSumCount(new Prisma.Decimal('100000.00'), 3)).toBe('33333.33')
    // Simulates 201 placements averaging 420000.00
    expect(computeAverageFromSumCount(new Prisma.Decimal('84420000.00'), 201)).toBe('420000.00')
  })

  it('formats truthful shown vs total labels beyond display caps', () => {
    expect(formatShownOfTotal(0, 0, 'records')).toBe('Showing 0 of 0 records')
    expect(formatShownOfTotal(25, 25, 'records')).toBe('Showing 1 to 25 of 25 records')
    expect(formatShownOfTotal(300, 305, 'records')).toBe('Showing latest 300 of 305 records')
    expect(formatShownOfTotal(200, 201, 'records')).toBe('Showing latest 200 of 201 records')
    expect(formatShownOfTotal(100, 101, 'assessments')).toBe('Showing latest 100 of 101 assessments')
  })
})
