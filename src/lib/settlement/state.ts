import { ApiError } from '@/lib/api-auth'
import {
  FULL_AND_FINAL_STATUSES,
  FULL_AND_FINAL_STATUS,
  type FullAndFinalStatus,
} from '@/lib/constants'

/**
 * Strict forward-only state machine for full and final settlement cases:
 * DRAFT -> PREPARED -> APPROVED -> PAID
 *
 * - HR creates a DRAFT case and marks it PREPARED once the final-period salary
 *   snapshot exists.
 * - SUPER_ADMIN approves, then marks PAID.
 * - PAID is immutable.
 * - Approval and payment are blocked while an exit-month PayrollRun overlap
 *   review is still outstanding.
 */
export interface FullAndFinalTransitionContext {
  salaryComputed: boolean
  overlapReviewRequired: boolean
  overlapReviewedAt: Date | string | null
  blockReason?: string | null
}

const NEXT_STATUS: Record<FullAndFinalStatus, FullAndFinalStatus | null> = {
  [FULL_AND_FINAL_STATUS.DRAFT]: FULL_AND_FINAL_STATUS.PREPARED,
  [FULL_AND_FINAL_STATUS.PREPARED]: FULL_AND_FINAL_STATUS.APPROVED,
  [FULL_AND_FINAL_STATUS.APPROVED]: FULL_AND_FINAL_STATUS.PAID,
  [FULL_AND_FINAL_STATUS.PAID]: null,
}

export function isFullAndFinalStatus(value: string): value is FullAndFinalStatus {
  return (FULL_AND_FINAL_STATUSES as readonly string[]).includes(value)
}

/**
 * An overlap review is satisfied when no exit-month PayrollRun exists, or when
 * SUPER_ADMIN has explicitly recorded a review for the overlapping run.
 */
export function isOverlapReviewSatisfied(context: {
  overlapReviewRequired: boolean
  overlapReviewedAt: Date | string | null
}): boolean {
  return !context.overlapReviewRequired || context.overlapReviewedAt !== null
}

/**
 * The final-period salary is auto-included in settlement totals only when it was
 * computed successfully and no PayrollRun exists for the exit month. When a run
 * exists, payroll pays that month; including the amount again would double-pay
 * the same salary. Availability of the run triggers the mandatory overlap review.
 */
export function isFinalSalaryIncludedByOverlap(context: {
  salaryComputedAt: Date | string | null
  overlapReviewRequired: boolean
}): boolean {
  return context.salaryComputedAt !== null && !context.overlapReviewRequired
}

/**
 * A blocked case cannot move forward until the final-period salary is recomputed
 * successfully. The stored reason never contains monetary amounts so it stays
 * safe to show to HR.
 */
export function isFullAndFinalBlocked(context: { blockReason: string | null }): boolean {
  return context.blockReason !== null
}

export function assertFullAndFinalTransition(
  currentStatus: string,
  nextStatus: string,
  context: FullAndFinalTransitionContext
): void {
  if (!isFullAndFinalStatus(currentStatus)) {
    throw new ApiError(400, `Unknown full and final status: ${currentStatus}`)
  }
  if (currentStatus === FULL_AND_FINAL_STATUS.PAID) {
    throw new ApiError(400, 'Paid full and final cases are fully immutable')
  }
  if (currentStatus === nextStatus) {
    return
  }
  if (!isFullAndFinalStatus(nextStatus)) {
    throw new ApiError(400, `Unknown full and final status: ${nextStatus}`)
  }

  const expectedNext = NEXT_STATUS[currentStatus]
  if (nextStatus !== expectedNext) {
    throw new ApiError(
      400,
      `Invalid transition: ${currentStatus} can only move to ${expectedNext ?? 'no further status'}. Adjacent forward transitions only.`
    )
  }

  if (!context.salaryComputed) {
    throw new ApiError(
      400,
      'Final-period salary must be computed before the full and final case can advance'
    )
  }

  if (context.blockReason) {
    throw new ApiError(
      400,
      `Full and final case is blocked: ${context.blockReason}`
    )
  }

  if (
    nextStatus !== FULL_AND_FINAL_STATUS.PREPARED &&
    !isOverlapReviewSatisfied(context)
  ) {
    throw new ApiError(
      400,
      'Exit-month payroll run overlaps this settlement. SUPER_ADMIN overlap review is required before approval or payment.'
    )
  }
}
