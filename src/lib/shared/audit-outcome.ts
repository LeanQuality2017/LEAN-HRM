import type { AuditOutcome } from '@/lib/constants'
import { localToUtc } from '@/lib/shared/timezone'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const FAILURE_ACTION_SUFFIXES = [
  '_FAILURE',
  '_FAILED',
  '_ERROR',
  '_DENIED',
  '_BLOCKED',
  '_UNAUTHORIZED',
  '_FORBIDDEN',
] as const

const FAILURE_STATUS_VALUES = new Set([
  'FAILED',
  'FAILURE',
  'ERROR',
  'DENIED',
  'BLOCKED',
  'UNAUTHORIZED',
  'FORBIDDEN',
])

const FAILURE_CLEANUP_STATUS_VALUES = new Set([
  'FAILED',
  'FAILURE',
  'ERROR',
  'SKIPPED_INVALID_KEY',
])

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const probe = new Date(Date.UTC(year, month - 1, day))
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

function hasNonEmptyFailureField(meta: Record<string, unknown>): boolean {
  for (const key of ['error', 'errorMessage', 'failureReason'] as const) {
    const val = meta[key]
    if (typeof val === 'string' && val.trim().length > 0) {
      return true
    }
    if (val !== null && val !== undefined && typeof val !== 'string' && typeof val !== 'boolean') {
      return true
    }
  }
  return false
}

export function extractAuditCompanyId(
  meta?: Record<string, unknown> | null,
  explicit?: string | null
): string | null {
  if (typeof explicit === 'string' && explicit.trim().length > 0) {
    return explicit.trim()
  }
  if (meta && typeof meta.companyId === 'string' && meta.companyId.trim().length > 0) {
    return meta.companyId.trim()
  }
  return null
}

/**
 * Classifies an audit event as SUCCESS, FAILURE, or null (ambiguous/unknown).
 * Legitimate business rejection workflows (e.g., LEAVE_REJECT) remain SUCCESS
 * because the rejection action itself succeeded.
 */
export function inferAuditOutcome(
  action: string,
  meta?: Record<string, unknown> | null,
  explicit?: AuditOutcome | null
): AuditOutcome | null {
  if (explicit === 'SUCCESS' || explicit === 'FAILURE') {
    return explicit
  }

  const normalizedAction = typeof action === 'string' ? action.trim().toUpperCase() : ''

  if (meta) {
    if (meta.outcome === 'SUCCESS' || meta.outcome === 'FAILURE') {
      return meta.outcome
    }
    if (meta.outcome !== undefined && meta.outcome !== null) {
      // Unrecognized explicit outcome value must not be coerced to SUCCESS.
      return null
    }
    if (typeof meta.status === 'string' && FAILURE_STATUS_VALUES.has(meta.status.trim().toUpperCase())) {
      return 'FAILURE'
    }
    if (
      typeof meta.cleanupStatus === 'string' &&
      FAILURE_CLEANUP_STATUS_VALUES.has(meta.cleanupStatus.trim().toUpperCase())
    ) {
      return 'FAILURE'
    }
    if (meta.failed === true || meta.success === false || meta.ok === false) {
      return 'FAILURE'
    }
    if (hasNonEmptyFailureField(meta) && !normalizedAction.endsWith('_SUCCESS')) {
      return 'FAILURE'
    }
  }

  if (!normalizedAction) {
    return null
  }

  if (FAILURE_ACTION_SUFFIXES.some((suffix) => normalizedAction.endsWith(suffix))) {
    return 'FAILURE'
  }

  return 'SUCCESS'
}

export function parseAuditDateBoundary(
  value: string | null | undefined,
  bound: 'start' | 'end',
  timeZone: string = 'UTC'
): Date | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed || !ISO_DATE_RE.test(trimmed)) return null

  const [year, month, day] = trimmed.split('-').map(Number)
  if (!isValidCalendarDate(year, month, day)) return null

  const normalizedTz = timeZone.trim() || 'UTC'
  if (normalizedTz.toUpperCase() === 'UTC') {
    const suffix = bound === 'start' ? 'T00:00:00.000Z' : 'T23:59:59.999Z'
    const parsed = new Date(`${trimmed}${suffix}`)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }

  try {
    if (bound === 'start') {
      return new Date(localToUtc(year, month, day, 0, 0, normalizedTz))
    }
    // Use start of next local day minus 1ms so DST transitions remain exact.
    const nextDay = new Date(Date.UTC(year, month - 1, day + 1))
    const nextStart = new Date(
      localToUtc(
        nextDay.getUTCFullYear(),
        nextDay.getUTCMonth() + 1,
        nextDay.getUTCDate(),
        0,
        0,
        normalizedTz
      )
    )
    return new Date(nextStart.getTime() - 1)
  } catch {
    return null
  }
}

export function isAuditDateStringValid(value: string | null | undefined): boolean {
  if (!value || !value.trim()) return true
  return parseAuditDateBoundary(value, 'start') !== null
}
