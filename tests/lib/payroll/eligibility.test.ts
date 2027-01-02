import { describe, it, expect } from 'vitest'
import {
  isEmployedDuring,
  isEmployedInCompanyDuring,
  resolveCompanyEmploymentRecord,
} from '@/lib/payroll/eligibility'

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

describe('OPT-04B FIN-02: Company-specific eligibility (isEmployedInCompanyDuring)', () => {
  const sepStart = new Date('2026-09-01T00:00:00.000Z')
  const sepEnd = new Date('2026-09-30T23:59:59.999Z')
  const octStart = new Date('2026-10-01T00:00:00.000Z')
  const octEnd = new Date('2026-10-31T23:59:59.999Z')
  const novStart = new Date('2026-11-01T00:00:00.000Z')
  const novEnd = new Date('2026-11-30T23:59:59.999Z')

  const sharedExitedLqs = {
    joinedAt: new Date('2025-01-01T00:00:00.000Z'),
    status: 'ACTIVE',
    exitDate: null,
    assignments: [
      {
        companyId: 'LQS',
        isActive: false,
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        endedAt: new Date('2026-10-15T00:00:00.000Z'),
      },
      {
        companyId: 'LKE',
        isActive: true,
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        endedAt: null,
      },
      {
        companyId: 'YBW',
        isActive: true,
        joinedAt: new Date('2026-10-20T00:00:00.000Z'),
        endedAt: null,
      },
    ],
  }

  it('evaluates historical, exit-month, and subsequent months for ended company assignment', () => {
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'LQS', sepStart, sepEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'LQS', octStart, octEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'LQS', novStart, novEnd)).toBe(false)
    expect(resolveCompanyEmploymentRecord(sharedExitedLqs, 'LQS')?.exitDate).toEqual(
      new Date('2026-10-15T00:00:00.000Z')
    )
  })

  it('keeps other active companies eligible and uses per-company joinedAt', () => {
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'LKE', sepStart, sepEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'LKE', octStart, octEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'LKE', novStart, novEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'YBW', sepStart, sepEnd)).toBe(false)
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'YBW', octStart, octEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(sharedExitedLqs, 'MISSING', octStart, octEnd)).toBe(false)
  })

  it('ignores global exitDate when shared employee exited a different company', () => {
    const staggeredFullExit = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'INACTIVE',
      exitDate: new Date('2026-12-10T00:00:00.000Z'),
      assignments: [
        { companyId: 'LQS', isActive: false, endedAt: new Date('2026-10-15T00:00:00.000Z') },
        { companyId: 'LKE', isActive: false, endedAt: new Date('2026-11-20T00:00:00.000Z') },
        { companyId: 'YBW', isActive: false, endedAt: new Date('2026-12-10T00:00:00.000Z') },
      ],
    }
    expect(isEmployedInCompanyDuring(staggeredFullExit, 'LQS', octStart, octEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(staggeredFullExit, 'LQS', novStart, novEnd)).toBe(false)
    expect(isEmployedInCompanyDuring(staggeredFullExit, 'LKE', novStart, novEnd)).toBe(true)
  })

  it('does not leak global exitDate or resignedAt onto an active shared assignment', () => {
    const legacyGlobalExit = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'ACTIVE',
      exitDate: new Date('2026-09-15T00:00:00.000Z'),
      resignedAt: new Date('2026-09-15T00:00:00.000Z'),
      assignments: [
        { companyId: 'LQS', isActive: true, endedAt: new Date('2026-09-15T00:00:00.000Z') },
        { companyId: 'LKE', isActive: true, endedAt: null },
      ],
    }
    expect(isEmployedInCompanyDuring(legacyGlobalExit, 'LQS', octStart, octEnd)).toBe(false)
    expect(isEmployedInCompanyDuring(legacyGlobalExit, 'LKE', octStart, octEnd)).toBe(true)
    expect(resolveCompanyEmploymentRecord(legacyGlobalExit, 'LKE')?.exitDate).toBeNull()
  })

  it('treats legacy inactive assignment without endedAt as ineligible and single-company falls back to global exitDate', () => {
    const inactiveNoEnd = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'ACTIVE',
      exitDate: null,
      assignments: [{ companyId: 'LQS', isActive: false, endedAt: null }],
    }
    expect(isEmployedInCompanyDuring(inactiveNoEnd, 'LQS', octStart, octEnd)).toBe(false)

    const singleCompanyGlobalExit = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'ACTIVE',
      exitDate: new Date('2026-09-15T00:00:00.000Z'),
      assignments: [{ companyId: 'LQS', isActive: true, endedAt: null }],
    }
    expect(isEmployedInCompanyDuring(singleCompanyGlobalExit, 'LQS', sepStart, sepEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(singleCompanyGlobalExit, 'LQS', octStart, octEnd)).toBe(false)
  })

  it('does not leak global exitDate/INACTIVE onto active un-ended assignment when another assignment ended', () => {
    const partialLegacyExit = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'INACTIVE',
      exitDate: new Date('2026-08-15T00:00:00.000Z'),
      assignments: [
        { companyId: 'LQS', isActive: false, endedAt: new Date('2026-08-15T00:00:00.000Z') },
        { companyId: 'LKE', isActive: true, endedAt: null },
      ],
    }
    expect(isEmployedInCompanyDuring(partialLegacyExit, 'LQS', sepStart, sepEnd)).toBe(false)
    expect(isEmployedInCompanyDuring(partialLegacyExit, 'LKE', sepStart, sepEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(partialLegacyExit, 'LKE', octStart, octEnd)).toBe(true)
    expect(resolveCompanyEmploymentRecord(partialLegacyExit, 'LKE')).toEqual({
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      exitDate: null,
      status: 'ACTIVE',
    })
  })

  it('falls back to global exitDate/INACTIVE for legacy multi-company employee only when all assignments are active and un-ended', () => {
    const legacyFullExit = {
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      status: 'INACTIVE',
      exitDate: new Date('2026-09-15T00:00:00.000Z'),
      assignments: [
        { companyId: 'LQS', isActive: true, endedAt: null },
        { companyId: 'LKE', isActive: true, endedAt: null },
      ],
    }
    expect(isEmployedInCompanyDuring(legacyFullExit, 'LQS', sepStart, sepEnd)).toBe(true)
    expect(isEmployedInCompanyDuring(legacyFullExit, 'LQS', octStart, octEnd)).toBe(false)
    expect(resolveCompanyEmploymentRecord(legacyFullExit, 'LKE')).toEqual({
      joinedAt: new Date('2025-01-01T00:00:00.000Z'),
      exitDate: new Date('2026-09-15T00:00:00.000Z'),
      status: 'INACTIVE',
    })
  })
})
