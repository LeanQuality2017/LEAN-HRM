import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_COMPANY_MAIL_BACKGROUND_BATCH_SIZE,
  DEFAULT_COMPANY_MAIL_SYNC_INTERVAL_MS,
  MAX_COMPANY_MAIL_BACKGROUND_BATCH_SIZE,
  MAX_COMPANY_MAIL_SYNC_INTERVAL_MS,
  MIN_COMPANY_MAIL_SYNC_INTERVAL_MS,
  getCompanyMailBackgroundBatchSize,
  getCompanyMailSyncIntervalMs,
  isCompanyMailBackgroundSyncEnabled,
  parseCompanyMailBackgroundBatchSize,
  parseCompanyMailSyncIntervalMs,
} from '@/lib/company-mail/sync-schedule'

const originalEnv = { ...process.env }

afterEach(() => {
  process.env = { ...originalEnv }
})

describe('company-mail sync schedule', () => {
  it('defaults to five-minute refresh and floors lower intervals at five minutes', () => {
    expect(DEFAULT_COMPANY_MAIL_SYNC_INTERVAL_MS).toBe(300_000)
    expect(MIN_COMPANY_MAIL_SYNC_INTERVAL_MS).toBe(300_000)
    expect(parseCompanyMailSyncIntervalMs(undefined)).toBe(300_000)
    expect(parseCompanyMailSyncIntervalMs('')).toBe(300_000)
    expect(parseCompanyMailSyncIntervalMs('not-a-number')).toBe(300_000)
    expect(parseCompanyMailSyncIntervalMs('0')).toBe(300_000)
    expect(parseCompanyMailSyncIntervalMs('60000')).toBe(300_000)
    expect(parseCompanyMailSyncIntervalMs('299999')).toBe(300_000)
    expect(parseCompanyMailSyncIntervalMs('300000')).toBe(300_000)
    expect(parseCompanyMailSyncIntervalMs('600000')).toBe(600_000)
    expect(parseCompanyMailSyncIntervalMs(String(MAX_COMPANY_MAIL_SYNC_INTERVAL_MS + 1))).toBe(
      MAX_COMPANY_MAIL_SYNC_INTERVAL_MS
    )
  })

  it('reads the configured interval and clamps invalid values', () => {
    process.env.COMPANY_MAIL_SYNC_INTERVAL_MS = '450000'
    expect(getCompanyMailSyncIntervalMs()).toBe(450_000)

    process.env.COMPANY_MAIL_SYNC_INTERVAL_MS = '1000'
    expect(getCompanyMailSyncIntervalMs()).toBe(300_000)

    delete process.env.COMPANY_MAIL_SYNC_INTERVAL_MS
    expect(getCompanyMailSyncIntervalMs()).toBe(300_000)
  })

  it('bounds background batch size between default and hard cap', () => {
    expect(DEFAULT_COMPANY_MAIL_BACKGROUND_BATCH_SIZE).toBe(10)
    expect(parseCompanyMailBackgroundBatchSize(undefined)).toBe(10)
    expect(parseCompanyMailBackgroundBatchSize('invalid')).toBe(10)
    expect(parseCompanyMailBackgroundBatchSize('0')).toBe(10)
    expect(parseCompanyMailBackgroundBatchSize('25')).toBe(25)
    expect(
      parseCompanyMailBackgroundBatchSize(String(MAX_COMPANY_MAIL_BACKGROUND_BATCH_SIZE + 100))
    ).toBe(MAX_COMPANY_MAIL_BACKGROUND_BATCH_SIZE)

    process.env.COMPANY_MAIL_BACKGROUND_SYNC_BATCH_SIZE = '15'
    expect(getCompanyMailBackgroundBatchSize()).toBe(15)
  })

  it('enables background refresh only when Company Mail is enabled and not explicitly disabled', () => {
    delete process.env.ENABLE_COMPANY_MAIL
    delete process.env.COMPANY_MAIL_BACKGROUND_SYNC
    expect(isCompanyMailBackgroundSyncEnabled()).toBe(false)

    process.env.ENABLE_COMPANY_MAIL = 'true'
    expect(isCompanyMailBackgroundSyncEnabled()).toBe(true)

    process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'false'
    expect(isCompanyMailBackgroundSyncEnabled()).toBe(false)

    process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'off'
    expect(isCompanyMailBackgroundSyncEnabled()).toBe(false)

    process.env.COMPANY_MAIL_BACKGROUND_SYNC = 'true'
    expect(isCompanyMailBackgroundSyncEnabled()).toBe(true)
  })
})
