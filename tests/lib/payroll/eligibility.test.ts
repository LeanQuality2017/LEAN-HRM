import { describe, it, expect } from 'vitest'
import { isEmployedDuring } from '@/lib/payroll/eligibility'

describe('H3: Employment Period Eligibility (isEmployedDuring)', () => {
  const octStart = new Date('2026-10-01T00:00:00.000Z')
  const octEnd = new Date('2026-10-31T23:59:59.999Z')

  it('eligible: standard active employee who joined before the period', () => {
    const emp = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'ACTIVE',
      exitDate: null,
    }
    expect(isEmployedDuring(emp, octStart, octEnd)).toBe(true)
  })

  it('eligible: mid-month joiner (joined 15th Oct)', () => {
    const emp = {
      joinedAt: new Date('2026-10-15T00:00:00.000Z'),
      status: 'ACTIVE',
      exitDate: null,
    }
    expect(isEmployedDuring(emp, octStart, octEnd)).toBe(true)
  })

  it('eligible: mid-month leaver (exitDate 15th Oct) even if status is INACTIVE', () => {
    const emp = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'INACTIVE',
      exitDate: new Date('2026-10-15T00:00:00.000Z'),
    }
    expect(isEmployedDuring(emp, octStart, octEnd)).toBe(true)
  })

  it('NOT eligible: joined after periodEnd (joined 1st Nov)', () => {
    const emp = {
      joinedAt: new Date('2026-11-01T00:00:00.000Z'),
      status: 'ACTIVE',
      exitDate: null,
    }
    expect(isEmployedDuring(emp, octStart, octEnd)).toBe(false)
  })

  it('NOT eligible: left before periodStart (exitDate 25th Sep)', () => {
    const emp = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'INACTIVE',
      exitDate: new Date('2026-09-25T00:00:00.000Z'),
    }
    expect(isEmployedDuring(emp, octStart, octEnd)).toBe(false)
  })

  it('NOT eligible: status INACTIVE with no exitDate', () => {
    const emp = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'INACTIVE',
      exitDate: null,
    }
    expect(isEmployedDuring(emp, octStart, octEnd)).toBe(false)
  })

  it('eligible: leaver exiting after periodEnd (exitDate 15th Nov) marked INACTIVE', () => {
    const emp = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'INACTIVE',
      exitDate: new Date('2026-11-15T00:00:00.000Z'),
    }
    expect(isEmployedDuring(emp, octStart, octEnd)).toBe(true)
  })
})
