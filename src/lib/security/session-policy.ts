import crypto from 'node:crypto'

/**
 * Owner-approved session lifecycle policy (OPT03-F06, 2026-12-28).
 * Pure module — zero database imports, deterministic with injected `now`.
 *
 * - 30-minute inactivity expiration (all roles, including SUPER_ADMIN)
 * - 12-hour absolute session lifetime (never extended by Continue Session or activity)
 * - 2-minute client expiry warning window
 */

export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000
export const SESSION_ABSOLUTE_TIMEOUT_MS = 12 * 60 * 60 * 1000
export const SESSION_ABSOLUTE_TIMEOUT_SECONDS = Math.floor(SESSION_ABSOLUTE_TIMEOUT_MS / 1000)
export const SESSION_WARNING_WINDOW_MS = 2 * 60 * 1000
export const SESSION_ACTIVITY_THROTTLE_MS = 60 * 1000

export type SessionRevocationReason =
  | 'USER_LOGOUT'
  | 'USER_REVOKE_DEVICE'
  | 'LOGOUT_ALL'
  | 'PASSWORD_CHANGE'
  | 'ADMIN_DISABLE'
  | 'MFA_ROTATE'
  | 'IDLE_TIMEOUT'
  | 'ABSOLUTE_TIMEOUT'

export interface SessionLifecycleInput {
  createdAt: Date
  lastActivityAt: Date
  absoluteExpiresAt: Date
  revokedAt: Date | null
}

export type SessionLifecycleStatus =
  | 'ACTIVE'
  | 'REVOKED'
  | 'IDLE_TIMEOUT'
  | 'ABSOLUTE_TIMEOUT'

export interface SessionLifecycleEvaluation {
  active: boolean
  status: SessionLifecycleStatus
  idleExpiresAt: Date
  absoluteExpiresAt: Date
  effectiveExpiresAt: Date
  remainingIdleMs: number
  remainingAbsoluteMs: number
  effectiveRemainingMs: number
  warningActive: boolean
  canExtendIdle: boolean
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex')
}

export function evaluateSessionLifecycle(
  session: SessionLifecycleInput,
  now: Date = new Date()
): SessionLifecycleEvaluation {
  const nowMs = now.getTime()
  const idleExpiresMs = session.lastActivityAt.getTime() + SESSION_IDLE_TIMEOUT_MS
  const absoluteExpiresMs = session.absoluteExpiresAt.getTime()
  const effectiveExpiresMs = Math.min(idleExpiresMs, absoluteExpiresMs)

  const remainingIdleMs = Math.max(0, idleExpiresMs - nowMs)
  const remainingAbsoluteMs = Math.max(0, absoluteExpiresMs - nowMs)
  const effectiveRemainingMs = Math.max(0, effectiveExpiresMs - nowMs)

  let status: SessionLifecycleStatus = 'ACTIVE'
  if (session.revokedAt !== null) {
    status = 'REVOKED'
  } else if (nowMs >= absoluteExpiresMs) {
    status = 'ABSOLUTE_TIMEOUT'
  } else if (nowMs >= idleExpiresMs) {
    status = 'IDLE_TIMEOUT'
  }

  const active = status === 'ACTIVE'
  const warningActive = active && effectiveRemainingMs <= SESSION_WARNING_WINDOW_MS
  // Continue Session may only reset inactivity when meaningful time remains before the absolute cap.
  const canExtendIdle = active && remainingAbsoluteMs > 0

  return {
    active,
    status,
    idleExpiresAt: new Date(idleExpiresMs),
    absoluteExpiresAt: new Date(absoluteExpiresMs),
    effectiveExpiresAt: new Date(effectiveExpiresMs),
    remainingIdleMs,
    remainingAbsoluteMs,
    effectiveRemainingMs,
    warningActive,
    canExtendIdle,
  }
}

export interface ParsedDeviceInfo {
  deviceLabel: string
  browserName: string
  osName: string
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown'
}

/**
 * Parses coarse, human-readable browser/OS labels from a User-Agent header.
 * Never returns or persists the raw User-Agent string or any fingerprint.
 */
export function parseDeviceInfo(userAgent: string | null | undefined): ParsedDeviceInfo {
  if (!userAgent || typeof userAgent !== 'string') {
    return {
      deviceLabel: 'Unknown device',
      browserName: 'Unknown browser',
      osName: 'Unknown OS',
      deviceType: 'unknown',
    }
  }

  const ua = userAgent.slice(0, 512)

  let browserName = 'Browser'
  if (/Edg\//i.test(ua)) browserName = 'Edge'
  else if (/OPR\/|Opera/i.test(ua)) browserName = 'Opera'
  else if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) browserName = 'Chrome'
  else if (/Firefox\//i.test(ua)) browserName = 'Firefox'
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browserName = 'Safari'
  else if (/Chromium\//i.test(ua)) browserName = 'Chromium'

  let osName = 'Unknown OS'
  if (/Windows NT/i.test(ua)) osName = 'Windows'
  else if (/iPhone/i.test(ua)) osName = 'iOS'
  else if (/iPad/i.test(ua)) osName = 'iPadOS'
  else if (/Android/i.test(ua)) osName = 'Android'
  else if (/Mac OS X|Macintosh/i.test(ua)) osName = 'macOS'
  else if (/CrOS/i.test(ua)) osName = 'ChromeOS'
  else if (/Linux/i.test(ua)) osName = 'Linux'

  let deviceType: ParsedDeviceInfo['deviceType'] = 'desktop'
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = 'tablet'
  } else if (/iPhone|Mobile|Android/i.test(ua)) {
    deviceType = 'mobile'
  } else if (osName === 'Unknown OS' && browserName === 'Browser') {
    deviceType = 'unknown'
  }

  const deviceLabel =
    osName === 'Unknown OS' ? browserName : `${browserName} on ${osName}`

  return { deviceLabel, browserName, osName, deviceType }
}

export function extractHeaderValue(reqOrHeaders: unknown, name: string): string | null {
  if (!reqOrHeaders || typeof reqOrHeaders !== 'object') return null
  const lower = name.toLowerCase()
  const candidate = reqOrHeaders as Record<string, unknown>
  const headers =
    'headers' in candidate && candidate.headers && typeof candidate.headers === 'object'
      ? (candidate.headers as Record<string, unknown>)
      : candidate

  if (typeof (headers as { get?: (k: string) => string | null }).get === 'function') {
    const val = (headers as { get: (k: string) => string | null }).get(lower)
    return typeof val === 'string' && val.trim() ? val.trim() : null
  }
  const direct = headers[lower] ?? headers[name]
  if (typeof direct === 'string' && direct.trim()) return direct.trim()
  if (Array.isArray(direct) && typeof direct[0] === 'string' && direct[0].trim()) {
    return direct[0].trim()
  }
  return null
}
