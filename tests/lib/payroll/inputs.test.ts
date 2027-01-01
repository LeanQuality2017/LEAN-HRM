import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
import { computePayslip } from '@/lib/payroll/engine'
import { summarizeAttendance } from '@/lib/payroll/inputs'

describe('shared payroll attendance summary', () => {
  it('counts present, half-day and absent attendance exactly', () => {
    const result = summarizeAttendance(
      [
        { status: 'PRESENT', isLop: false, checkIn: null, checkOut: null },
        { status: 'LATE', isLop: false, checkIn: null, checkOut: null },
        { status: 'WFH', isLop: false, checkIn: null, checkOut: null },
        { status: 'HALF_DAY', isLop: false, checkIn: null, checkOut: null },
        { status: 'ABSENT', isLop: false, checkIn: null, checkOut: null },
        { status: 'LEAVE', isLop: true, checkIn: null, checkOut: null },
      ],
      []
    )

    expect(result.presentDays.toString()).toBe('3.5')
    expect(result.lopDays.toString()).toBe('1.5') // ABSENT + HALF_DAY only
  })

  it.each([
    ['1.00', false, '0.00', '30000.00'],
    ['0.50', false, '0.00', '30000.00'],
    ['1.00', true, '1.00', '29000.00'],
    ['0.50', true, '0.50', '29500.00'],
  ] as const)('uses approved %s day leave (unpaid=%s) over stale LOP', (days, isUnpaid, lop, gross) => {
    const date = '2026-06-15'
    const summary = summarizeAttendance(
      [{ date, status: 'LEAVE', isLop: true, checkIn: null, checkOut: null }],
      [
        { startDate: date, endDate: date, status: 'APPROVED', deductibleDays: days, leaveType: { companyId: 'A', isUnpaid } },
        { startDate: date, endDate: date, status: 'APPROVED', deductibleDays: '1', leaveType: { companyId: 'B', isUnpaid: true } },
      ],
      { companyId: 'A' }
    )
    const line = computePayslip({
      runId: 'fin04', month: 6, year: 2026,
      employee: {
        id: 'shared', baseSalary: new Prisma.Decimal('30000.00'),
        statutoryProfile: { pfApplicable: false, esiApplicable: false, ptState: 'MH', tdsRegime: 'NEW' },
      },
      payRule: { workingDaysBasis: 'FIXED_30' },
      summary,
    })
    expect(line.gross.toFixed(2)).toBe(gross)
    expect(summary.lopDays.toFixed(2)).toBe(lop)
  })

  it('adds approved unpaid leave days as LOP and ignores paid leave', () => {
    const result = summarizeAttendance(
      [],
      [
        { deductibleDays: new Prisma.Decimal('1.50'), leaveType: { isUnpaid: true } },
        { deductibleDays: new Prisma.Decimal('2.00'), leaveType: { isUnpaid: false } },
      ]
    )
    expect(result.lopDays.toString()).toBe('1.5')
  })

  it('adds overtime only above 9 worked hours in the day', () => {
    const result = summarizeAttendance(
      [
        {
          status: 'PRESENT',
          isLop: false,
          checkIn: new Date('2026-12-01T09:00:00.000Z'),
          checkOut: new Date('2026-12-01T20:00:00.000Z'),
        },
        {
          status: 'PRESENT',
          isLop: false,
          checkIn: new Date('2026-12-02T09:00:00.000Z'),
          checkOut: new Date('2026-12-02T17:00:00.000Z'),
        },
      ],
      []
    )
    expect(result.otHours.toString()).toBe('2')
  })
})
