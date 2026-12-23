import { describe, expect, it } from 'vitest'
import {
  isFutureEffectiveDate,
  normalizeMasterName,
  validateJoiningDates,
  validateProbationDates,
  wouldCreateAssignmentCycle,
  employmentProbationUpdateSchema,
} from '@/lib/employees/employment-policy'
import { PROBATION_STATUS } from '@/lib/constants'

describe('E03 — pure employment policy helpers', () => {
  it('normalizes master names for duplicate detection', () => {
    expect(normalizeMasterName('  Accounts  &   Finance  ')).toBe('accounts & finance')
    expect(normalizeMasterName('hr')).toBe(normalizeMasterName('  HR '))
  })

  it('detects self-reference and circular reporting chains', () => {
    expect(wouldCreateAssignmentCycle('a', 'a', [])).toBe(true)
    expect(wouldCreateAssignmentCycle('a', null, [])).toBe(false)

    // b -> a exists; setting a -> b creates cycle
    expect(wouldCreateAssignmentCycle('a', 'b', [{ employeeId: 'b', managerId: 'a' }])).toBe(true)

    // c -> b -> a exists; setting a -> c creates 3-node cycle
    expect(
      wouldCreateAssignmentCycle('a', 'c', [
        { employeeId: 'b', managerId: 'a' },
        { employeeId: 'c', managerId: 'b' },
      ])
    ).toBe(true)

    // d -> c -> b -> a is acyclic when setting e -> d
    expect(
      wouldCreateAssignmentCycle('e', 'd', [
        { employeeId: 'b', managerId: 'a' },
        { employeeId: 'c', managerId: 'b' },
        { employeeId: 'd', managerId: 'c' },
      ])
    ).toBe(false)
  })

  it('validates chronological consistency between group and company joining dates', () => {
    expect(
      validateJoiningDates({ groupJoinedAt: '2025-01-10', companyJoinedAt: '2025-02-01' })
    ).toBeNull()
    expect(
      validateJoiningDates({ groupJoinedAt: '2025-01-10', companyJoinedAt: '2025-01-10' })
    ).toBeNull()
    expect(
      validateJoiningDates({ groupJoinedAt: '2025-03-01', companyJoinedAt: '2025-02-01' })
    ).toContain('cannot be earlier')
  })

  it('enforces manual flexible probation rules without default duration or auto-confirmation', () => {
    // ON_PROBATION with no end date allowed (no fixed 3/6 month default)
    expect(
      validateProbationDates({
        status: PROBATION_STATUS.ON_PROBATION,
        startDate: '2026-01-01',
        endDate: null,
        confirmedAt: null,
      })
    ).toBeNull()

    // NOT_APPLICABLE allowed with no dates
    expect(
      validateProbationDates({
        status: PROBATION_STATUS.NOT_APPLICABLE,
        startDate: null,
        endDate: null,
        confirmedAt: null,
      })
    ).toBeNull()

    // End before start rejected
    expect(
      validateProbationDates({
        status: PROBATION_STATUS.ON_PROBATION,
        startDate: '2026-04-01',
        endDate: '2026-03-01',
      })
    ).toContain('cannot be earlier')

    // CONFIRMED requires explicit confirmation date
    expect(
      validateProbationDates({
        status: PROBATION_STATUS.CONFIRMED,
        startDate: '2026-01-01',
        confirmedAt: null,
      })
    ).toContain('Confirmation date is required')

    // EXTENDED requires explicit new end date
    expect(
      validateProbationDates({
        status: PROBATION_STATUS.EXTENDED,
        startDate: '2026-01-01',
        endDate: null,
      })
    ).toContain('end date is required')

    // Schema does not inject any default duration
    const parsed = employmentProbationUpdateSchema.parse({
      probationStatus: PROBATION_STATUS.ON_PROBATION,
      probationStartDate: '2026-05-01',
      effectiveDate: '2026-05-01',
      reason: 'Manual onboarding probation start',
    })
    expect(parsed.probationEndDate).toBeNull()
    expect(parsed.probationConfirmedAt).toBeNull()
  })

  it('detects future-dated effective dates', () => {
    expect(isFutureEffectiveDate('2026-12-25', '2026-12-21')).toBe(true)
    expect(isFutureEffectiveDate('2026-12-21', '2026-12-21')).toBe(false)
    expect(isFutureEffectiveDate('2026-12-01', '2026-12-21')).toBe(false)
  })
})
