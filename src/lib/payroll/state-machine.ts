import { ApiError } from '@/lib/api-auth'
import { PAYROLL_STATUS } from '@/lib/constants'

/**
 * Validates strict adjacent state transitions:
 * DRAFT -> LOCKED -> PROCESSED -> PAID
 * - Cannot skip states (e.g. DRAFT -> PROCESSED is forbidden).
 * - Cannot reverse states (e.g. LOCKED -> DRAFT is forbidden).
 * - PAID is completely immutable.
 */
export function validateAdjacentStatusTransition(currentStatus: string, nextStatus: string): void {
  if (currentStatus === PAYROLL_STATUS.PAID) {
    throw new ApiError(400, 'Paid payroll records are fully immutable')
  }
  if (currentStatus === nextStatus) {
    return
  }

  const validTransitions: Record<string, string> = {
    [PAYROLL_STATUS.DRAFT]: PAYROLL_STATUS.LOCKED,
    [PAYROLL_STATUS.LOCKED]: PAYROLL_STATUS.PROCESSED,
    [PAYROLL_STATUS.PROCESSED]: PAYROLL_STATUS.PAID,
  }

  const expectedNext = validTransitions[currentStatus]
  if (nextStatus !== expectedNext) {
    throw new ApiError(
      400,
      `Invalid transition: ${currentStatus} can only move to ${expectedNext}. Adjacent forward transitions only.`
    )
  }
}
