import { describe, it, expect } from 'vitest'
import { Prisma } from '@prisma/client'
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
    expect(result.lopDays.toString()).toBe('2.5')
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
