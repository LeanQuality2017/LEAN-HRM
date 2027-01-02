import { describe, it, expect, vi, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { computeLop } from '@/lib/payroll/attendance'
import { computePayslip } from '@/lib/payroll/engine'
import { summarizeAttendance } from '@/lib/payroll/inputs'

describe('OPT-04M M1 (FIN-31): company-timezone-aware computeLop', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('uses company timezone (Asia/Kolkata) for genuine UTC timestamp crossing month-end', () => {
    // 2026-10-31T19:00:00.000Z is 2026-11-01 00:30 IST in Asia/Kolkata,
    // but 2026-10-31 19:00 UTC in UTC.
    const joinedInstant = new Date('2026-10-31T19:00:00.000Z')
    const istOct = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, timeZone: 'Asia/Kolkata', employee: { joinedAt: joinedInstant } }
    )
    expect(istOct.unworkedCalendarDays.toString()).toBe('31')
    expect(istOct.paidDays.toString()).toBe('0')

    const istNov = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 11, year: 2026, timeZone: 'Asia/Kolkata', employee: { joinedAt: joinedInstant } }
    )
    expect(istNov.unworkedCalendarDays.toString()).toBe('0')
    expect(istNov.paidDays.toString()).toBe('30')

    // In UTC, the same instant is 2026-10-31 -> 1 paid day in Oct, 30 days in Nov
    const utcOct = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, timeZone: 'UTC', employee: { joinedAt: joinedInstant } }
    )
    expect(utcOct.unworkedCalendarDays.toString()).toBe('30')
    expect(utcOct.paidDays.toString()).toBe('1')
  })

  it('uses negative-offset DST timezone (America/New_York) for genuine cross-midnight timestamps', () => {
    // 2026-11-01T02:00:00.000Z is 2026-10-31 22:00 EDT (UTC-4) -> preceding local date 2026-10-31
    // (DST fall-back happens on 2026-11-01 at 02:00 EDT / 06:00 UTC)
    const exitInstant = new Date('2026-11-01T02:00:00.000Z')
    const nyOct = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, timeZone: 'America/New_York', employee: { exitDate: exitInstant } }
    )
    expect(nyOct.unworkedCalendarDays.toString()).toBe('0')
    expect(nyOct.paidDays.toString()).toBe('31')

    const nyNov = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 11, year: 2026, timeZone: 'America/New_York', employee: { exitDate: exitInstant } }
    )
    expect(nyNov.unworkedCalendarDays.toString()).toBe('30')
    expect(nyNov.paidDays.toString()).toBe('0')

    // DST spring-forward: 2026-03-09T03:30:00.000Z is 2026-03-08 23:30 EDT (UTC-4)
    const springJoin = new Date('2026-03-09T03:30:00.000Z')
    const nyMar = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 3, year: 2026, timeZone: 'America/New_York', employee: { joinedAt: springJoin } }
    )
    expect(nyMar.unworkedCalendarDays.toString()).toBe('7') // days 1..7 before Mar 8
    expect(nyMar.paidDays.toString()).toBe('24')
  })

  it('supports non-integer positive offset timezone (Asia/Kathmandu UTC+05:45)', () => {
    // 2026-06-15T18:20:00.000Z is 2026-06-16 00:05 +05:45 in Kathmandu,
    // still 2026-06-15 23:50 in Asia/Kolkata (+05:30)!
    const joinInstant = new Date('2026-06-15T18:20:00.000Z')
    const kathmandu = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 6, year: 2026, timeZone: 'Asia/Kathmandu', employee: { joinedAt: joinInstant } }
    )
    const kolkata = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 6, year: 2026, timeZone: 'Asia/Kolkata', employee: { joinedAt: joinInstant } }
    )
    expect(kathmandu.unworkedCalendarDays.toString()).toBe('15') // joined Jun 16
    expect(kolkata.unworkedCalendarDays.toString()).toBe('14') // joined Jun 15
  })

  it('handles year-end crossing and leap day in company timezone', () => {
    // 2026-12-31T20:00:00.000Z is 2027-01-01 01:30 IST
    const yearEndJoin = new Date('2026-12-31T20:00:00.000Z')
    const dec2026 = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 12, year: 2026, timeZone: 'Asia/Kolkata', employee: { joinedAt: yearEndJoin } }
    )
    const jan2027 = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 1, year: 2027, timeZone: 'Asia/Kolkata', employee: { joinedAt: yearEndJoin } }
    )
    expect(dec2026.unworkedCalendarDays.toString()).toBe('31')
    expect(jan2027.unworkedCalendarDays.toString()).toBe('0')

    // Leap day 2028-02-29: instant 2028-02-28T20:00:00.000Z is 2028-02-29 01:30 IST
    const leapExit = new Date('2028-02-28T20:00:00.000Z')
    const feb2028Ist = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 2, year: 2028, timeZone: 'Asia/Kolkata', employee: { exitDate: leapExit } }
    )
    expect(feb2028Ist.calendarDaysInMonth.toString()).toBe('29')
    expect(feb2028Ist.unworkedCalendarDays.toString()).toBe('0')
    expect(feb2028Ist.paidDays.toString()).toBe('29')
  })

  it('defaults month/year using company timezone rather than UTC when omitted', () => {
    // 2026-12-31T20:00:00.000Z is Jan 2027 (31 days) in Asia/Kolkata, Dec 2026 in UTC
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-31T20:00:00.000Z'))

    // Feb vs Apr test: 2026-03-31T20:00:00.000Z is Apr 2026 (30 days) in IST, Mar 2026 (31 days) in UTC
    vi.setSystemTime(new Date('2026-03-31T20:00:00.000Z'))
    const ist = computeLop({ lopDays: 0 }, { workingDaysBasis: 'CALENDAR' }, { timeZone: 'Asia/Kolkata' })
    const utc = computeLop({ lopDays: 0 }, { workingDaysBasis: 'CALENDAR' }, { timeZone: 'UTC' })
    expect(ist.calendarDaysInMonth.toString()).toBe('30') // April
    expect(utc.calendarDaysInMonth.toString()).toBe('31') // March
  })

  it('distinguishes canonical YYYY-MM-DD strings and UTC-midnight DB dates from genuine instants in negative TZ', () => {
    // Logical date Oct 16 stored as YYYY-MM-DD string or UTC-midnight Date MUST stay Oct 16 in America/New_York
    const fromKey = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, timeZone: 'America/New_York', employee: { joinedAt: '2026-10-16' } }
    )
    const fromUtcMidnight = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, timeZone: 'America/New_York', employee: { joinedAt: new Date('2026-10-16T00:00:00.000Z') } }
    )
    const fromUtcMidnightIso = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, timeZone: 'America/New_York', employee: { joinedAt: '2026-10-16T00:00:00.000Z' } }
    )
    expect(fromKey.unworkedCalendarDays.toString()).toBe('15')
    expect(fromUtcMidnight.unworkedCalendarDays.toString()).toBe('15')
    expect(fromUtcMidnightIso.unworkedCalendarDays.toString()).toBe('15')

    // Explicit non-Z midnight string represents a local instant in that offset
    const fromOffsetInstant = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, timeZone: 'America/New_York', employee: { joinedAt: '2026-10-16T00:00:00-04:00' } }
    )
    expect(fromOffsetInstant.unworkedCalendarDays.toString()).toBe('15')

    // Genuine UTC instant 2026-10-16T02:00:00.000Z is Oct 15 22:00 EDT -> 14 days before join
    const fromRealInstant = computeLop(
      { lopDays: 0 },
      { workingDaysBasis: 'CALENDAR' },
      { month: 10, year: 2026, timeZone: 'America/New_York', employee: { joinedAt: new Date('2026-10-16T02:00:00.000Z') } }
    )
    expect(fromRealInstant.unworkedCalendarDays.toString()).toBe('14')
  })

  it('produces identical LOP and net salary in computePayslip for shared employee across different company TZs', () => {
    // 2026-10-15T20:00:00.000Z = 2026-10-16 in Asia/Kolkata, 2026-10-15 in America/New_York
    const joinInstant = new Date('2026-10-15T20:00:00.000Z')
    const baseEmp = {
      id: 'emp_shared',
      baseSalary: new Prisma.Decimal('30000.00'),
      joinedAt: joinInstant,
      statutoryProfile: { pfApplicable: false, esiApplicable: false, ptState: '', tdsRegime: 'NEW' },
    }
    const payRule = { workingDaysBasis: 'FIXED_30', lopDeductionMode: 'GROSS' }

    const istSummary = summarizeAttendance([], [], {
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      timeZone: 'Asia/Kolkata',
      joinedAt: joinInstant,
    })
    const nySummary = summarizeAttendance([], [], {
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      timeZone: 'America/New_York',
      joinedAt: joinInstant,
    })

    const istSlip = computePayslip({
      runId: 'run_ist',
      month: 10,
      year: 2026,
      timeZone: 'Asia/Kolkata',
      employee: baseEmp,
      payRule,
      summary: istSummary,
    })
    const nySlip = computePayslip({
      runId: 'run_ny',
      month: 10,
      year: 2026,
      timeZone: 'America/New_York',
      employee: baseEmp,
      payRule,
      summary: nySummary,
    })

    // IST: joined Oct 16 -> 15 unworked calendar days -> 15/31 * 30 = 14.52 unworked -> 15.48 paid
    // NY:  joined Oct 15 -> 14 unworked calendar days -> 14/31 * 30 = 13.55 unworked -> 16.45 paid
    expect(istSlip.daysPaid.toFixed(2)).toBe('15.48')
    expect(nySlip.daysPaid.toFixed(2)).toBe('16.45')
    expect(istSlip.gross.equals(new Prisma.Decimal('15480.00'))).toBe(true)
    expect(nySlip.gross.equals(new Prisma.Decimal('16450.00'))).toBe(true)
  })
})
