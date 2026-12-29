import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { COMPANY_MAIL_STATUS } from '@/lib/constants'
import { isCompanyMailEnabled } from '@/lib/feature-gates'
import { sanitizeProviderError } from '@/lib/company-mail/zoho'
import { syncCompanyMailAccount } from '@/lib/company-mail/sync'
import {
  COMPANY_MAIL_SYNC_LOCK_TTL_MS,
  getCompanyMailBackgroundBatchSize,
  getCompanyMailSyncIntervalMs,
  isCompanyMailBackgroundSyncEnabled,
} from '@/lib/company-mail/sync-schedule'

export interface BackgroundSyncResult {
  due: number
  attempted: number
  succeeded: number
  failed: number
  skippedLocked: number
}

const globalForCompanyMailSync = globalThis as unknown as {
  __companyMailBackgroundTimer?: ReturnType<typeof setInterval>
  __companyMailBackgroundRunning?: boolean
}

/**
 * Runs one bounded pass over due CONNECTED mailboxes. Each mailbox sync
 * acquires its own database lease in syncCompanyMailAccount, so overlapping
 * timers or an in-flight manual Sync Now cannot double-sync a mailbox.
 */
export async function runDueCompanyMailSyncs(options?: {
  now?: Date
  intervalMs?: number
  limit?: number
  accountIds?: string[]
}): Promise<BackgroundSyncResult> {
  if (!isCompanyMailEnabled()) {
    return {
      due: 0,
      attempted: 0,
      succeeded: 0,
      failed: 0,
      skippedLocked: 0,
    }
  }

  const now = options?.now ?? new Date()
  const intervalMs = options?.intervalMs ?? getCompanyMailSyncIntervalMs()
  const limit = options?.limit ?? getCompanyMailBackgroundBatchSize()
  const dueBefore = new Date(now.getTime() - intervalMs)
  const staleBefore = new Date(now.getTime() - COMPANY_MAIL_SYNC_LOCK_TTL_MS)

  const dueAccounts = await db.companyMailAccount.findMany({
    where: {
      status: COMPANY_MAIL_STATUS.CONNECTED,
      ...(options?.accountIds
        ? { id: { in: options.accountIds } }
        : {}),
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lte: dueBefore } }],
      AND: [
        {
          OR: [
            { syncLockToken: null },
            { syncLockedAt: null },
            { syncLockedAt: { lt: staleBefore } },
          ],
        },
      ],
    },
    select: { id: true, userId: true },
    orderBy: [{ lastSyncedAt: 'asc' }, { id: 'asc' }],
    take: limit,
  })

  const result: BackgroundSyncResult = {
    due: dueAccounts.length,
    attempted: 0,
    succeeded: 0,
    failed: 0,
    skippedLocked: 0,
  }

  // Sequential to keep provider API usage bounded within Zoho rate limits.
  for (const account of dueAccounts) {
    result.attempted += 1
    try {
      await syncCompanyMailAccount(account.id, account.userId, { trigger: 'background' })
      result.succeeded += 1
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        result.skippedLocked += 1
        continue
      }
      result.failed += 1
      if (
        err instanceof ApiError &&
        (err.details?.reauthRequired || err.details?.domainPolicyBlocked)
      ) {
        continue
      }
      console.error(
        `[Company Mail] Background sync failed for ${account.id}: ${sanitizeProviderError(err)}`
      )
    }
  }

  return result
}

export function startCompanyMailBackgroundSync(): void {
  if (!isCompanyMailBackgroundSyncEnabled()) return
  if (process.env.NODE_ENV === 'test') return
  if (globalForCompanyMailSync.__companyMailBackgroundTimer) return

  const intervalMs = getCompanyMailSyncIntervalMs()
  const timer = setInterval(() => {
    if (globalForCompanyMailSync.__companyMailBackgroundRunning) return
    globalForCompanyMailSync.__companyMailBackgroundRunning = true
    runDueCompanyMailSyncs()
      .catch((err) => {
        console.error(
          `[Company Mail] Background refresh pass failed: ${sanitizeProviderError(err)}`
        )
      })
      .finally(() => {
        globalForCompanyMailSync.__companyMailBackgroundRunning = false
      })
  }, intervalMs)
  timer.unref?.()
  globalForCompanyMailSync.__companyMailBackgroundTimer = timer
}

export function stopCompanyMailBackgroundSync(): void {
  if (globalForCompanyMailSync.__companyMailBackgroundTimer) {
    clearInterval(globalForCompanyMailSync.__companyMailBackgroundTimer)
    globalForCompanyMailSync.__companyMailBackgroundTimer = undefined
  }
  globalForCompanyMailSync.__companyMailBackgroundRunning = false
}
