import { db } from '@/lib/db'
import { normalizeIpAddress } from '@/lib/security/network-access'
import {
  SESSION_ABSOLUTE_TIMEOUT_MS,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_WARNING_WINDOW_MS,
  evaluateSessionLifecycle,
  generateSessionToken,
  hashSessionToken,
  parseDeviceInfo,
  type SessionLifecycleStatus,
  type SessionRevocationReason,
} from '@/lib/security/session-policy'

export interface SessionMetaPayload {
  sessionId: string
  createdAt: string
  lastActivityAt: string
  idleExpiresAt: string
  absoluteExpiresAt: string
  warningWindowMs: number
  serverNow: string
  canExtendIdle: boolean
}

export interface ActiveSessionDeviceItem {
  id: string
  deviceLabel: string
  browserName: string | null
  osName: string | null
  deviceType: string | null
  ipAddress: string | null
  createdAt: string
  lastActivityAt: string
  idleExpiresAt: string
  absoluteExpiresAt: string
  isCurrent: boolean
}

export async function createUserSession(input: {
  userId: string
  userAgent?: string | null
  ipAddress?: string | null
  now?: Date
}): Promise<{
  id: string
  rawToken: string
  createdAt: Date
  lastActivityAt: Date
  absoluteExpiresAt: Date
}> {
  const now = input.now ?? new Date()
  const rawToken = generateSessionToken()
  const sessionTokenHash = hashSessionToken(rawToken)
  const device = parseDeviceInfo(input.userAgent)
  const normalizedIp = normalizeIpAddress(input.ipAddress)
  const absoluteExpiresAt = new Date(now.getTime() + SESSION_ABSOLUTE_TIMEOUT_MS)

  const created = await db.userSession.create({
    data: {
      userId: input.userId,
      sessionTokenHash,
      deviceLabel: device.deviceLabel,
      browserName: device.browserName,
      osName: device.osName,
      deviceType: device.deviceType,
      ipAddress: normalizedIp,
      createdAt: now,
      lastActivityAt: now,
      absoluteExpiresAt,
    },
    select: {
      id: true,
      createdAt: true,
      lastActivityAt: true,
      absoluteExpiresAt: true,
    },
  })

  return {
    id: created.id,
    rawToken,
    createdAt: created.createdAt,
    lastActivityAt: created.lastActivityAt,
    absoluteExpiresAt: created.absoluteExpiresAt,
  }
}

export function buildSessionMetaPayload(
  session: {
    id: string
    createdAt: Date
    lastActivityAt: Date
    absoluteExpiresAt: Date
    revokedAt: Date | null
  },
  now: Date = new Date()
): SessionMetaPayload {
  const evaluation = evaluateSessionLifecycle(session, now)
  return {
    sessionId: session.id,
    createdAt: session.createdAt.toISOString(),
    lastActivityAt: session.lastActivityAt.toISOString(),
    idleExpiresAt: evaluation.idleExpiresAt.toISOString(),
    absoluteExpiresAt: evaluation.absoluteExpiresAt.toISOString(),
    warningWindowMs: SESSION_WARNING_WINDOW_MS,
    serverNow: now.toISOString(),
    canExtendIdle: evaluation.canExtendIdle,
  }
}

/**
 * Read-only validation of a session token.
 * NEVER updates `lastActivityAt` so background polling and automatic session refreshes
 * cannot extend the 30-minute inactivity window.
 */
export async function validateUserSessionByToken(
  rawToken: string | null | undefined,
  userId: string,
  now: Date = new Date()
): Promise<{
  valid: boolean
  status: SessionLifecycleStatus | 'MISSING'
  meta: SessionMetaPayload | null
  sessionRecordId: string | null
}> {
  if (!rawToken || typeof rawToken !== 'string') {
    return { valid: false, status: 'MISSING', meta: null, sessionRecordId: null }
  }

  const sessionTokenHash = hashSessionToken(rawToken)
  const row = await db.userSession.findUnique({
    where: { sessionTokenHash },
    select: {
      id: true,
      userId: true,
      createdAt: true,
      lastActivityAt: true,
      absoluteExpiresAt: true,
      revokedAt: true,
    },
  })

  if (!row || row.userId !== userId) {
    return { valid: false, status: 'MISSING', meta: null, sessionRecordId: null }
  }

  const evaluation = evaluateSessionLifecycle(row, now)
  if (!evaluation.active) {
    // Best-effort soft-mark expiration reason once without deleting the row
    if (row.revokedAt === null && (evaluation.status === 'IDLE_TIMEOUT' || evaluation.status === 'ABSOLUTE_TIMEOUT')) {
      await db.userSession
        .updateMany({
          where: { id: row.id, userId, revokedAt: null },
          data: { revokedAt: now, revokedReason: evaluation.status },
        })
        .catch(() => {})
    }
    return { valid: false, status: evaluation.status, meta: null, sessionRecordId: row.id }
  }

  return {
    valid: true,
    status: 'ACTIVE',
    meta: buildSessionMetaPayload(row, now),
    sessionRecordId: row.id,
  }
}

