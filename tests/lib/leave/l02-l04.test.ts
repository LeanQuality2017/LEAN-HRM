import { describe, expect, it } from 'vitest'
import { Prisma } from '@prisma/client'
import { classifyDay, computeMonthlyLateMarkSummary } from '@/lib/attendance'
import {
  applyCarryForwardAllocation,
  computeAvailableBalance,
  computeEligibleUnusedForCarryForward,
  computeMonthlyCarryForward,
} from '@/lib/leave'
import { summarizeAttendance } from '@/lib/payroll/inputs'

describe('L02 + L04 Pure Calculations', () => {
  it('L02: 3 eligible late marks trigger 0.50 LOP; half-days, holidays, weekoffs, leaves and duplicates are excluded', () => {
    const summary = computeMonthlyLateMarkSummary(
      [
        { date: '2027-04-01', status: 'LATE', lateMinutes: 20 },
        { date: '2027-04-01', status: 'LATE', lateMinutes: 20 }, // duplicate date
        { date: '2027-04-02', status: 'LATE', lateMinutes: 10 },
        { date: '2027-04-03', status: 'HOLIDAY', lateMinutes: 0 },
        { date: '2027-04-04', status: 'WEEK_OFF', lateMinutes: 0 },
        { date: '2027-04-05', status: 'HALF_DAY', lateMinutes: 30, isLop: true },
        { date: '2027-04-06', status: 'LEAVE', lateMinutes: 0 },
        { date: '2027-04-07', status: 'ABSENT', lateMinutes: 0, isLop: true },
        { date: '2027-04-08', status: 'LATE', lateMinutes: 15 },
      ],
      'Asia/Kolkata'
    )

    expect(summary.eligibleLateCount).toBe(3)
    expect(summary.halfDayDeductionsCount).toBe(1)
    expect(summary.lateMarkLopDays.toFixed(2)).toBe('0.50')
    expect(summary.remainingToNextDeduction).toBe(3)
    expect(summary.eligibleDates).toEqual(['2027-04-01', '2027-04-02', '2027-04-08'])
  })

  it('L02: classifyDay applies 4-hour (240 min) half-day threshold on a 9-hour shift', () => {
    const shift = {
      startTime: '09:30',
      endTime: '18:30',
      breakMinutes: 60,
      graceMinutes: 15,
    }

    // Worked 3h59m (09:30 -> 13:29 IST = 04:00 -> 07:59 UTC) -> HALF_DAY
    const under4h = classifyDay({
      dateKey: '2027-04-05',
      isHoliday: false,
      isWeekoff: false,
      punches: {
        checkInUtc: '2027-04-05T04:00:00.000Z',
        checkOutUtc: '2027-04-05T07:59:00.000Z',
        source: 'WEB',
      },
      shift,
      timeZone: 'Asia/Kolkata',
    })
    expect(under4h.status).toBe('HALF_DAY')
    expect(under4h.isLop).toBe(true)

    // Worked 4h00m (09:30 -> 13:30 IST = 04:00 -> 08:00 UTC) -> PRESENT (not HALF_DAY)
    const exact4h = classifyDay({
      dateKey: '2027-04-05',
      isHoliday: false,
      isWeekoff: false,
      punches: {
        checkInUtc: '2027-04-05T04:00:00.000Z',
        checkOutUtc: '2027-04-05T08:00:00.000Z',
        source: 'WEB',
      },
      shift,
      timeZone: 'Asia/Kolkata',
    })
    expect(exact4h.status).toBe('PRESENT')
    expect(exact4h.isLop).toBe(false)
  })

  it('L02: summarizeAttendance with applyLateMarkDeduction adds 0.50 LOP per 3 late marks without double-counting HALF_DAY', () => {
    const res = summarizeAttendance(
      [
        { date: new Date('2027-04-01T00:00:00Z'), status: 'LATE', isLop: false, checkIn: null, checkOut: null },
        { date: new Date('2027-04-02T00:00:00Z'), status: 'LATE', isLop: false, checkIn: null, checkOut: null },
        { date: new Date('2027-04-05T00:00:00Z'), status: 'LATE', isLop: false, checkIn: null, checkOut: null },
        { date: new Date('2027-04-06T00:00:00Z'), status: 'HALF_DAY', isLop: true, checkIn: null, checkOut: null },
      ],
      [],
      { applyLateMarkDeduction: true, timeZone: 'Asia/Kolkata' }
    )

    expect(res.lateMarkCount).toBe(3)
    expect(res.lateMarkLopDays?.toFixed(2)).toBe('0.50')
    // 0.50 (HALF_DAY) + 0.50 (3 late marks) = 1.00 LOP
    expect(res.lopDays.toFixed(2)).toBe('1.00')
  })

  it('L04: computeMonthlyCarryForward enforces max 1 day/month and max 6 days/year', () => {
    const m1 = computeMonthlyCarryForward({ eligibleUnused: '4.00', alreadyCarriedForwardThisYear: '0.00' })
    expect(m1.credit.toFixed(2)).toBe('1.00')
    expect(m1.remainingYearlyCapAfter.toFixed(2)).toBe('5.00')

    const partial = computeMonthlyCarryForward({ eligibleUnused: '0.50', alreadyCarriedForwardThisYear: '2.00' })
    expect(partial.credit.toFixed(2)).toBe('0.50')

    const capEdge = computeMonthlyCarryForward({ eligibleUnused: '3.00', alreadyCarriedForwardThisYear: '5.50' })
    expect(capEdge.credit.toFixed(2)).toBe('0.50')
    expect(capEdge.remainingYearlyCapAfter.toFixed(2)).toBe('0.00')

    const atCap = computeMonthlyCarryForward({ eligibleUnused: '3.00', alreadyCarriedForwardThisYear: '6.00' })
    expect(atCap.credit.toFixed(2)).toBe('0.00')
  })

  it('L04: computeAvailableBalance deducts encashed and lapsed days', () => {
    const avail = computeAvailableBalance({
      credited: new Prisma.Decimal('10.00'),
      carriedForward: new Prisma.Decimal('2.00'),
      used: new Prisma.Decimal('3.00'),
      encashed: new Prisma.Decimal('2.00'),
      lapsed: new Prisma.Decimal('1.00'),
      pending: new Prisma.Decimal('1.00'),
    })
    expect(avail.available.toFixed(2)).toBe('5.00')
  })

  it('L02: verifies 2, 3, 5, 6 and 9 eligible late marks produce exact 0.00, 0.50, 0.50, 1.00 and 1.50 LOP', () => {
    const cases: Array<[number, string]> = [
      [2, '0.00'],
      [3, '0.50'],
      [5, '0.50'],
      [6, '1.00'],
      [9, '1.50'],
    ]
    for (const [count, expectedLop] of cases) {
      const records = Array.from({ length: count }, (_, idx) => ({
        date: `2027-05-${String(idx + 1).padStart(2, '0')}`,
        status: 'LATE',
      }))
      const summary = computeMonthlyLateMarkSummary(records, 'Asia/Kolkata')
      expect(summary.eligibleLateCount).toBe(count)
      expect(summary.lateMarkLopDays.toFixed(2)).toBe(expectedLop)
    }
  })

  it('L02: verifies 239, 240 and 241 worked minutes around 4-hour half-day threshold', () => {
    const shift = { startTime: '09:30', endTime: '18:30', breakMinutes: 60, graceMinutes: 15 }
    const m239 = classifyDay({
      dateKey: '2027-05-10',
      isHoliday: false,
      isWeekoff: false,
      punches: { checkInUtc: '2027-05-10T04:00:00.000Z', checkOutUtc: '2027-05-10T07:59:00.000Z', source: 'WEB' },
      shift,
      timeZone: 'Asia/Kolkata',
    })
    const m240 = classifyDay({
      dateKey: '2027-05-10',
      isHoliday: false,
      isWeekoff: false,
      punches: { checkInUtc: '2027-05-10T04:00:00.000Z', checkOutUtc: '2027-05-10T08:00:00.000Z', source: 'WEB' },
      shift,
      timeZone: 'Asia/Kolkata',
    })
    const m241 = classifyDay({
      dateKey: '2027-05-10',
      isHoliday: false,
      isWeekoff: false,
      punches: { checkInUtc: '2027-05-10T04:00:00.000Z', checkOutUtc: '2027-05-10T08:01:00.000Z', source: 'WEB' },
      shift,
      timeZone: 'Asia/Kolkata',
    })
    expect(m239.status).toBe('HALF_DAY')
    expect(m239.isLop).toBe(true)
    expect(m240.status).toBe('PRESENT')
    expect(m240.isLop).toBe(false)
    expect(m241.status).toBe('PRESENT')
    expect(m241.isLop).toBe(false)
  })

  it('L04: carry-forward reclassification conserves earned entitlement and preserves opening carriedForward', () => {
    const oneEarned = applyCarryForwardAllocation({
      credited: '1.00',
      carriedForward: '0.00',
      credit: '1.00',
    })
    expect(oneEarned.credited.toFixed(2)).toBe('0.00')
    expect(oneEarned.carriedForward.toFixed(2)).toBe('1.00')
    expect(oneEarned.applied.toFixed(2)).toBe('1.00')
    // 1 earned day carried forward stays 1 spendable day, not 2
    expect(
      computeAvailableBalance({
        credited: oneEarned.credited,
        carriedForward: oneEarned.carriedForward,
      }).available.toFixed(2)
    ).toBe('1.00')

    // 6 earned unused days carried across six months stay 6 spendable days, not 12
    let credited = new Prisma.Decimal('6.00')
    let carriedForward = new Prisma.Decimal('0.00')
    for (let m = 0; m < 6; m++) {
      const step = applyCarryForwardAllocation({ credited, carriedForward, credit: '1.00' })
      credited = step.credited
      carriedForward = step.carriedForward
    }
    expect(credited.toFixed(2)).toBe('0.00')
    expect(carriedForward.toFixed(2)).toBe('6.00')
    expect(
      computeAvailableBalance({ credited, carriedForward }).available.toFixed(2)
    ).toBe('6.00')

    // Legitimate prior-year opening carriedForward is preserved, and total stays conserved
    const withOpening = applyCarryForwardAllocation({
      credited: '3.00',
      carriedForward: '2.00',
      credit: '1.00',
    })
    expect(withOpening.credited.toFixed(2)).toBe('2.00')
    expect(withOpening.carriedForward.toFixed(2)).toBe('3.00')
    expect(
      computeAvailableBalance({
        credited: withOpening.credited,
        carriedForward: withOpening.carriedForward,
      }).available.toFixed(2)
    ).toBe('5.00')

    // Cannot reclassify more than credited (no negative credited / new entitlement)
    const capped = applyCarryForwardAllocation({
      credited: '0.50',
      carriedForward: '2.00',
      credit: '1.00',
    })
    expect(capped.applied.toFixed(2)).toBe('0.50')
    expect(capped.credited.toFixed(2)).toBe('0.00')
    expect(capped.carriedForward.toFixed(2)).toBe('2.50')
  })

  it('L04: 1 earned unused day across multiple months never manufactures extra carry-forward entitlement', () => {
    // Month 1: 1.00 credited, 0 used, 0 carried -> eligible = 1.00 -> credit = 1.00
    const eligM1 = computeEligibleUnusedForCarryForward({
      credited: '1.00',
      used: '0.00',
      alreadyCarriedForwardThisYear: '0.00',
    })
    const cfM1 = computeMonthlyCarryForward({ eligibleUnused: eligM1, alreadyCarriedForwardThisYear: '0.00' })
    expect(cfM1.credit.toFixed(2)).toBe('1.00')

    // Month 2: still 1.00 credited, 1.00 already carried -> eligible = 0.00 -> credit = 0.00
    const eligM2 = computeEligibleUnusedForCarryForward({
      credited: '1.00',
      used: '0.00',
      alreadyCarriedForwardThisYear: '1.00',
    })
    const cfM2 = computeMonthlyCarryForward({ eligibleUnused: eligM2, alreadyCarriedForwardThisYear: '1.00' })
    expect(eligM2.toFixed(2)).toBe('0.00')
    expect(cfM2.credit.toFixed(2)).toBe('0.00')

    // Excludes used, encashed, lapsed, and pending reservations
    const eligAfterDebits = computeEligibleUnusedForCarryForward({
      credited: '5.00',
      used: '2.00',
      encashed: '1.00',
      lapsed: '0.50',
      pending: '1.00',
      alreadyCarriedForwardThisYear: '0.00',
    })
    expect(eligAfterDebits.toFixed(2)).toBe('0.50')
  })
})
