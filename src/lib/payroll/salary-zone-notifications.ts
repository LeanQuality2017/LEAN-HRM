import { db } from '@/lib/db'
import { DEFAULT_TIMEZONE, startOfZonedDay } from '@/lib/shared/timezone'

export const SALARY_EFFECTIVE_NOTIFICATION_TITLE = 'Salary Structure Updated'
export const SALARY_EFFECTIVE_NOTIFICATION_MESSAGE =
  'Your revised salary structure is now available.'
export const SALARY_EFFECTIVE_NOTIFICATION_LINK = '/salary-zone'

export interface EffectiveSalaryNotificationCandidate {
  structureId: string
  employeeId: string
  userId: string
  companyId: string | null
  effectiveFrom: Date
  timeZone: string
}

/**
 * Pure eligibility check: returns true only when effectiveFrom is on or before
 * the company's current zoned business date. Never notifies before effective date.
 */
export function isSalaryRevisionEffectiveForNotification(
  effectiveFrom: Date,
  timeZone: string = DEFAULT_TIMEZONE,
  instant: Date = new Date()
): boolean {
  const businessDate = startOfZonedDay(instant, timeZone)
  return effectiveFrom.getTime() <= businessDate.getTime()
}

/**
 * Idempotent notification emitter for an already-effective approved salary revision.
 *
 * PRIVACY GUARANTEE:
 * - Never includes salary amounts or percentage changes in title/message/link.
 * - Never notifies before effectiveFrom in the company's timezone.
 *
 * LIMITATION (deferred infrastructure):
 * - This codebase currently has NO background cron/scheduler and the Notification model
 *   has no unique event-key column (and schema migrations are out of scope in Phase 08B.4D.4C).
 * - Deduplication here uses a transactional existence check against (userId, title, message, link, createdAt >= effectiveFrom)
 *   for callers/tests. Automated daily scheduling and DB-level unique event keys remain deferred.
 */
export async function emitEffectiveSalaryNotification(
  candidate: EffectiveSalaryNotificationCandidate,
  instant: Date = new Date()
): Promise<{ created: boolean; reason: 'NOT_EFFECTIVE_YET' | 'DUPLICATE' | 'CREATED' }> {
  if (
    !isSalaryRevisionEffectiveForNotification(
      candidate.effectiveFrom,
      candidate.timeZone,
      instant
    )
  ) {
    return { created: false, reason: 'NOT_EFFECTIVE_YET' }
  }

  return db.$transaction(async (tx) => {
    const existing = await tx.notification.findFirst({
      where: {
        userId: candidate.userId,
        title: SALARY_EFFECTIVE_NOTIFICATION_TITLE,
        message: SALARY_EFFECTIVE_NOTIFICATION_MESSAGE,
        link: SALARY_EFFECTIVE_NOTIFICATION_LINK,
        createdAt: { gte: candidate.effectiveFrom },
      },
      select: { id: true },
    })

    if (existing) {
      return { created: false, reason: 'DUPLICATE' as const }
    }

    await tx.notification.create({
      data: {
        userId: candidate.userId,
        title: SALARY_EFFECTIVE_NOTIFICATION_TITLE,
        message: SALARY_EFFECTIVE_NOTIFICATION_MESSAGE,
        link: SALARY_EFFECTIVE_NOTIFICATION_LINK,
        isRead: false,
      },
    })

    return { created: true, reason: 'CREATED' as const }
  })
}
