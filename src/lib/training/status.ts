import { TRAINING_STATUS } from '@/lib/constants'

export type DerivedComplianceState =
  | 'OVERDUE'
  | 'EXPIRED'
  | 'EXPIRING_SOON'
  | 'COMPLIANT'
  | 'WAIVED'
  | 'PENDING'

export interface TrainingDateInput {
  status: string
  dueDate: Date | string | null
  expiresAt: Date | string | null
}

function toDate(value: Date | string | null): Date | null {
  if (!value) return null
  return value instanceof Date ? value : new Date(value)
}

/**
 * Pure date-derived compliance state.
 * EXPIRED / OVERDUE / EXPIRING_SOON are never stored in the database;
 * they are derived from `status`, `dueDate`, and `expiresAt`.
 */
export function deriveTrainingComplianceState(
  record: TrainingDateInput,
  now: Date = new Date(),
  expiringWindowDays: number = 30
): DerivedComplianceState {
  if (record.status === TRAINING_STATUS.WAIVED) {
    return 'WAIVED'
  }

  if (record.status === TRAINING_STATUS.COMPLETED) {
    const expiresAt = toDate(record.expiresAt)
    if (expiresAt) {
      if (expiresAt.getTime() < now.getTime()) {
        return 'EXPIRED'
      }
      const horizonMs = now.getTime() + expiringWindowDays * 24 * 60 * 60 * 1000
      if (expiresAt.getTime() <= horizonMs) {
        return 'EXPIRING_SOON'
      }
    }
    return 'COMPLIANT'
  }

  const dueDate = toDate(record.dueDate)
  if (dueDate && dueDate.getTime() < now.getTime()) {
    return 'OVERDUE'
  }

  return 'PENDING'
}
