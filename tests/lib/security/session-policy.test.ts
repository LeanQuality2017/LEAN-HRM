import { describe, expect, it } from 'vitest'
import {
  SESSION_ABSOLUTE_TIMEOUT_MS,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_WARNING_WINDOW_MS,
  evaluateSessionLifecycle,
  generateSessionToken,
  hashSessionToken,
  parseDeviceInfo,
} from '@/lib/security/session-policy'

const MIN = 60 * 1000
const HOUR = 60 * MIN

describe('OPT-03B.4B (OPT03-F06): session-policy pure deterministic tests', () => {
  const loginAt = new Date('2026-12-28T08:00:00.000Z')
  const absExpiresAt = new Date(loginAt.getTime() + SESSION_ABSOLUTE_TIMEOUT_MS)

  it('enforces exact 30-minute inactivity boundaries (29m, 28m warning, 30m, 31m)', () => {
    const base = { createdAt: loginAt, lastActivityAt: loginAt, absoluteExpiresAt: absExpiresAt, revokedAt: null }

    const at27m = evaluateSessionLifecycle(base, new Date(loginAt.getTime() + 27 * MIN))
    expect(at27m.active).toBe(true)
    expect(at27m.warningActive).toBe(false)
    expect(at27m.remainingIdleMs).toBe(3 * MIN)

    const at28m = evaluateSessionLifecycle(base, new Date(loginAt.getTime() + 28 * MIN))
    expect(at28m.active).toBe(true)
    expect(at28m.warningActive).toBe(true)
    expect(at28m.remainingIdleMs).toBe(SESSION_WARNING_WINDOW_MS)

    const at29m = evaluateSessionLifecycle(base, new Date(loginAt.getTime() + 29 * MIN))
    expect(at29m.active).toBe(true)
    expect(at29m.warningActive).toBe(true)
    expect(at29m.remainingIdleMs).toBe(1 * MIN)

    const at30m = evaluateSessionLifecycle(base, new Date(loginAt.getTime() + 30 * MIN))
    expect(at30m.active).toBe(false)
    expect(at30m.status).toBe('IDLE_TIMEOUT')

    const at31m = evaluateSessionLifecycle(base, new Date(loginAt.getTime() + 31 * MIN))
    expect(at31m.active).toBe(false)
    expect(at31m.status).toBe('IDLE_TIMEOUT')
  })

  it('enforces exact 12-hour absolute lifetime even with recent activity', () => {
    const recentActivity = new Date(loginAt.getTime() + 11 * HOUR + 55 * MIN)
    const base = {
      createdAt: loginAt,
      lastActivityAt: recentActivity,
      absoluteExpiresAt: absExpiresAt,
      revokedAt: null,
    }

    const at11h59m = evaluateSessionLifecycle(base, new Date(loginAt.getTime() + 11 * HOUR + 59 * MIN))
    expect(at11h59m.active).toBe(true)
    expect(at11h59m.warningActive).toBe(true)
    expect(at11h59m.remainingAbsoluteMs).toBe(1 * MIN)
    expect(at11h59m.effectiveExpiresAt.getTime()).toBe(absExpiresAt.getTime())

    const at12h = evaluateSessionLifecycle(base, new Date(loginAt.getTime() + 12 * HOUR))
    expect(at12h.active).toBe(false)
    expect(at12h.status).toBe('ABSOLUTE_TIMEOUT')

    const at12h01m = evaluateSessionLifecycle(base, new Date(loginAt.getTime() + 12 * HOUR + 1 * MIN))
    expect(at12h01m.active).toBe(false)
    expect(at12h01m.status).toBe('ABSOLUTE_TIMEOUT')
  })

  it('marks revoked sessions inactive immediately regardless of remaining time', () => {
    const res = evaluateSessionLifecycle(
      {
        createdAt: loginAt,
        lastActivityAt: loginAt,
        absoluteExpiresAt: absExpiresAt,
        revokedAt: new Date(loginAt.getTime() + 1 * MIN),
      },
      new Date(loginAt.getTime() + 2 * MIN)
    )
    expect(res.active).toBe(false)
    expect(res.status).toBe('REVOKED')
  })

  it('generates opaque tokens and hashes them deterministically with SHA-256 hex', () => {
    const t1 = generateSessionToken()
    const t2 = generateSessionToken()
    expect(t1).not.toBe(t2)
    expect(t1.length).toBeGreaterThanOrEqual(40)
    const h1 = hashSessionToken(t1)
    expect(h1).toMatch(/^[a-f0-9]{64}$/)
    expect(h1).toBe(hashSessionToken(t1))
    expect(h1).not.toBe(t1)
    expect(SESSION_IDLE_TIMEOUT_MS).toBe(30 * MIN)
    expect(SESSION_ABSOLUTE_TIMEOUT_MS).toBe(12 * HOUR)
  })

  it('parses coarse device labels without returning raw user-agent strings', () => {
    expect(parseDeviceInfo('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36')).toEqual({
      deviceLabel: 'Chrome on Windows',
      browserName: 'Chrome',
      osName: 'Windows',
      deviceType: 'desktop',
    })
    expect(parseDeviceInfo('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1')).toEqual({
      deviceLabel: 'Safari on iOS',
      browserName: 'Safari',
      osName: 'iOS',
      deviceType: 'mobile',
    })
    expect(parseDeviceInfo('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Edg/131.0')).toEqual({
      deviceLabel: 'Edge on Windows',
      browserName: 'Edge',
      osName: 'Windows',
      deviceType: 'desktop',
    })
    expect(parseDeviceInfo(null)).toEqual({
      deviceLabel: 'Unknown device',
      browserName: 'Unknown browser',
      osName: 'Unknown OS',
      deviceType: 'unknown',
    })
  })
})