/**
 * Records explicit user activity or "Continue Session" confirmation.
 * Fails closed if the session is revoked, idle-expired, or past its 12-hour absolute cap.
 * NEVER extends `absoluteExpiresAt`.
 */
export async function touchUserSessionActivity(
  rawToken: string | null | undefined,
  userId: string,
  now: Date = new Date()
): Promise<{
  ok: boolean
  status: SessionLifecycleStatus | 'MISSING'
  meta: SessionMetaPayload | null
}> {
  if (!rawToken || typeof rawToken !== 'string') {
    return { ok: false, status: 'MISSING', meta: null }
  }

  const sessionTokenHash = hashSessionToken(rawToken)
  const idleCutoff = new Date(now.getTime() - SESSION_IDLE_TIMEOUT_MS)

  const updated = await db.userSession.updateMany({
    where: {
      sessionTokenHash,
      userId,
      revokedAt: null,
      absoluteExpiresAt: { gt: now },
      lastActivityAt: { gt: idleCutoff },
    },
    data: {
      lastActivityAt: now,
    },
  })

  if (updated.count === 0) {
    const check = await validateUserSessionByToken(rawToken, userId, now)
    return { ok: false, status: check.status, meta: null }
  }

  const row = await db.userSession.findUnique({
    where: { sessionTokenHash },
    select: {
      id: true,
      userId: true,
      createdAt: true,
      lastActivityAt: true,
      absoluteExpiresAt: true,
      revokedAt: true,
    },
  })

  if (!row || row.userId !== userId) {
    return { ok: false, status: 'MISSING', meta: null }
  }

  return {
    ok: true,
    status: 'ACTIVE',
    meta: buildSessionMetaPayload(row, now),
  }
}

export async function listActiveUserSessions(
  userId: string,
  currentRawToken: string | null | undefined,
  now: Date = new Date()
): Promise<ActiveSessionDeviceItem[]> {
  const idleCutoff = new Date(now.getTime() - SESSION_IDLE_TIMEOUT_MS)
  const currentHash = currentRawToken ? hashSessionToken(currentRawToken) : null

  const rows = await db.userSession.findMany({
    where: {
      userId,
      revokedAt: null,
      absoluteExpiresAt: { gt: now },
      lastActivityAt: { gt: idleCutoff },
    },
    orderBy: [{ lastActivityAt: 'desc' }, { createdAt: 'desc' }],
    select: {
      id: true,
      sessionTokenHash: true,
      deviceLabel: true,
      browserName: true,
      osName: true,
      deviceType: true,
      ipAddress: true,
      createdAt: true,
      lastActivityAt: true,
      absoluteExpiresAt: true,
      revokedAt: true,
    },
  })

  return rows.map((row) => {
    const evaluation = evaluateSessionLifecycle(row, now)
    return {
      id: row.id,
      deviceLabel: row.deviceLabel,
      browserName: row.browserName,
      osName: row.osName,
      deviceType: row.deviceType,
      ipAddress: row.ipAddress,
      createdAt: row.createdAt.toISOString(),
      lastActivityAt: row.lastActivityAt.toISOString(),
      idleExpiresAt: evaluation.idleExpiresAt.toISOString(),
      absoluteExpiresAt: evaluation.absoluteExpiresAt.toISOString(),
      isCurrent: Boolean(currentHash && row.sessionTokenHash === currentHash),
    }
  })
}

export async function revokeUserSessionById(
  userId: string,
  sessionId: string,
  reason: SessionRevocationReason = 'USER_REVOKE_DEVICE',
  now: Date = new Date()
): Promise<{ revoked: boolean; wasCurrentSessionId: string | null }> {
  const updated = await db.userSession.updateMany({
    where: {
      id: sessionId,
      userId,
      revokedAt: null,
    },
    data: {
      revokedAt: now,
      revokedReason: reason,
    },
  })
  return {
    revoked: updated.count > 0,
    wasCurrentSessionId: updated.count > 0 ? sessionId : null,
  }
}

export async function revokeAllUserSessions(
  userId: string,
  reason: SessionRevocationReason = 'LOGOUT_ALL',
  now: Date = new Date(),
  exceptSessionId?: string | null
): Promise<number> {
  const updated = await db.userSession.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
    },
    data: {
      revokedAt: now,
      revokedReason: reason,
    },
  })
  return updated.count
}

export async function revokeUserSessionByToken(
  rawToken: string | null | undefined,
  userId: string,
  reason: SessionRevocationReason = 'USER_LOGOUT',
  now: Date = new Date()
): Promise<boolean> {
  if (!rawToken || typeof rawToken !== 'string') return false
  const sessionTokenHash = hashSessionToken(rawToken)
  const updated = await db.userSession.updateMany({
    where: {
      sessionTokenHash,
      userId,
      revokedAt: null,
    },
    data: {
      revokedAt: now,
      revokedReason: reason,
    },
  })
  return updated.count > 0
}
