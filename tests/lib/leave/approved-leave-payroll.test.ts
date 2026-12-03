import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'
import { computeLop } from '@/lib/payroll/attendance'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'

const mockClient = {
  companyPayRule: {
    findUnique: vi.fn(),
  },
  holiday: {
    findMany: vi.fn(),
  },
  company: {
    findUnique: vi.fn(),
  },
  calendarOverride: {
    findMany: vi.fn(),
  },
  attendance: {
    findMany: vi.fn(),
  },
  leaveRequest: {
    findMany: vi.fn(),
  },
}

describe('Approved leave attendance and payroll behavior (Item K)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockClient.companyPayRule.findUnique.mockResolvedValue({
      companyId: 'comp_1',
      workingDaysBasis: 'CALENDAR',
      timezone: 'Asia/Kolkata',
    })
    mockClient.company.findUnique.mockResolvedValue({
      weeklyOffDays: [0],
      timezone: 'Asia/Kolkata',
    })
    mockClient.holiday.findMany.mockResolvedValue([])
    mockClient.calendarOverride.findMany.mockResolvedValue([])
  })

  it('does not flag an approved leave day as MISSING_ATTENDANCE even when no punch exists', async () => {
    // 2026-12-01 is Tuesday (working day), 2026-12-02 is Wednesday (working day)
    // Employee has attendance on 2026-12-01 (PRESENT) and approved leave on 2026-12-02 (no punch)
    mockClient.attendance.findMany.mockResolvedValue([
      {
        employeeId: 'emp_1',
        date: new Date('2026-12-01T00:00:00.000Z'),
        status: 'PRESENT',
      },
    ])
    mockClient.leaveRequest.findMany.mockResolvedValue([
      {
        employeeId: 'emp_1',
        startDate: new Date('2026-12-02T00:00:00.000Z'),
        endDate: new Date('2026-12-02T00:00:00.000Z'),
      },
    ])

    const exceptions = await getUnresolvedAttendanceExceptions(
      'comp_1',
      12,
      2026,
      mockClient as never,
      [{ id: 'emp_1', joinedAt: new Date('2026-01-01T00:00:00.000Z'), status: 'ACTIVE' }]
    )

    // 2026-12-02 must NOT appear in missing attendance exceptions
    expect(exceptions.some((e) => e.date === '2026-12-02')).toBe(false)
    // 2026-12-01 has attendance so it also must NOT appear
    expect(exceptions.some((e) => e.date === '2026-12-01')).toBe(false)
  })

  it('creates zero absence deduction for approved paid leave and deducts LOP for approved unpaid leave', () => {
    const payRule = { workingDaysBasis: 'CALENDAR' }

    // Paid leave: attendance status is LEAVE with isLop: false -> summary.lopDays = 0
    const paidLeaveResult = computeLop(
      { presentDays: new Prisma.Decimal('20.00'), lopDays: new Prisma.Decimal('0.00'), otHours: 0 },
      payRule,
      { month: 12, year: 2026 }
    )
    expect(paidLeaveResult.lopDays.toFixed(2)).toBe('0.00')
    expect(paidLeaveResult.paidDays.toFixed(2)).toBe('31.00')
    expect(paidLeaveResult.prorationFactor.toFixed(2)).toBe('1.00')

    // Unpaid leave (2 days): summary.lopDays = 2
    const unpaidLeaveResult = computeLop(
      { presentDays: new Prisma.Decimal('18.00'), lopDays: new Prisma.Decimal('2.00'), otHours: 0 },
      payRule,
      { month: 12, year: 2026 }
    )
    expect(unpaidLeaveResult.lopDays.toFixed(2)).toBe('2.00')
    expect(unpaidLeaveResult.paidDays.toFixed(2)).toBe('29.00')
    expect(unpaidLeaveResult.prorationFactor.lt(new Prisma.Decimal('1.00'))).toBe(true)
  })
})
