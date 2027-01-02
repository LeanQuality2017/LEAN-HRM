import { describe, it, expect, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { loadAttendanceSummary, summarizeAttendance } from '@/lib/payroll/inputs'
import { computeLop } from '@/lib/payroll/attendance'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { PayrollCalculationError } from '@/lib/payroll/errors'
import { computeFinalPeriodSalary } from '@/lib/settlement/final-salary'

const utc = (iso: string) => new Date(iso)
const monthBounds = (year: number, month: number) => ({
  periodStart: new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0)),
  periodEnd: new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)),
})

describe('Phase 08B.1 — Duplicate LOP reconciliation', () => {
  it('A: ABSENT + approved unpaid leave on the same date counts as 1 LOP day', () => {
    const res = summarizeAttendance(
      [{ date: utc('2026-01-10T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null }],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-10T00:00:00.000Z'),
          endDate: utc('2026-01-10T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.lopDays.toFixed(2)).toBe('1.00')
  })

  it('B: LOP attendance + approved unpaid leave on the same date counts as 1 LOP day', () => {
    const res = summarizeAttendance(
      [{ date: utc('2026-01-12T00:00:00.000Z'), status: 'LOP', isLop: true, checkIn: null, checkOut: null }],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-12T00:00:00.000Z'),
          endDate: utc('2026-01-12T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.lopDays.toFixed(2)).toBe('1.00')
  })

  it('C: two separate absent dates count as 2 LOP days', () => {
    const res = summarizeAttendance(
      [
        { date: utc('2026-01-05T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null },
        { date: utc('2026-01-08T00:00:00.000Z'), status: 'ABSENT', isLop: false, checkIn: null, checkOut: null },
      ],
      [],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.lopDays.toFixed(2)).toBe('2.00')
  })

  it('D: approved unpaid leave without attendance counts applicable days', () => {
    const res = summarizeAttendance(
      [],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-15T00:00:00.000Z'),
          endDate: utc('2026-01-17T00:00:00.000Z'),
          deductibleDays: 3,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.lopDays.toFixed(2)).toBe('3.00')
  })

  it('E: duplicate overlapping unpaid leave records do not double-deduct', () => {
    const res = summarizeAttendance(
      [],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-10T00:00:00.000Z'),
          endDate: utc('2026-01-12T00:00:00.000Z'),
          deductibleDays: 3,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
        {
          status: 'APPROVED',
          startDate: utc('2026-01-11T00:00:00.000Z'),
          endDate: utc('2026-01-13T00:00:00.000Z'),
          deductibleDays: 3,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.lopDays.toFixed(2)).toBe('4.00') // Jan 10, 11, 12, 13 (overlapping 11 & 12 counted once)
  })

  it('F: HALF_DAY attendance without overlapping leave preserves 0.5 present / 0.5 LOP', () => {
    const res = summarizeAttendance(
      [{ date: utc('2026-01-14T00:00:00.000Z'), status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null }],
      [],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.presentDays.toFixed(2)).toBe('0.50')
    expect(res.lopDays.toFixed(2)).toBe('0.50')
  })

  it('F2: HALF_DAY attendance overlapping full-day unpaid leave caps LOP at 1.00', () => {
    const res = summarizeAttendance(
      [{ date: utc('2026-01-14T00:00:00.000Z'), status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null }],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-14T00:00:00.000Z'),
          endDate: utc('2026-01-14T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.presentDays.toFixed(2)).toBe('0.50')
    expect(res.lopDays.toFixed(2)).toBe('1.00')
  })

  it('G: pending, rejected, and cancelled leaves add zero LOP', () => {
    const res = summarizeAttendance(
      [],
      [
        {
          status: 'PENDING',
          startDate: utc('2026-01-05T00:00:00.000Z'),
          endDate: utc('2026-01-05T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
        {
          status: 'REJECTED',
          startDate: utc('2026-01-06T00:00:00.000Z'),
          endDate: utc('2026-01-06T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
        {
          status: 'CANCELLED',
          startDate: utc('2026-01-07T00:00:00.000Z'),
          endDate: utc('2026-01-07T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.lopDays.toFixed(2)).toBe('0.00')
  })

  it('H: paid leave + conflicting ABSENT attendance preserves existing attendance LOP without inventing policy', () => {
    const res = summarizeAttendance(
      [{ date: utc('2026-01-19T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null }],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-19T00:00:00.000Z'),
          endDate: utc('2026-01-19T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: false, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.lopDays.toFixed(2)).toBe('1.00')
  })

  it('throws PayrollCalculationError for ambiguous cross-period fractional multi-day leave', () => {
    expect(() =>
      summarizeAttendance(
        [],
        [
          {
            status: 'APPROVED',
            startDate: utc('2026-01-30T00:00:00.000Z'),
            endDate: utc('2026-02-02T00:00:00.000Z'),
            deductibleDays: 2.5,
            leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
          },
        ],
        { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
      )
    ).toThrow(PayrollCalculationError)
  })
})

describe('Phase 08B.1 Final — Employment date boundaries (presentDays, LOP, OT)', () => {
  it('excludes attendance and OT strictly before mid-month join date', () => {
    const joinedAt = utc('2026-01-10T00:00:00.000Z')
    const attendances = [
      // Before join: must NOT contribute to presentDays, lopDays, or otHours
      {
        date: utc('2026-01-05T00:00:00.000Z'),
        status: 'PRESENT',
        isLop: false,
        checkIn: utc('2026-01-05T03:30:00.000Z'),
        checkOut: utc('2026-01-05T15:30:00.000Z'), // 12h (3h OT)
      },
      { date: utc('2026-01-06T00:00:00.000Z'), status: 'LATE', isLop: false, checkIn: null, checkOut: null },
      { date: utc('2026-01-07T00:00:00.000Z'), status: 'WFH', isLop: false, checkIn: null, checkOut: null },
      { date: utc('2026-01-08T00:00:00.000Z'), status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null },
      { date: utc('2026-01-09T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null },
      // On/after join: MUST contribute
      {
        date: utc('2026-01-10T00:00:00.000Z'),
        status: 'PRESENT',
        isLop: false,
        checkIn: utc('2026-01-10T03:30:00.000Z'),
        checkOut: utc('2026-01-10T14:30:00.000Z'), // 11h (2h OT)
      },
      { date: utc('2026-01-11T00:00:00.000Z'), status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null },
      { date: utc('2026-01-12T00:00:00.000Z'), status: 'LOP', isLop: true, checkIn: null, checkOut: null },
    ]
    const res = summarizeAttendance(attendances, [], {
      ...monthBounds(2026, 1),
      companyId: 'comp_lqs',
      timeZone: 'Asia/Kolkata',
      joinedAt,
    })
    expect(res.presentDays.toFixed(2)).toBe('1.50') // Jan 10 (1) + Jan 11 (0.5)
    expect(res.lopDays.toFixed(2)).toBe('1.50') // Jan 11 (0.5) + Jan 12 (1)
    expect(res.otHours.toFixed(2)).toBe('2.00') // Jan 10 only
  })

  it('excludes attendance and OT strictly after mid-month exit date (F&F cutoff)', () => {
    const exitDate = utc('2026-01-20T00:00:00.000Z')
    const attendances = [
      {
        date: utc('2026-01-20T00:00:00.000Z'),
        status: 'PRESENT',
        isLop: false,
        checkIn: utc('2026-01-20T03:30:00.000Z'),
        checkOut: utc('2026-01-20T13:30:00.000Z'), // 10h (1h OT)
      },
      // After exit: must NOT contribute
      {
        date: utc('2026-01-21T00:00:00.000Z'),
        status: 'PRESENT',
        isLop: false,
        checkIn: utc('2026-01-21T03:30:00.000Z'),
        checkOut: utc('2026-01-21T16:30:00.000Z'), // 13h (4h OT)
      },
      { date: utc('2026-01-22T00:00:00.000Z'), status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null },
      { date: utc('2026-01-23T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null },
    ]
    const res = summarizeAttendance(attendances, [], {
      ...monthBounds(2026, 1),
      companyId: 'comp_lqs',
      timeZone: 'Asia/Kolkata',
      exitDate,
    })
    expect(res.presentDays.toFixed(2)).toBe('1.00')
    expect(res.lopDays.toFixed(2)).toBe('0.00')
    expect(res.otHours.toFixed(2)).toBe('1.00')
  })

  it('returns zero for presentDays, lopDays, and otHours when effective employment window is empty', () => {
    const attendances = [
      {
        date: utc('2026-01-15T00:00:00.000Z'),
        status: 'PRESENT',
        isLop: false,
        checkIn: utc('2026-01-15T03:30:00.000Z'),
        checkOut: utc('2026-01-15T15:30:00.000Z'),
      },
      { date: utc('2026-01-16T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null },
    ]
    const res = summarizeAttendance(
      attendances,
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-16T00:00:00.000Z'),
          endDate: utc('2026-01-16T00:00:00.000Z'),
          deductibleDays: 1,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      {
        ...monthBounds(2026, 1),
        companyId: 'comp_lqs',
        timeZone: 'Asia/Kolkata',
        joinedAt: utc('2026-02-01T00:00:00.000Z'),
      }
    )
    expect(res.presentDays.toFixed(2)).toBe('0.00')
    expect(res.lopDays.toFixed(2)).toBe('0.00')
    expect(res.otHours.toFixed(2)).toBe('0.00')
  })
})

describe('Phase 08B.1 Final — Fractional unpaid leave reconciliation', () => {
  it('single half-day unpaid leave produces 0.50 LOP', () => {
    const res = summarizeAttendance(
      [],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-15T00:00:00.000Z'),
          endDate: utc('2026-01-15T00:00:00.000Z'),
          deductibleDays: 0.5,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(res.lopDays.toFixed(2)).toBe('0.50')
  })

  it('half-day attendance + overlapping half-day unpaid leave yields 0.50 LOP (order-independent)', () => {
    const att = [{ date: utc('2026-01-15T00:00:00.000Z'), status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null }]
    const leave = [
      {
        status: 'APPROVED',
        startDate: utc('2026-01-15T00:00:00.000Z'),
        endDate: utc('2026-01-15T00:00:00.000Z'),
        deductibleDays: 0.5,
        leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
      },
    ]
    const res = summarizeAttendance(att, leave, { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    expect(res.presentDays.toFixed(2)).toBe('0.50')
    expect(res.lopDays.toFixed(2)).toBe('0.50')
  })

  it('deduplicates exact duplicate fractional multi-day leave records', () => {
    const frac = {
      status: 'APPROVED',
      startDate: utc('2026-01-10T00:00:00.000Z'),
      endDate: utc('2026-01-12T00:00:00.000Z'),
      deductibleDays: 1.5,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const res = summarizeAttendance([], [frac, frac], {
      ...monthBounds(2026, 1),
      companyId: 'comp_lqs',
      timeZone: 'Asia/Kolkata',
    })
    expect(res.lopDays.toFixed(2)).toBe('1.50')
  })

  it('throws PayrollCalculationError for distinct overlapping fractional multi-day leaves regardless of order', () => {
    const a = {
      status: 'APPROVED',
      startDate: utc('2026-01-10T00:00:00.000Z'),
      endDate: utc('2026-01-12T00:00:00.000Z'),
      deductibleDays: 1.5,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const b = {
      status: 'APPROVED',
      startDate: utc('2026-01-11T00:00:00.000Z'),
      endDate: utc('2026-01-13T00:00:00.000Z'),
      deductibleDays: 1.5,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const opts = { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    expect(() => summarizeAttendance([], [a, b], opts)).toThrow(PayrollCalculationError)
    expect(() => summarizeAttendance([], [b, a], opts)).toThrow(PayrollCalculationError)
  })

  it('throws PayrollCalculationError when ambiguous fractional multi-day leave overlaps dated LOP regardless of order', () => {
    const frac = {
      status: 'APPROVED',
      startDate: utc('2026-01-10T00:00:00.000Z'),
      endDate: utc('2026-01-12T00:00:00.000Z'),
      deductibleDays: 1.5,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const full = {
      status: 'APPROVED',
      startDate: utc('2026-01-11T00:00:00.000Z'),
      endDate: utc('2026-01-11T00:00:00.000Z'),
      deductibleDays: 1,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const opts = { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    expect(() => summarizeAttendance([], [frac, full], opts)).toThrow(PayrollCalculationError)
    expect(() => summarizeAttendance([], [full, frac], opts)).toThrow(PayrollCalculationError)
  })

  it('produces identical results under reversed input ordering for mixed records', () => {
    const attendances = [
      { date: utc('2026-01-05T00:00:00.000Z'), status: 'PRESENT', isLop: false, checkIn: null, checkOut: null },
      { date: utc('2026-01-06T00:00:00.000Z'), status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null },
      { date: utc('2026-01-07T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null },
    ]
    const leaves = [
      {
        status: 'APPROVED',
        startDate: utc('2026-01-06T00:00:00.000Z'),
        endDate: utc('2026-01-06T00:00:00.000Z'),
        deductibleDays: 0.5,
        leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
      },
      {
        status: 'APPROVED',
        startDate: utc('2026-01-07T00:00:00.000Z'),
        endDate: utc('2026-01-08T00:00:00.000Z'),
        deductibleDays: 2,
        leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
      },
      {
        status: 'APPROVED',
        startDate: utc('2026-01-20T00:00:00.000Z'),
        endDate: utc('2026-01-22T00:00:00.000Z'),
        deductibleDays: 1.5,
        leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
      },
    ]
    const opts = { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    const forward = summarizeAttendance(attendances, leaves, opts)
    const reversed = summarizeAttendance([...attendances].reverse(), [...leaves].reverse(), opts)
    expect(forward.presentDays.toFixed(2)).toBe('1.50')
    expect(forward.lopDays.toFixed(2)).toBe('4.00') // 0.5 (Jan 6) + 1 (Jan 7) + 1 (Jan 8) + 1.5 (Jan 20-22)
    expect(reversed.presentDays.toFixed(2)).toBe(forward.presentDays.toFixed(2))
    expect(reversed.lopDays.toFixed(2)).toBe(forward.lopDays.toFixed(2))
    expect(reversed.otHours.toFixed(2)).toBe(forward.otHours.toFixed(2))
  })
})

describe('Phase 08B.1 — Cross-month unpaid leave calculation', () => {
  it('Jan 29 to Feb 2 (5 days) splits into Jan=3 and Feb=2 (total=5)', () => {
    const leave = {
      status: 'APPROVED',
      startDate: utc('2026-01-29T00:00:00.000Z'),
      endDate: utc('2026-02-02T00:00:00.000Z'),
      deductibleDays: 5,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const jan = summarizeAttendance([], [leave], { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    const feb = summarizeAttendance([], [leave], { ...monthBounds(2026, 2), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    expect(jan.lopDays.toFixed(2)).toBe('3.00')
    expect(feb.lopDays.toFixed(2)).toBe('2.00')
    expect(jan.lopDays.add(feb.lopDays).toFixed(2)).toBe('5.00')
  })

  it('single-day IST-shifted unpaid leave on Feb 1 does not leak into January', () => {
    // 2026-02-01 00:00:00 IST === 2026-01-31T18:30:00.000Z
    const leave = {
      status: 'APPROVED',
      startDate: utc('2026-01-31T18:30:00.000Z'),
      endDate: utc('2026-01-31T18:30:00.000Z'),
      deductibleDays: 1,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const jan = summarizeAttendance([], [leave], { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    const feb = summarizeAttendance([], [leave], { ...monthBounds(2026, 2), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    expect(jan.lopDays.toFixed(2)).toBe('0.00')
    expect(feb.lopDays.toFixed(2)).toBe('1.00')
  })

  it('leave spanning three months (Jan 30 to Mar 2, 2026 non-leap)', () => {
    const leave = {
      status: 'APPROVED',
      startDate: utc('2026-01-30T00:00:00.000Z'),
      endDate: utc('2026-03-02T00:00:00.000Z'),
      deductibleDays: 32,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const jan = summarizeAttendance([], [leave], { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    const feb = summarizeAttendance([], [leave], { ...monthBounds(2026, 2), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    const mar = summarizeAttendance([], [leave], { ...monthBounds(2026, 3), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    expect(jan.lopDays.toFixed(2)).toBe('2.00')
    expect(feb.lopDays.toFixed(2)).toBe('28.00')
    expect(mar.lopDays.toFixed(2)).toBe('2.00')
  })

  it('December to January cross-year leave (Dec 30, 2026 to Jan 2, 2027)', () => {
    const leave = {
      status: 'APPROVED',
      startDate: utc('2026-12-30T00:00:00.000Z'),
      endDate: utc('2027-01-02T00:00:00.000Z'),
      deductibleDays: 4,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const dec = summarizeAttendance([], [leave], { ...monthBounds(2026, 12), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    const jan = summarizeAttendance([], [leave], { ...monthBounds(2027, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    expect(dec.lopDays.toFixed(2)).toBe('2.00')
    expect(jan.lopDays.toFixed(2)).toBe('2.00')
  })

  it('leap-year February (Feb 27 to Mar 1, 2024)', () => {
    const leave = {
      status: 'APPROVED',
      startDate: utc('2024-02-27T00:00:00.000Z'),
      endDate: utc('2024-03-01T00:00:00.000Z'),
      deductibleDays: 4,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const feb = summarizeAttendance([], [leave], { ...monthBounds(2024, 2), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    const mar = summarizeAttendance([], [leave], { ...monthBounds(2024, 3), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    expect(feb.lopDays.toFixed(2)).toBe('3.00')
    expect(mar.lopDays.toFixed(2)).toBe('1.00')
  })

  it('clamps unpaid leave to mid-month join date and avoids double-counting with computeLop', () => {
    const joinedAt = utc('2026-01-10T00:00:00.000Z')
    const summary = summarizeAttendance(
      [],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-08T00:00:00.000Z'),
          endDate: utc('2026-01-12T00:00:00.000Z'),
          deductibleDays: 5,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata', joinedAt }
    )
    expect(summary.lopDays.toFixed(2)).toBe('3.00') // Jan 10, 11, 12 only
    const lop = computeLop(summary, { workingDaysBasis: 'CALENDAR' }, { month: 1, year: 2026, employee: { joinedAt } })
    expect(lop.lopDays.toFixed(2)).toBe('12.00') // 9 pre-join + 3 unpaid leave
    expect(lop.paidDays.toFixed(2)).toBe('19.00')
  })

  it('clamps unpaid leave to mid-month exit date (F&F cutoff) and avoids double-counting', () => {
    const exitDate = utc('2026-01-20T00:00:00.000Z')
    const summary = summarizeAttendance(
      [],
      [
        {
          status: 'APPROVED',
          startDate: utc('2026-01-18T00:00:00.000Z'),
          endDate: utc('2026-01-22T00:00:00.000Z'),
          deductibleDays: 5,
          leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
        },
      ],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata', exitDate }
    )
    expect(summary.lopDays.toFixed(2)).toBe('3.00') // Jan 18, 19, 20 only
    const lop = computeLop(summary, { workingDaysBasis: 'CALENDAR' }, { month: 1, year: 2026, employee: { exitDate } })
    expect(lop.lopDays.toFixed(2)).toBe('14.00') // 11 post-exit + 3 unpaid leave
    expect(lop.paidDays.toFixed(2)).toBe('17.00')
  })

  it('deduplicates overlapping attendance with cross-month leave', () => {
    const leave = {
      status: 'APPROVED',
      startDate: utc('2026-01-29T00:00:00.000Z'),
      endDate: utc('2026-02-02T00:00:00.000Z'),
      deductibleDays: 5,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const jan = summarizeAttendance(
      [{ date: utc('2026-01-30T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null }],
      [leave],
      { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    const feb = summarizeAttendance(
      [{ date: utc('2026-02-01T00:00:00.000Z'), status: 'LOP', isLop: true, checkIn: null, checkOut: null }],
      [leave],
      { ...monthBounds(2026, 2), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' }
    )
    expect(jan.lopDays.toFixed(2)).toBe('3.00')
    expect(feb.lopDays.toFixed(2)).toBe('2.00')
  })
})

describe('Phase 08B.1 — Cross-company leave isolation', () => {
  it('excludes LQS unpaid leave from LKE summary and includes it in LQS summary', () => {
    const lqsLeave = {
      status: 'APPROVED',
      startDate: utc('2026-01-15T00:00:00.000Z'),
      endDate: utc('2026-01-16T00:00:00.000Z'),
      deductibleDays: 2,
      leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
    }
    const lqs = summarizeAttendance([], [lqsLeave], { ...monthBounds(2026, 1), companyId: 'comp_lqs', timeZone: 'Asia/Kolkata' })
    const lke = summarizeAttendance([], [lqsLeave], { ...monthBounds(2026, 1), companyId: 'comp_lke', timeZone: 'Asia/Kolkata' })
    expect(lqs.lopDays.toFixed(2)).toBe('2.00')
    expect(lke.lopDays.toFixed(2)).toBe('0.00')
  })

  it('loadAttendanceSummary scopes leaveRequest query by leaveType.companyId and pads date edges', async () => {
    const mockTx = {
      attendance: { findMany: vi.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    }
    const { periodStart, periodEnd } = monthBounds(2026, 1)
    await loadAttendanceSummary(mockTx as never, {
      employeeId: 'emp_shared',
      companyId: 'comp_lke',
      monthStart: periodStart,
      monthEnd: periodEnd,
      timeZone: 'Asia/Kolkata',
    })
    expect(mockTx.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employeeId: 'emp_shared',
          status: 'APPROVED',
          leaveType: { companyId: 'comp_lke' },
        }),
      })
    )
    const callArg = mockTx.leaveRequest.findMany.mock.calls[0][0]
    expect(callArg.where.OR[0].startDate.lte.getTime()).toBeGreaterThan(periodEnd.getTime())
    expect(callArg.where.OR[0].endDate.gte.getTime()).toBeLessThan(periodStart.getTime())
    expect(callArg.where.OR[1].sandwichAttributedDates.hasSome).toEqual(
      expect.arrayContaining(['2026-01-01', '2026-01-31'])
    )
  })

  it('getUnresolvedAttendanceExceptions scopes approved leaves by leaveType.companyId', async () => {
    const mockClient = {
      companyPayRule: { findUnique: vi.fn().mockResolvedValue({ companyId: 'comp_lke', workingDaysBasis: 'CALENDAR', timezone: 'Asia/Kolkata' }) },
      company: { findUnique: vi.fn().mockResolvedValue({ weeklyOffDays: [0], timezone: 'Asia/Kolkata' }) },
      holiday: { findMany: vi.fn().mockResolvedValue([]) },
      calendarOverride: { findMany: vi.fn().mockResolvedValue([]) },
      attendance: { findMany: vi.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    }
    await getUnresolvedAttendanceExceptions(
      'comp_lke',
      1,
      2026,
      mockClient as never,
      [{ id: 'emp_shared', joinedAt: utc('2025-01-01T00:00:00.000Z'), status: 'ACTIVE' }]
    )
    expect(mockClient.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'APPROVED',
          leaveType: { companyId: 'comp_lke' },
        }),
      })
    )
  })

  it('computeFinalPeriodSalary scopes unpaid leave to company and exitDate cutoff', async () => {
    const exitDate = utc('2026-01-20T00:00:00.000Z')
    const mockTx = {
      companyPayRule: { findUnique: vi.fn().mockResolvedValue({ workingDaysBasis: 'CALENDAR', otMultiplier: new Prisma.Decimal('1.50') }) },
      company: { findUnique: vi.fn().mockResolvedValue({ weeklyOffDays: [0], timezone: 'Asia/Kolkata' }) },
      holiday: { findMany: vi.fn().mockResolvedValue([]) },
      calendarOverride: { findMany: vi.fn().mockResolvedValue([]) },
      attendance: {
        findMany: vi.fn().mockResolvedValue([
          { date: utc('2026-01-19T00:00:00.000Z'), status: 'ABSENT', isLop: true, checkIn: null, checkOut: null },
        ]),
      },
      leaveRequest: {
        findMany: vi.fn().mockResolvedValue([
          {
            status: 'APPROVED',
            startDate: utc('2026-01-19T00:00:00.000Z'),
            endDate: utc('2026-01-22T00:00:00.000Z'),
            deductibleDays: 4,
            leaveType: { isUnpaid: true, companyId: 'comp_lqs' },
          },
          {
            status: 'APPROVED',
            startDate: utc('2026-01-10T00:00:00.000Z'),
            endDate: utc('2026-01-11T00:00:00.000Z'),
            deductibleDays: 2,
            leaveType: { isUnpaid: true, companyId: 'comp_lke' },
          },
        ]),
      },
      payrollLine: { findMany: vi.fn().mockResolvedValue([]) },
    }
    const employee = {
      id: 'emp_shared',
      joinedAt: utc('2025-01-01T00:00:00.000Z'),
      exitDate,
      status: 'ACTIVE',
      assignments: [
        { companyId: 'comp_lqs', joinedAt: null, endedAt: exitDate, isActive: false },
        { companyId: 'comp_lke', joinedAt: null, endedAt: null, isActive: true },
      ],
      baseSalary: new Prisma.Decimal('31000.00'),
      salaryStructures: [],
      salaryRevisions: [],
      statutoryProfile: { pfApplicable: false, pfCeiling: false, esiApplicable: false, ptState: 'TN', tdsRegime: 'NEW', declarations: null },
    }
    const result = await computeFinalPeriodSalary(mockTx as never, {
      caseId: 'case_1',
      company: { id: 'comp_lqs', timezone: 'Asia/Kolkata' },
      employee: employee as never,
      exitDate,
    })
    // LQS leave Jan 19..22 clamped to exitDate Jan 20 -> Jan 19 & Jan 20 (2 days), deduplicated with ABSENT Jan 19 -> 2 days.
    // LKE leave Jan 10..11 ignored. Post-exit Jan 21..31 -> 11 days. Total LOP = 13.00, paidDays = 18.00.
    expect(result.draft.lopDays.toFixed(2)).toBe('13.00')
    expect(result.draft.daysPaid.toFixed(2)).toBe('18.00')
    expect(mockTx.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ leaveType: { companyId: 'comp_lqs' } }),
      })
    )
  })
})
