import { describe, it, expect } from 'vitest'
import { pickEligibleLeaveDate } from '../../e2e/helpers/leave-date'

describe('pickEligibleLeaveDate (leave-year & timezone boundaries)', () => {
  it('picks preferred window inside current Apr-Mar leave year on Jan 1, 2027', () => {
    const picked = pickEligibleLeaveDate({
      referenceNow: new Date('2027-01-01T06:00:00.000Z'),
      timeZone: 'Asia/Kolkata',
      weeklyOffDays: [0, 6],
    })

    expect(picked.todayKey).toBe('2027-01-01')
    expect(picked.dateKey).toBe('2027-02-15') // Monday, +45 days
    expect(picked.leaveYear).toBe(2026)
    expect(picked.usedNextLeaveYear).toBe(false)
    expect(picked.isSameDay).toBe(false)
  })

  it('stays inside leave year 2026 on Mar 30, 2027', () => {
    const picked = pickEligibleLeaveDate({
      referenceNow: new Date('2027-03-30T06:00:00.000Z'),
      timeZone: 'Asia/Kolkata',
      weeklyOffDays: [0, 6],
    })

    expect(picked.todayKey).toBe('2027-03-30')
    expect(picked.dateKey).toBe('2027-03-31')
    expect(picked.leaveYear).toBe(2026)
    expect(picked.usedNextLeaveYear).toBe(false)
  })

  it('accepts same-day working date on Mar 31, 2027 (leave year 2026)', () => {
    const picked = pickEligibleLeaveDate({
      referenceNow: new Date('2027-03-31T06:00:00.000Z'),
      timeZone: 'Asia/Kolkata',
      weeklyOffDays: [0, 6],
    })

    expect(picked.todayKey).toBe('2027-03-31')
    expect(picked.dateKey).toBe('2027-03-31')
    expect(picked.leaveYear).toBe(2026)
    expect(picked.usedNextLeaveYear).toBe(false)
    expect(picked.isSameDay).toBe(true)
  })

  it('spills to Apr 1, 2027 (next leave year) when zero eligible days remain in leave year 2026', () => {
    const picked = pickEligibleLeaveDate({
      referenceNow: new Date('2027-03-31T06:00:00.000Z'),
      timeZone: 'Asia/Kolkata',
      weeklyOffDays: [0, 6],
      holidays: ['2027-03-31'],
    })

    expect(picked.dateKey).toBe('2027-04-01')
    expect(picked.leaveYear).toBe(2027)
    expect(picked.usedNextLeaveYear).toBe(true)
  })

  it('evaluates company timezone across UTC midnight (Mar 31 19:00Z = Apr 1 IST)', () => {
    const picked = pickEligibleLeaveDate({
      referenceNow: new Date('2027-03-31T19:00:00.000Z'),
      timeZone: 'Asia/Kolkata',
      weeklyOffDays: [0, 6],
    })

    expect(picked.todayKey).toBe('2027-04-01')
    expect(picked.leaveYear).toBe(2027)
    expect(picked.dateKey).toBe('2027-05-17') // May 16 is Sunday -> May 17 Monday
    expect(picked.usedNextLeaveYear).toBe(false)
  })

  it('uses leave year 2027 on Apr 1, 2027', () => {
    const picked = pickEligibleLeaveDate({
      referenceNow: new Date('2027-04-01T06:00:00.000Z'),
      timeZone: 'Asia/Kolkata',
      weeklyOffDays: [0, 6],
    })

    expect(picked.todayKey).toBe('2027-04-01')
    expect(picked.leaveYear).toBe(2027)
    expect(picked.usedNextLeaveYear).toBe(false)
  })

  it('skips overlapping leave requests and respects calendar overrides', () => {
    const picked = pickEligibleLeaveDate({
      referenceNow: new Date('2027-03-30T06:00:00.000Z'),
      timeZone: 'Asia/Kolkata',
      weeklyOffDays: [0, 6],
      existingLeaves: [{ startDate: '2027-03-31', endDate: '2027-03-31' }],
    })
    expect(picked.dateKey).toBe('2027-03-30')
    expect(picked.isSameDay).toBe(true)

    const withOverride = pickEligibleLeaveDate({
      referenceNow: new Date('2027-03-27T06:00:00.000Z'), // Saturday
      timeZone: 'Asia/Kolkata',
      weeklyOffDays: [0, 6],
      holidays: ['2027-03-29', '2027-03-30', '2027-03-31'],
      overrides: [{ date: '2027-03-27', type: 'WORKING_DAY' }],
    })
    expect(withOverride.dateKey).toBe('2027-03-27')
    expect(withOverride.leaveYear).toBe(2026)
    expect(withOverride.isSameDay).toBe(true)
  })
})
