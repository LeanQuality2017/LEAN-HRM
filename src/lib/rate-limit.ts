import { db } from '@/lib/db'
import { extractTrustedClientIp } from '@/lib/security/network-access'

// UniHR Login Rate Limiter
// Max 5 failed attempts per email + IP per rolling 15 minutes
// Supports both legacy in-memory helpers (unit tests) and durable atomic PostgreSQL helpers (multi-instance production).

const WINDOW_MS = 15 * 60 * 1000
const MAX_FAILED_ATTEMPTS = 5

interface RateLimitRecord {
  count: number
  resetTime: number
}

// Preserve rate limit map across HMR in development
const globalForRateLimit = globalThis as unknown as {
  loginRateLimitMap?: Map<string, RateLimitRecord>
}

export const loginRateLimitMap =
  globalForRateLimit.loginRateLimitMap || new Map<string, RateLimitRecord>()

if (process.env.NODE_ENV !== 'production') {
  globalForRateLimit.loginRateLimitMap = loginRateLimitMap
}

export function buildRateLimitKey(email: string, ip: string): string {
  return `${email.toLowerCase().trim()}:${ip.trim() || '127.0.0.1'}`
}

export function isLoginRateLimited(key: string): boolean {
  const now = Date.now()
  const record = loginRateLimitMap.get(key)
  if (!record) return false

  // If window has passed, clear expired record
  if (now > record.resetTime) {
    loginRateLimitMap.delete(key)
    return false
  }

  return record.count >= MAX_FAILED_ATTEMPTS
}

const MAX_MAP_ENTRIES = 5000

function pruneExpiredEntries(now: number): void {
  if (loginRateLimitMap.size <= MAX_MAP_ENTRIES) return
  for (const [key, record] of loginRateLimitMap.entries()) {
    if (now > record.resetTime) {
      loginRateLimitMap.delete(key)
    }
  }
}

export function recordFailedLogin(key: string): void {
  const now = Date.now()
  pruneExpiredEntries(now)
  const record = loginRateLimitMap.get(key)

  if (!record || now > record.resetTime) {
    loginRateLimitMap.set(key, {
      count: 1,
      resetTime: now + WINDOW_MS,
    })
  } else {
    record.count += 1
  }
}

export function resetLoginRateLimit(key: string): void {
  loginRateLimitMap.delete(key)
}

export function resetLoginRateLimitForEmail(email: string): void {
  const prefix = `${email.toLowerCase().trim()}:`
  for (const key of loginRateLimitMap.keys()) {
    if (key.startsWith(prefix)) {
      loginRateLimitMap.delete(key)
    }
  }
}

export function getClientIp(req?: unknown): string {
  if (!req || typeof req !== 'object') return '127.0.0.1'

  // When TRUSTED_PROXY_MODE is explicitly configured, extract client IP strictly
  // from the authoritative proxy header so spoofed forwarding headers cannot
  // bypass per-IP rate limiting.
  if (process.env.TRUSTED_PROXY_MODE?.trim()) {
    return extractTrustedClientIp(req) ?? '127.0.0.1'
  }

  const r = req as Record<string, unknown>
  const headers = r.headers as Record<string, unknown> | undefined

  if (headers) {
    if (typeof (headers as { get?: (k: string) => string | null }).get === 'function') {
      const h = headers as { get: (k: string) => string | null }
      const fwd = h.get('x-forwarded-for')
      if (fwd) return fwd.split(',')[0].trim()
      const real = h.get('x-real-ip')
      if (real) return real.trim()
    } else {
      const fwd = headers['x-forwarded-for']
      if (typeof fwd === 'string') return fwd.split(',')[0].trim()
      if (Array.isArray(fwd) && fwd[0]) return String(fwd[0]).split(',')[0].trim()
      const real = headers['x-real-ip']
      if (typeof real === 'string') return real.trim()
    }
  }

  return '127.0.0.1'
}

// ===== Durable PostgreSQL-backed atomic rate limiting (multi-instance safe) =====

let lastCleanupAt = 0
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000

async function cleanupExpiredRateLimits(now: Date): Promise<void> {
  if (now.getTime() - lastCleanupAt < CLEANUP_INTERVAL_MS) return
  lastCleanupAt = now.getTime()
  await db.loginRateLimit.deleteMany({ where: { resetAt: { lt: now } } }).catch(() => {})
}

export async function isLoginRateLimitedDb(key: string): Promise<boolean> {
  const now = new Date()
  const record = await db.loginRateLimit.findUnique({
    where: { key },
    select: { count: true, resetAt: true },
  })
  if (!record) return false
  if (record.resetAt <= now) {
    await db.loginRateLimit.deleteMany({ where: { key, resetAt: { lte: now } } }).catch(() => {})
    return false
  }
  return record.count >= MAX_FAILED_ATTEMPTS
}

export async function recordFailedLoginDb(key: string): Promise<void> {
  const now = new Date()
  const resetAt = new Date(now.getTime() + WINDOW_MS)
  await db.$executeRaw`
    INSERT INTO "LoginRateLimit" ("key", "count", "resetAt", "updatedAt")
    VALUES (${key}, 1, ${resetAt}, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "LoginRateLimit"."resetAt" <= ${now} THEN 1 ELSE "LoginRateLimit"."count" + 1 END,
      "resetAt" = CASE WHEN "LoginRateLimit"."resetAt" <= ${now} THEN ${resetAt} ELSE "LoginRateLimit"."resetAt" END,
      "updatedAt" = ${now}
  `
  void cleanupExpiredRateLimits(now)
}

export async function resetLoginRateLimitDb(key: string): Promise<void> {
  await db.loginRateLimit.deleteMany({ where: { key } }).catch(() => {})
}

export async function resetLoginRateLimitForEmailDb(email: string): Promise<void> {
  const prefix = `${email.toLowerCase().trim()}:`
  await db.loginRateLimit.deleteMany({ where: { key: { startsWith: prefix } } }).catch(() => {})
}
