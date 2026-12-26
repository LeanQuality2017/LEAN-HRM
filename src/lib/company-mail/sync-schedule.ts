import { isCompanyMailEnabled } from '@/lib/feature-gates'

export const DEFAULT_COMPANY_MAIL_SYNC_INTERVAL_MS = 5 * 60 * 1000
// Background refresh is deliberately floored at five minutes to respect Zoho
// Mail API rate limits. Manual Sync Now remains user-initiated.
export const MIN_COMPANY_MAIL_SYNC_INTERVAL_MS = 5 * 60 * 1000
export const MAX_COMPANY_MAIL_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000
export const COMPANY_MAIL_SYNC_LOCK_TTL_MS = 10 * 60 * 1000

export const DEFAULT_COMPANY_MAIL_BACKGROUND_BATCH_SIZE = 10
export const MAX_COMPANY_MAIL_BACKGROUND_BATCH_SIZE = 50

export function parseCompanyMailSyncIntervalMs(raw: string | undefined): number {
  const value = raw?.trim()
  if (!value || !/^\d+$/.test(value)) {
    return DEFAULT_COMPANY_MAIL_SYNC_INTERVAL_MS
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return DEFAULT_COMPANY_MAIL_SYNC_INTERVAL_MS
  }
  return Math.min(
    MAX_COMPANY_MAIL_SYNC_INTERVAL_MS,
    Math.max(MIN_COMPANY_MAIL_SYNC_INTERVAL_MS, parsed)
  )
}

export function getCompanyMailSyncIntervalMs(): number {
  return parseCompanyMailSyncIntervalMs(process.env.COMPANY_MAIL_SYNC_INTERVAL_MS)
}

export function parseCompanyMailBackgroundBatchSize(raw: string | undefined): number {
  const value = raw?.trim()
  if (!value || !/^\d+$/.test(value)) {
    return DEFAULT_COMPANY_MAIL_BACKGROUND_BATCH_SIZE
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return DEFAULT_COMPANY_MAIL_BACKGROUND_BATCH_SIZE
  }
  return Math.min(MAX_COMPANY_MAIL_BACKGROUND_BATCH_SIZE, parsed)
}

export function getCompanyMailBackgroundBatchSize(): number {
  return parseCompanyMailBackgroundBatchSize(process.env.COMPANY_MAIL_BACKGROUND_SYNC_BATCH_SIZE)
}

export function isCompanyMailBackgroundSyncEnabled(): boolean {
  if (!isCompanyMailEnabled()) return false
  const raw = process.env.COMPANY_MAIL_BACKGROUND_SYNC
  if (raw === undefined || raw.trim() === '') return true
  return ['true', '1', 'yes', 'on'].includes(raw.trim().toLowerCase())
}
