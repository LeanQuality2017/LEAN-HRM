import { describe, it, expect } from 'vitest'
import {
  assertFullAndFinalTransition,
  isFinalSalaryIncludedByOverlap,
  isFullAndFinalBlocked,
  isFullAndFinalStatus,
  isOverlapReviewSatisfied,
} from '@/lib/settlement/state'
import { FULL_AND_FINAL_STATUS } from '@/lib/constants'

const READY = {
  salaryComputed: true,
  overlapReviewRequired: false,
  overlapReviewedAt: null,
}

describe('Full and Final settlement state machine', () => {
  it('allows the adjacent forward chain DRAFT -> PREPARED -> APPROVED -> PAID', () => {
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.DRAFT, FULL_AND_FINAL_STATUS.PREPARED, READY)
    ).not.toThrow()
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.PREPARED, FULL_AND_FINAL_STATUS.APPROVED, READY)
    ).not.toThrow()
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.APPROVED, FULL_AND_FINAL_STATUS.PAID, READY)
    ).not.toThrow()
  })

  it('treats a same-status request as idempotent', () => {
    for (const status of [
      FULL_AND_FINAL_STATUS.DRAFT,
      FULL_AND_FINAL_STATUS.PREPARED,
      FULL_AND_FINAL_STATUS.APPROVED,
    ]) {
      expect(() => assertFullAndFinalTransition(status, status, READY)).not.toThrow()
    }
  })

  it('blocks skipped and reverse transitions', () => {
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.DRAFT, FULL_AND_FINAL_STATUS.APPROVED, READY)
    ).toThrow('Invalid transition: DRAFT can only move to PREPARED')
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.PREPARED, FULL_AND_FINAL_STATUS.PAID, READY)
    ).toThrow('Invalid transition: PREPARED can only move to APPROVED')
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.PREPARED, FULL_AND_FINAL_STATUS.DRAFT, READY)
    ).toThrow('Invalid transition')
  })

  it('keeps PAID immutable', () => {
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.PAID, FULL_AND_FINAL_STATUS.PAID, READY)
    ).toThrow('Paid full and final cases are fully immutable')
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.PAID, FULL_AND_FINAL_STATUS.DRAFT, READY)
    ).toThrow('Paid full and final cases are fully immutable')
  })

  it('rejects unknown statuses', () => {
    expect(() => assertFullAndFinalTransition('UNKNOWN', FULL_AND_FINAL_STATUS.PREPARED, READY)).toThrow(
      'Unknown full and final status: UNKNOWN'
    )
    expect(isFullAndFinalStatus('PAID')).toBe(true)
    expect(isFullAndFinalStatus('SETTLED')).toBe(false)
  })

  it('requires the final-period salary snapshot before advancing', () => {
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.DRAFT, FULL_AND_FINAL_STATUS.PREPARED, {
        ...READY,
        salaryComputed: false,
      })
    ).toThrow('Final-period salary must be computed')
  })

  it('allows PREPARED while an overlap review is outstanding but blocks approval and payment', () => {
    const overlapOutstanding = {
      salaryComputed: true,
      overlapReviewRequired: true,
      overlapReviewedAt: null,
    }

    expect(() =>
      assertFullAndFinalTransition(
        FULL_AND_FINAL_STATUS.DRAFT,
        FULL_AND_FINAL_STATUS.PREPARED,
        overlapOutstanding
      )
    ).not.toThrow()
    expect(() =>
      assertFullAndFinalTransition(
        FULL_AND_FINAL_STATUS.PREPARED,
        FULL_AND_FINAL_STATUS.APPROVED,
        overlapOutstanding
      )
    ).toThrow('SUPER_ADMIN overlap review is required')
    expect(() =>
      assertFullAndFinalTransition(
        FULL_AND_FINAL_STATUS.APPROVED,
        FULL_AND_FINAL_STATUS.PAID,
        overlapOutstanding
      )
    ).toThrow('SUPER_ADMIN overlap review is required')
  })

  it('allows approval and payment once the overlap review is recorded', () => {
    const reviewed = {
      salaryComputed: true,
      overlapReviewRequired: true,
      overlapReviewedAt: new Date('2026-12-04T10:00:00.000Z'),
    }
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.PREPARED, FULL_AND_FINAL_STATUS.APPROVED, reviewed)
    ).not.toThrow()
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.APPROVED, FULL_AND_FINAL_STATUS.PAID, reviewed)
    ).not.toThrow()
    expect(isOverlapReviewSatisfied(reviewed)).toBe(true)
  })

  it('includes the final salary only when no exit-month payroll run exists', () => {
    expect(
      isFinalSalaryIncludedByOverlap({
        salaryComputedAt: new Date('2026-12-04T10:00:00.000Z'),
        overlapReviewRequired: false,
      })
    ).toBe(true)
    expect(
      isFinalSalaryIncludedByOverlap({
        salaryComputedAt: new Date('2026-12-04T10:00:00.000Z'),
        overlapReviewRequired: true,
      })
    ).toBe(false)
    expect(
      isFinalSalaryIncludedByOverlap({ salaryComputedAt: null, overlapReviewRequired: false })
    ).toBe(false)
  })

  it('blocks transitions while a safe block reason is stored', () => {
    expect(isFullAndFinalBlocked({ blockReason: null })).toBe(false)
    expect(isFullAndFinalBlocked({ blockReason: 'Company pay rule is not configured' })).toBe(true)
    expect(() =>
      assertFullAndFinalTransition(FULL_AND_FINAL_STATUS.DRAFT, FULL_AND_FINAL_STATUS.PREPARED, {
        ...READY,
        blockReason: 'Company pay rule is not configured',
      })
    ).toThrow('Full and final case is blocked: Company pay rule is not configured')
  })
})
