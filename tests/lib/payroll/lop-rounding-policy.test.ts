import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import { computeLop } from '@/lib/payroll/attendance'
import { add, min, round, serializeMoney, toDecimal, ZERO } from '@/lib/payroll/money'

function assertComponentsSumToTotal(components: string[], total: string) {
  const sum = components.reduce((acc, c) => add(acc, toDecimal(c)), ZERO)
  expect(serializeMoney(sum)).toBe(serializeMoney(total))
  expect(sum.equals(toDecimal(total))).toBe(true)
}

describe('LOP rounding policy: per-component round, then sum', () => {
  it('a) rounds 0.004 attendanceLop to 0.00 so components 0.00 + 0.00 equal total 0.00', () => {
    const result = computeLop(
      { lopDays: '0.004' },
      { workingDaysBasis: 'CALENDAR' },
      { month: 4, year: 2026 }
    )

    const unworkedComp = '0.00'
    const attendanceComp = serializeMoney(round(toDecimal('0.004'), 2))
    const total = serializeMoney(result.lopDays)

    expect(unworkedComp).toBe('0.00')
    expect(attendanceComp).toBe('0.00')
    expect(total).toBe('0.00')
    assertComponentsSumToTotal([unworkedComp, attendanceComp], total)
  })

  it('b) rounds each component before summing (26/31 -> 0.84 and 0.005 -> 0.01 => 0.85, whereas exact-sum-then-round would give 0.84)', () => {
    // computeLop derives unworkedCalendarDays as an integer from joinedAt/exitDate.
    // Joining on day 2 of a 31-day month under FIXED_26 gives unworked = 1 * 26 / 31 = 0.8387... -> 0.84.
    // With attendanceLop = 0.005 -> 0.01:
    //   per-component round then sum: 0.84 + 0.01 = 0.85
    //   exact-sum-then-round: round(0.838709... + 0.005, 2) = round(0.843709..., 2) = 0.84
    const result = computeLop(
      { lopDays: '0.005' },
      { workingDaysBasis: 'FIXED_26' },
      {
        month: 10,
        year: 2026,
        employee: { joinedAt: new Date('2026-10-02T00:00:00.000Z') },
      }
    )

    const unworkedComp = '0.84'
    const attendanceComp = '0.01'
    const total = serializeMoney(result.lopDays)

    expect(total).toBe('0.85')
    assertComponentsSumToTotal([unworkedComp, attendanceComp], total)
  })

  it('b2) full-month attendanceLop 0.005 rounds to 0.01 and sums with 0.00 to 0.01', () => {
    const result = computeLop(
      { lopDays: '0.005' },
      { workingDaysBasis: 'CALENDAR' },
      { month: 4, year: 2026 }
    )

    const total = serializeMoney(result.lopDays)
    expect(total).toBe('0.01')
    assertComponentsSumToTotal(['0.00', '0.01'], total)
  })

  it('c) unworked .3333... resolved to 2dp basis (5*26/30 = 4.3333 -> 4.33) + attendanceLop 7.7733 -> 7.77 = 12.10', () => {
    // Joining on April 6 (30-day month) under FIXED_26 gives 5 unworked calendar days:
    // 5 * 26 / 30 = 4.3333... -> rounded to 4.33.
    const result = computeLop(
      { lopDays: '7.7733' },
      { workingDaysBasis: 'FIXED_26' },
      {
        month: 4,
        year: 2026,
        employee: { joinedAt: new Date('2026-04-06T00:00:00.000Z') },
      }
    )

    const unworkedComp = '4.33'
    const attendanceComp = '7.77'
    const total = serializeMoney(result.lopDays)

    expect(total).toBe('12.10')
    assertComponentsSumToTotal([unworkedComp, attendanceComp], total)
  })

  it('d) half-day attendanceLop of 0.5 stays numerically equal to 0.5 and serializes as "0.50"', () => {
    const result = computeLop(
      { lopDays: 0.5 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 4, year: 2026 }
    )

    expect(result.lopDays.equals(new Prisma.Decimal('0.5'))).toBe(true)
    const total = serializeMoney(result.lopDays)
    expect(total).toBe('0.50')
    assertComponentsSumToTotal(['0.00', '0.50'], total)
  })

  it('e) cap still wins: unworked + attendanceLop exceeding totalMonthDays clamps to exact totalMonthDays without re-rounding', () => {
    const result = computeLop(
      { lopDays: '28.005' },
      { workingDaysBasis: 'FIXED_26' },
      {
        month: 4,
        year: 2026,
        employee: { joinedAt: new Date('2026-04-06T00:00:00.000Z') },
      }
    )

    const unworkedComp = '4.33'
    const attendanceComp = '28.01'
    const uncappedSum = add(toDecimal(unworkedComp), toDecimal(attendanceComp))
    const cappedTotal = min(result.totalMonthDays, uncappedSum)

    expect(uncappedSum.toFixed(2)).toBe('32.34')
    expect(result.lopDays.equals(result.totalMonthDays)).toBe(true)
    expect(serializeMoney(result.lopDays)).toBe('26.00')
    expect(result.paidDays.isZero()).toBe(true)
    assertComponentsSumToTotal([unworkedComp, attendanceComp], uncappedSum.toFixed(2))
    expect(serializeMoney(cappedTotal)).toBe(serializeMoney(result.lopDays))
  })

  it('f) integer-month happy path is unchanged: lopDays 0 -> paidDays === totalMonthDays', () => {
    const result = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 4, year: 2026 }
    )

    expect(result.lopDays.isZero()).toBe(true)
    expect(result.paidDays.equals(result.totalMonthDays)).toBe(true)
    expect(serializeMoney(result.lopDays)).toBe('0.00')
    expect(serializeMoney(result.paidDays)).toBe('30.00')
    assertComponentsSumToTotal(['0.00', '0.00'], serializeMoney(result.lopDays))
  })
})
