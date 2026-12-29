import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: {
  user: { id: string }
  sessionId?: string
  sessionRecordId?: string
} | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { hashPassword } from '@/lib/password'
import {
  SESSION_ABSOLUTE_TIMEOUT_MS,
  hashSessionToken,
} from '@/lib/security/session-policy'
import {
  createUserSession,
  listActiveUserSessions,
  touchUserSessionActivity,
  validateUserSessionByToken,
} from '@/lib/security/session-service'
import { GET as sessionsGET } from '@/app/api/auth/sessions/route'
import { POST as activityPOST } from '@/app/api/auth/sessions/activity/route'
import { POST as revokePOST } from '@/app/api/auth/sessions/[id]/revoke/route'
import { POST as revokeAllPOST } from '@/app/api/auth/sessions/revoke-all/route'

const MIN = 60 * 1000
const HOUR = 60 * MIN

describe('OPT-03B.4B (OPT03-F06): Persistent server-side session lifecycle (unihr_test)', () => {
  const suffix = `opt34b_${Date.now().toString().slice(-6)}`
  const userAId = `${suffix}_ua`
  const userBId = `${suffix}_ub`
  const superAdminId = `${suffix}_sa`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const passwordHash = hashPassword('Opt34bStrongPass!1')
    await db.user.createMany({
      data: [
        { id: userAId, email: `${suffix}_a@test.local`, name: 'Session User A', role: ROLES.EMPLOYEE, isActive: true, passwordHash },
        { id: userBId, email: `${suffix}_b@test.local`, name: 'Session User B', role: ROLES.HR, isActive: true, passwordHash },
        { id: superAdminId, email: `${suffix}_sa@test.local`, name: 'Session SA', role: ROLES.SUPER_ADMIN, isActive: true, passwordHash },
      ],
    })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: { in: [userAId, userBId, superAdminId] } } })
    await db.userSession.deleteMany({ where: { userId: { in: [userAId, userBId, superAdminId] } } })
    await db.user.deleteMany({ where: { id: { in: [userAId, userBId, superAdminId] } } })
  })

  it('persists only SHA-256 token hash and coarse device label (never raw token or UA)', async () => {
    const rawUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 FingerprintSecret/999'
    const created = await createUserSession({
      userId: userAId,
      userAgent: rawUa,
      ipAddress: '127.0.0.1',
    })

    const dbRow = await db.userSession.findUnique({ where: { id: created.id } })
    expect(dbRow).not.toBeNull()
    expect(dbRow!.sessionTokenHash).toBe(hashSessionToken(created.rawToken))
    expect(dbRow!.sessionTokenHash).not.toBe(created.rawToken)
    expect(dbRow!.deviceLabel).toBe('Chrome on Windows')
    expect(JSON.stringify(dbRow)).not.toContain(created.rawToken)
    expect(JSON.stringify(dbRow)).not.toContain('FingerprintSecret')
  })

  it('read-only validation enforces 29/30/31-min idle limits and NEVER resets lastActivityAt', async () => {
    const t0 = new Date('2026-12-28T09:00:00.000Z')
    const s = await createUserSession({ userId: superAdminId, userAgent: 'Mozilla/5.0 Firefox/133.0', now: t0 })

    // Polling at +29m keeps session valid but does NOT change lastActivityAt
    const at29 = await validateUserSessionByToken(s.rawToken, superAdminId, new Date(t0.getTime() + 29 * MIN))
    expect(at29.valid).toBe(true)
    const afterPoll = await db.userSession.findUnique({ where: { id: s.id } })
    expect(afterPoll!.lastActivityAt.getTime()).toBe(t0.getTime())

    // At +30m session expires (even for SUPER_ADMIN)
    const at30 = await validateUserSessionByToken(s.rawToken, superAdminId, new Date(t0.getTime() + 30 * MIN))
    expect(at30.valid).toBe(false)
    expect(at30.status).toBe('IDLE_TIMEOUT')

    // Explicit activity at +31m cannot revive an expired session
    const revive = await touchUserSessionActivity(s.rawToken, superAdminId, new Date(t0.getTime() + 31 * MIN))
    expect(revive.ok).toBe(false)
  })

  it('explicit activity extends idle timeout but NEVER extends the 12-hour absolute cap', async () => {
    const t0 = new Date('2026-12-28T08:00:00.000Z')
    const s = await createUserSession({ userId: userAId, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/18.0', now: t0 })
    const expectedAbs = t0.getTime() + SESSION_ABSOLUTE_TIMEOUT_MS

    // Activity at +20m updates lastActivityAt, keeps absoluteExpiresAt fixed
    const touch1 = await touchUserSessionActivity(s.rawToken, userAId, new Date(t0.getTime() + 20 * MIN))
    expect(touch1.ok).toBe(true)
    expect(new Date(touch1.meta!.absoluteExpiresAt).getTime()).toBe(expectedAbs)

    // Simulate recent activity just before 12h cap
    await db.userSession.update({
      where: { id: s.id },
      data: { lastActivityAt: new Date(expectedAbs - 5 * MIN) },
    })

    // At 12h exact, session is terminated despite recent activity
    const touchAt12h = await touchUserSessionActivity(s.rawToken, userAId, new Date(expectedAbs))
    expect(touchAt12h.ok).toBe(false)
    expect(touchAt12h.status).toBe('ABSOLUTE_TIMEOUT')
  })

  it('lists active devices, denies cross-user revoke (404), revokes single device, and logs out all devices with sanitized audit events', async () => {
    const s1 = await createUserSession({ userId: userAId, userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0', ipAddress: '10.0.0.10' })
    const s2 = await createUserSession({ userId: userAId, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1', ipAddress: '10.0.0.11' })
    const sB = await createUserSession({ userId: userBId, userAgent: 'Mozilla/5.0 (Linux) Firefox/133.0', ipAddress: '10.0.0.20' })

    currentSession = { user: { id: userAId }, sessionId: s1.rawToken, sessionRecordId: s1.id }

    const listRes = await sessionsGET()
    expect(listRes.status).toBe(200)
    expect(listRes.headers.get('cache-control')).toBe('private, no-store')
    const listBody = (await listRes.json()) as {
      ok: boolean
      data: { devices: Array<{ id: string; isCurrent: boolean } & Record<string, unknown>> }
    }
    const ids = listBody.data.devices.map((d) => d.id)
    expect(ids).toContain(s1.id)
    expect(ids).toContain(s2.id)
    expect(ids).not.toContain(sB.id)
    expect(listBody.data.devices.find((d) => d.id === s1.id)?.isCurrent).toBe(true)
    expect(JSON.stringify(listBody)).not.toContain(s1.rawToken)
    expect(JSON.stringify(listBody)).not.toContain(hashSessionToken(s1.rawToken))

    // Cross-user revoke MUST return 404 and leave User B's session untouched
    const crossRes = await revokePOST(
      new Request(`http://localhost/api/auth/sessions/${sB.id}/revoke`, { method: 'POST' }),
      { params: Promise.resolve({ id: sB.id }) }
    )
    expect(crossRes.status).toBe(404)
    expect((await validateUserSessionByToken(sB.rawToken, userBId)).valid).toBe(true)

    // Revoke own other device s2
    const revRes = await revokePOST(
      new Request(`http://localhost/api/auth/sessions/${s2.id}/revoke`, { method: 'POST' }),
      { params: Promise.resolve({ id: s2.id }) }
    )
    expect(revRes.status).toBe(200)
    expect((await validateUserSessionByToken(s2.rawToken, userAId)).valid).toBe(false)

    // Explicit activity via API works while s1 is active
    const actRes = await activityPOST()
    expect(actRes.status).toBe(200)

    // Logout All Devices revokes remaining active sessions for userA only
    const revAllRes = await revokeAllPOST(
      new Request('http://localhost/api/auth/sessions/revoke-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepCurrent: false }),
      })
    )
    expect(revAllRes.status).toBe(200)
    expect((await validateUserSessionByToken(s1.rawToken, userAId)).valid).toBe(false)
    expect((await validateUserSessionByToken(sB.rawToken, userBId)).valid).toBe(true)
    expect(await listActiveUserSessions(userAId, null)).toEqual([])

    const audits = await db.auditLog.findMany({
      where: {
        userId: userAId,
        action: { in: [AUDIT_ACTIONS.SESSION_REVOKED, AUDIT_ACTIONS.SESSION_REVOKED_ALL] },
      },
    })
    expect(audits.length).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(audits)).not.toContain(s1.rawToken)
    expect(JSON.stringify(audits)).not.toContain(s2.rawToken)
  })
})
