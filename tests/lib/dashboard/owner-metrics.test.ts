import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import {
  buildMonthlyAttendanceSeries,
  buildMonthlyPayrollSeries,
  computeAttendancePercent,
  computeInstituteFeeTotals,
  countDistinctIds,
  formatInrDecimal,
  getMonthDateBoundsUtc,
  getTrailingMonthBuckets,
  sanitizeActivityMeta,
  sumDecimalAmounts,
} from '@/lib/dashboard/owner-metrics'

describe('SA-04 owner-metrics (pure)', () => {
  it('generates trailing month buckets in chronological order respecting timezone', () => {
    // 2026-12-31T20:00:00Z is 2027-01-01T01:30:00 IST
    const instant = new Date('2026-12-31T20:00:00.000Z')
    const buckets = getTrailingMonthBuckets(instant, 'Asia/Kolkata', 6)
    expect(buckets).toHaveLength(6)
    expect(buckets.map((b) => b.key)).toEqual([
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
    ])
    expect(buckets[5].label).toBe('Jan 27')
  })

  it('computes exact UTC month bounds', () => {
    const { start, end } = getMonthDateBoundsUtc(2026, 12)
    expect(start.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    expect(end.toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })

  it('sums monetary values strictly with Prisma.Decimal (no float drift)', () => {
    const total = sumDecimalAmounts([
      '0.10',
      new Prisma.Decimal('0.20'),
      '125000.55',
      null,
      undefined,
    ])
    expect(total.toFixed(2)).toBe('125000.85')
  })

  it('formats INR Decimal strings using Indian grouping', () => {
    expect(formatInrDecimal('0.00')).toBe('₹0.00')
    expect(formatInrDecimal('999.5')).toBe('₹999.50')
    expect(formatInrDecimal('125000.25')).toBe('₹1,25,000.25')
    expect(formatInrDecimal('12345678.90')).toBe('₹1,23,45,678.90')
    expect(formatInrDecimal('-5000.10')).toBe('-₹5,000.10')
  })

  it('deduplicates employee IDs and computes attendance percentage safely', () => {
    expect(countDistinctIds(['e1', 'e2', 'e1', 'e3', ''])).toBe(3)
    expect(computeAttendancePercent(0, 0)).toBeNull()
    expect(computeAttendancePercent(3, 4)).toBe(75)
    expect(computeAttendancePercent(5, 4)).toBe(100)
  })

  it('builds 6-month attendance trend accurately across statuses', () => {
    const buckets = getTrailingMonthBuckets(new Date('2026-12-15T00:00:00.000Z'), 'Asia/Kolkata', 3)
    const series = buildMonthlyAttendanceSeries(buckets, [
      { date: new Date('2026-11-05T00:00:00.000Z'), status: 'PRESENT', checkIn: new Date() },
      { date: new Date('2026-11-06T00:00:00.000Z'), status: 'LATE', checkIn: new Date() },
      { date: new Date('2026-11-07T00:00:00.000Z'), status: 'LEAVE', checkIn: null },
      { date: new Date('2026-11-08T00:00:00.000Z'), status: 'ABSENT', checkIn: null },
      { date: new Date('2026-12-01T00:00:00.000Z'), status: 'WFH', checkIn: null },
    ])
    expect(series[0]).toMatchObject({ key: '2026-10', present: 0, onLeave: 0, absent: 0, total: 0 })
    expect(series[1]).toMatchObject({ key: '2026-11', present: 2, onLeave: 1, absent: 1, total: 4 })
    expect(series[2]).toMatchObject({ key: '2026-12', present: 1, onLeave: 0, absent: 0, total: 1 })
  })

  it('builds monthly payroll trend strictly with Decimal arithmetic', () => {
    const buckets = getTrailingMonthBuckets(new Date('2026-12-15T00:00:00.000Z'), 'Asia/Kolkata', 2)
    const series = buildMonthlyPayrollSeries(buckets, [
      { year: 2026, month: 12, totalGross: '100000.10', totalNet: '85000.05' },
      { year: 2026, month: 12, totalGross: '50000.20', totalNet: '42000.15' },
    ])
    expect(series[0]).toMatchObject({ key: '2026-11', totalGross: '0.00', totalNet: '0.00', runCount: 0 })
    expect(series[1]).toMatchObject({ key: '2026-12', totalGross: '150000.30', totalNet: '127000.20', runCount: 2 })
  })

  it('computes institute fee collections and outstanding dues excluding voided charges and refunds', () => {
    const totals = computeInstituteFeeTotals({
      periodPayments: [
        { kind: 'PAYMENT', status: 'CONFIRMED', amount: '15000.00' },
        { kind: 'PAYMENT', status: 'PENDING', amount: '5000.00' },
        { kind: 'REFUND', status: 'CONFIRMED', amount: '2000.00' },
      ],
      accounts: [
        {
          id: 'a1',
          status: 'ACTIVE',
          netAgreedFee: '30000.00',
          charges: [
            { isVoided: false, totalAmount: '2500.00' },
            { isVoided: true, totalAmount: '9999.00' },
          ],
          payments: [
            { kind: 'PAYMENT', status: 'CONFIRMED', amount: '15000.00' },
            { kind: 'REFUND', status: 'CONFIRMED', amount: '2000.00' },
          ],
        },
        {
          id: 'a2',
          status: 'ACTIVE',
          netAgreedFee: '10000.00',
          charges: [],
          payments: [{ kind: 'PAYMENT', status: 'CONFIRMED', amount: '12000.00' }], // overpaid floored at 0
        },
        {
          id: 'a3',
          status: 'SETTLED',
          netAgreedFee: '20000.00',
          charges: [],
          payments: [],
        },
      ],
    })
    expect(totals.periodCollected).toBe('13000.00')
    expect(totals.totalOutstanding).toBe('19500.00')
  })

  it('sanitizes audit activity descriptions cleanly', () => {
    expect(sanitizeActivityMeta('USER_CREATE', 'User')).toBe('User create · User')
    expect(sanitizeActivityMeta('PAYROLL_POLICY_SCHEDULE', 'CompanyPayRule')).toBe(
      'Payroll policy schedule · CompanyPayRule'
    )
  })
})
