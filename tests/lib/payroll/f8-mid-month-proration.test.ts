import { describe, it, expect } from 'vitest'
import { computeLop } from '@/lib/payroll/attendance'
import { computePayslip } from '@/lib/payroll/engine'
import { Prisma } from '@prisma/client'

describe('F8: Mid-Month Joiner & Leaver Working Days Proration', () => {
  const payRule = {
    workingDaysBasis: 'CALENDAR',
  }

  it('prorates salary using joinedAt (not just startDate)', () => {
    // Oct 2026 has 31 days. Employee joined on Oct 16.
    // Days before join: 15.
    // Expected paid days: 16. LOP days: 15.
    const result = computeLop(
      { lopDays: 0 },
      payRule,
      {
        month: 10,
        year: 2026,
        employee: {
          joinedAt: new Date('2026-10-16T00:00:00.000Z'),
        },
      }
    )

    expect(result.totalMonthDays.toString()).toBe('31')
    expect(result.lopDays.toString()).toBe('15')
    expect(result.paidDays.toString()).toBe('16')
  })

  it('prorates salary using exitDate / resignedAt (not just endDate)', () => {
    // Oct 2026 has 31 days. Employee exited on Oct 15.
    // Days after exit: 31 - 15 = 16.
    // Expected paid days: 15. LOP days: 16.
    const result = computeLop(
      { lopDays: 0 },
      payRule,
      {
        month: 10,
        year: 2026,
        employee: {
          exitDate: new Date('2026-10-15T00:00:00.000Z'),
        },
      }
    )

    expect(result.totalMonthDays.toString()).toBe('31')
    expect(result.lopDays.toString()).toBe('16')
    expect(result.paidDays.toString()).toBe('15')
  })

  it('correctly prorates payslip gross for mid-month joiner using joinedAt in computePayslip', () => {
    // Base salary: 31000
    // Joined on Oct 16 -> 16 paid days out of 31 -> 31000 * 16 / 31 = 16000
    const draft = computePayslip({
      runId: 'run_1',
      month: 10,
      year: 2026,
      employee: {
        id: 'emp_1',
        baseSalary: new Prisma.Decimal('31000.00'),
        joinedAt: new Date('2026-10-16T00:00:00.000Z'),
        statutoryProfile: { tdsRegime: 'NEW' },
      },
      payRule: { workingDaysBasis: 'CALENDAR' },
      summary: { lopDays: 0 },
    })

    expect(draft.gross.toString()).toBe('16000')
    expect(draft.daysPaid.toString()).toBe('16')
    expect(draft.lopDays.toString()).toBe('15')
  })
})
