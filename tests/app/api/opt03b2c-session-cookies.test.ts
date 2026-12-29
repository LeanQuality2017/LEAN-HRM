import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { encode as encodeNextAuthJwt } from 'next-auth/jwt'

type MockDbUser = {
  id: string
  email: string
  name: string
  role: string
  isActive: boolean
  tokenVersion: number
  mustChangePassword: boolean
  employee: { id: string; employeeCode: string } | null
} | null

let mockDbUser: MockDbUser = null
let mockUserFindUniqueError: Error | null = null
let mockUserFindUniqueHandler: (() => Promise<MockDbUser>) | null = null
let mockUserSessionFindUniqueError: Error | null = null
let mockIncomingCookies = new Map<string, string>()
let mockIncomingHeaders = new Headers()

// NextAuth v4 uses CommonJS require('next/headers') inside node_modules/next-auth/next/index.js,
// which bypasses ESM vi.mock('next/headers'). Swap the cached CJS exports strictly for this test file.
const cjsRequire = createRequire(import.meta.url)
const nextHeadersId = cjsRequire.resolve('next/headers')
const originalNextHeadersMod = cjsRequire(nextHeadersId) as Record<string, unknown>

const mockNextHeadersExports = {
  ...originalNextHeadersMod,
  cookies: async () => ({
    getAll: () => Array.from(mockIncomingCookies.entries()).map(([name, value]) => ({ name, value })),
    get: (name: string) =>
      mockIncomingCookies.has(name) ? { name, value: mockIncomingCookies.get(name)! } : undefined,
  }),
  headers: async () => mockIncomingHeaders,
}

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    getAll: () => Array.from(mockIncomingCookies.entries()).map(([name, value]) => ({ name, value })),
    get: (name: string) =>
      mockIncomingCookies.has(name) ? { name, value: mockIncomingCookies.get(name)! } : undefined,
  })),
  headers: vi.fn(async () => mockIncomingHeaders),
}))

vi.mock('@/lib/db', () => ({
  db: {
    user: {
      findUnique: vi.fn(async () => {
        if (mockUserFindUniqueHandler) {
          return mockUserFindUniqueHandler()
        }
        if (mockUserFindUniqueError) {
          throw mockUserFindUniqueError
        }
        return mockDbUser
      }),
    },
    userSession: {
      findUnique: vi.fn(async () => {
        if (mockUserSessionFindUniqueError) {
          throw mockUserSessionFindUniqueError
        }
        return mockDbUser
          ? {
              id: 'sess-mock-1',
              userId: mockDbUser.id,
              createdAt: new Date(Date.now() - 60_000),
              lastActivityAt: new Date(Date.now() - 30_000),
              absoluteExpiresAt: new Date(Date.now() + 11 * 60 * 60 * 1000),
              revokedAt: null,
            }
          : null
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
  },
}))

beforeEach(() => {
  const entry = cjsRequire.cache[nextHeadersId]
  if (entry) {
    entry.exports = mockNextHeadersExports
  }
})

interface ParsedCookie {
  name: string
  hasValue: boolean
  secure: boolean
  httpOnly: boolean
  sameSite: string | null
  path: string | null
  domain: string | null
  maxAge: number | null
  expires: string | null
}

function parseSetCookie(raw: string): ParsedCookie {
  const parts = raw.split(';').map((p) => p.trim())
  const eqIdx = parts[0].indexOf('=')
  const name = parts[0].slice(0, eqIdx)
  const value = parts[0].slice(eqIdx + 1)
  const parsed: ParsedCookie = {
    name,
    hasValue: value.length > 0,
    secure: false,
    httpOnly: false,
    sameSite: null,
    path: null,
    domain: null,
    maxAge: null,
    expires: null,
  }
  for (const attr of parts.slice(1)) {
    const lower = attr.toLowerCase()
    if (lower === 'secure') parsed.secure = true
    else if (lower === 'httponly') parsed.httpOnly = true
    else if (lower.startsWith('samesite=')) parsed.sameSite = attr.slice(9).toLowerCase()
    else if (lower.startsWith('path=')) parsed.path = attr.slice(5)
    else if (lower.startsWith('domain=')) parsed.domain = attr.slice(7)
    else if (lower.startsWith('max-age=')) parsed.maxAge = Number(attr.slice(8))
    else if (lower.startsWith('expires=')) parsed.expires = attr.slice(8)
  }
  return parsed
}

function setupHeaders(url: string, cookieMap: Map<string, string>) {
  const parsed = new URL(url)
  const cookieHeader = Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
  mockIncomingCookies = new Map(cookieMap)
  mockIncomingHeaders = new Headers({
    host: parsed.host,
    'x-forwarded-host': parsed.host,
    'x-forwarded-proto': parsed.protocol.replace(':', ''),
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  })
}

function makeReq(url: string, cookieMap: Map<string, string>, init?: { method?: string; body?: string; contentType?: string }): NextRequest {
  setupHeaders(url, cookieMap)
  const cookieHeader = Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
  const headers = new Headers()
  if (cookieHeader) headers.set('cookie', cookieHeader)
  if (init?.contentType) headers.set('content-type', init.contentType)
  return new NextRequest(url, {
    method: init?.method ?? 'GET',
    headers,
    body: init?.body,
  })
}

afterEach(() => {
  const entry = cjsRequire.cache[nextHeadersId]
  if (entry) {
    entry.exports = originalNextHeadersMod
  }
  mockDbUser = null
  mockUserFindUniqueError = null
  mockUserFindUniqueHandler = null
  mockUserSessionFindUniqueError = null
  mockIncomingCookies = new Map()
  mockIncomingHeaders = new Headers()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('OPT-03B.2C secure session cookie policy and revocation (OPT03-A01b)', () => {
  it('enforces __Secure-/__Host- prefixes, Secure, HttpOnly, SameSite=Lax, Path=/, host-only, and 7d maxAge in HTTPS production', async () => {
    const secret = crypto.randomBytes(32).toString('hex')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://hrms.example.com')
    vi.stubEnv('NEXTAUTH_SECRET', secret)

    const { authOptions } = await import('@/lib/auth')
    expect(authOptions.useSecureCookies).toBe(true)
    expect(authOptions.session?.strategy).toBe('jwt')
    expect(authOptions.session?.maxAge).toBe(12 * 60 * 60)

    const { GET } = await import('@/app/api/auth/[...nextauth]/route')
    const csrfRes = await GET(makeReq('https://hrms.example.com/api/auth/csrf', new Map()), {
      params: Promise.resolve({ nextauth: ['csrf'] }),
    })
    expect(csrfRes.status).toBe(200)
    expect(csrfRes.headers.get('cache-control')).toContain('no-store')

    const cookies = csrfRes.headers.getSetCookie().map(parseSetCookie)
    const csrfCookie = cookies.find((c) => c.name === '__Host-next-auth.csrf-token')
    const cbCookie = cookies.find((c) => c.name === '__Secure-next-auth.callback-url')
    expect(csrfCookie).toMatchObject({
      hasValue: true,
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      domain: null,
      maxAge: null,
      expires: null,
    })
    expect(cbCookie).toMatchObject({
      hasValue: true,
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      domain: null,
    })
    // Every Set-Cookie emitted on HTTPS production must carry Secure
    expect(cookies.every((c) => c.secure)).toBe(true)
  })

  it('clears revoked (tokenVersion mismatch) and disabled (isActive=false) session cookies on GET /api/auth/session instead of re-minting 7d cookies', async () => {
    const secret = crypto.randomBytes(32).toString('hex')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://hrms.example.com')
    vi.stubEnv('NEXTAUTH_SECRET', secret)

    const { GET } = await import('@/app/api/auth/[...nextauth]/route')

    const validJwt = await encodeNextAuthJwt({
      secret,
      token: {
        sub: 'user-revoked-1',
        role: 'EMPLOYEE',
        tokenVersion: 1,
        name: 'Synth User',
        email: 'synth@unihr.test',
        mfaVerified: false,
        sid: 'mock-active-session-token-1',
      },
      maxAge: 12 * 60 * 60,
    })

    // Case 1: Active matching user refreshes cleanly with full Secure cookie attributes
    mockDbUser = {
      id: 'user-revoked-1',
      email: 'synth@unihr.test',
      name: 'Synth User',
      role: 'EMPLOYEE',
      isActive: true,
      tokenVersion: 1,
      mustChangePassword: false,
      employee: { id: 'emp-1', employeeCode: 'EMP-1' },
    }
    const activeRes = await GET(
      makeReq('https://hrms.example.com/api/auth/session', new Map([['__Secure-next-auth.session-token', validJwt]])),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    expect(activeRes.status).toBe(200)
    expect(activeRes.headers.get('cache-control')).toContain('no-store')
    const activeBody = (await activeRes.json()) as { user?: { id?: string } }
    expect(activeBody.user?.id).toBe('user-revoked-1')
    const refreshedCookie = activeRes.headers
      .getSetCookie()
      .map(parseSetCookie)
      .find((c) => c.name === '__Secure-next-auth.session-token')
    expect(refreshedCookie).toMatchObject({
      hasValue: true,
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      domain: null,
    })
    const expiryDeltaHours = (Date.parse(refreshedCookie!.expires!) - Date.now()) / (60 * 60 * 1000)
    expect(expiryDeltaHours).toBeGreaterThan(11.9)
    expect(expiryDeltaHours).toBeLessThan(12.1)

    // Case 2: Password changed / MFA rotated (tokenVersion incremented to 2) -> clears cookie, never re-mints!
    mockDbUser = { ...mockDbUser, tokenVersion: 2 }
    const revokedRes = await GET(
      makeReq('https://hrms.example.com/api/auth/session', new Map([['__Secure-next-auth.session-token', validJwt]])),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    expect(revokedRes.status).toBe(200)
    expect(revokedRes.headers.get('cache-control')).toContain('no-store')
    const revokedBody = (await revokedRes.json()) as { user?: unknown }
    expect(revokedBody.user).toBeUndefined()
    const revokedSessionCookies = revokedRes.headers
      .getSetCookie()
      .map(parseSetCookie)
      .filter((c) => c.name.includes('session-token'))
    expect(revokedSessionCookies).toHaveLength(1)
    expect(revokedSessionCookies[0]).toMatchObject({
      name: '__Secure-next-auth.session-token',
      hasValue: false,
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      domain: null,
      maxAge: 0,
    })

    // Case 3: Account disabled (isActive = false) -> clears cookie, never re-mints!
    mockDbUser = { ...mockDbUser, isActive: false, tokenVersion: 1 }
    const disabledRes = await GET(
      makeReq('https://hrms.example.com/api/auth/session', new Map([['__Secure-next-auth.session-token', validJwt]])),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    const disabledBody = (await disabledRes.json()) as { user?: unknown }
    expect(disabledBody.user).toBeUndefined()
    const disabledSessionCookies = disabledRes.headers
      .getSetCookie()
      .map(parseSetCookie)
      .filter((c) => c.name.includes('session-token'))
    expect(disabledSessionCookies).toHaveLength(1)
    expect(disabledSessionCookies[0]).toMatchObject({
      name: '__Secure-next-auth.session-token',
      hasValue: false,
      secure: true,
      maxAge: 0,
    })
  })

  it('clears chunked and legacy cookies cleanly on POST /api/auth/session update when user is revoked, and does not refresh jwt claims', async () => {
    const secret = crypto.randomBytes(32).toString('hex')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://hrms.example.com')
    vi.stubEnv('NEXTAUTH_SECRET', secret)

    const { authOptions } = await import('@/lib/auth')
    mockDbUser = {
      id: 'user-revoked-2',
      email: 'revoked@unihr.test',
      name: 'Renamed In DB',
      role: 'COMPANY_ADMIN',
      isActive: false,
      tokenVersion: 3,
      mustChangePassword: false,
      employee: null,
    }
    const jwtCallback = authOptions.callbacks!.jwt!
    const updatedToken = await jwtCallback({
      token: {
        sub: 'user-revoked-2',
        name: 'Original Name',
        role: 'EMPLOYEE',
        tokenVersion: 1,
        mustChangePassword: true,
      },
      trigger: 'update',
    } as Parameters<typeof jwtCallback>[0])
    expect(updatedToken.name).toBe('Original Name')
    expect(updatedToken.role).toBe('EMPLOYEE')
    expect(updatedToken.mustChangePassword).toBe(true)

    const { POST, GET } = await import('@/app/api/auth/[...nextauth]/route')
    const csrfRes = await GET(makeReq('https://hrms.example.com/api/auth/csrf', new Map()), {
      params: Promise.resolve({ nextauth: ['csrf'] }),
    })
    const csrfBody = (await csrfRes.json()) as { csrfToken: string }
    const csrfCookieRaw = csrfRes.headers.getSetCookie().find((c) => c.startsWith('__Host-next-auth.csrf-token='))!
    const csrfCookieValue = decodeURIComponent(csrfCookieRaw.split(';', 1)[0].split('=').slice(1).join('='))

    const validJwt = await encodeNextAuthJwt({
      secret,
      token: { sub: 'user-revoked-2', role: 'EMPLOYEE', tokenVersion: 1 },
      maxAge: 3600,
    })
    const half = Math.ceil(validJwt.length / 2)
    const updateRes = await POST(
      makeReq(
        'https://hrms.example.com/api/auth/session',
        new Map([
          ['__Host-next-auth.csrf-token', csrfCookieValue],
          ['__Secure-next-auth.session-token.0', validJwt.slice(0, half)],
          ['__Secure-next-auth.session-token.1', validJwt.slice(half)],
        ]),
        {
          method: 'POST',
          contentType: 'application/json',
          body: JSON.stringify({ csrfToken: csrfBody.csrfToken, data: {} }),
        }
      ),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    expect(updateRes.status).toBe(200)
    expect(updateRes.headers.get('cache-control')).toContain('no-store')
    const cleared = updateRes.headers
      .getSetCookie()
      .map(parseSetCookie)
      .filter((c) => c.name.startsWith('__Secure-next-auth.session-token'))
    expect(cleared.length).toBeGreaterThanOrEqual(2)
    expect(cleared.every((c) => !c.hasValue && c.maxAge === 0 && c.secure && c.httpOnly && c.sameSite === 'lax')).toBe(true)
  })

  it('rejects expired and wrong-secret JWT cookies and keeps anonymous session cookie-free', async () => {
    const secret = crypto.randomBytes(32).toString('hex')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://hrms.example.com')
    vi.stubEnv('NEXTAUTH_SECRET', secret)

    const { GET } = await import('@/app/api/auth/[...nextauth]/route')

    // Anonymous request emits no session-token Set-Cookie
    const anonRes = await GET(makeReq('https://hrms.example.com/api/auth/session', new Map()), {
      params: Promise.resolve({ nextauth: ['session'] }),
    })
    expect(anonRes.status).toBe(200)
    expect(anonRes.headers.getSetCookie().some((c) => c.includes('session-token'))).toBe(false)

    // Wrong-secret JWT is cleared immediately
    const forgedJwt = await encodeNextAuthJwt({
      secret: crypto.randomBytes(32).toString('hex'),
      token: { sub: 'owner-1', role: 'SUPER_ADMIN', tokenVersion: 1 },
      maxAge: 3600,
    })
    const forgedRes = await GET(
      makeReq('https://hrms.example.com/api/auth/session', new Map([['__Secure-next-auth.session-token', forgedJwt]])),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    const forgedBody = (await forgedRes.json()) as { user?: unknown }
    expect(forgedBody.user).toBeUndefined()
    const forgedCookie = forgedRes.headers
      .getSetCookie()
      .map(parseSetCookie)
      .find((c) => c.name === '__Secure-next-auth.session-token')
    expect(forgedCookie).toMatchObject({ hasValue: false, secure: true, maxAge: 0 })

    // Non-secure cookie name ignored under HTTPS production
    const validJwt = await encodeNextAuthJwt({
      secret,
      token: { sub: 'owner-1', role: 'SUPER_ADMIN', tokenVersion: 1 },
      maxAge: 3600,
    })
    const downgradeRes = await GET(
      makeReq('https://hrms.example.com/api/auth/session', new Map([['next-auth.session-token', validJwt]])),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    const downgradeBody = (await downgradeRes.json()) as { user?: unknown }
    expect(downgradeBody.user).toBeUndefined()
  })

  it('clear-session sets no-store, enforces Secure on all HTTPS production cookies, and clears chunked cookies', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://hrms.example.com')

    const { GET } = await import('@/app/api/auth/clear-session/route')
    const prodRes = await GET(
      new Request('https://hrms.example.com/api/auth/clear-session?reason=network', {
        headers: {
          cookie: '__Secure-next-auth.session-token.0=a; __Secure-next-auth.session-token.1=b',
        },
      })
    )
    expect(prodRes.status).toBe(307)
    expect(prodRes.headers.get('location')).toBe('https://hrms.example.com/login?error=NetworkRestricted')
    expect(prodRes.headers.get('cache-control')).toBe('private, no-cache, no-store')
    const prodCookies = prodRes.headers.getSetCookie().map(parseSetCookie)
    expect(prodCookies.map((c) => c.name).sort()).toEqual([
      '__Secure-next-auth.session-token',
      '__Secure-next-auth.session-token.0',
      '__Secure-next-auth.session-token.1',
    ])
    expect(prodCookies.every((c) => c.secure && c.httpOnly && c.sameSite === 'lax' && c.path === '/' && c.maxAge === 0)).toBe(true)
  })

  it('preserves local HTTP dev/demo/test cookie compatibility and blocks reset-rate-limit endpoint', async () => {
    const secret = crypto.randomBytes(32).toString('hex')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APP_ENV', 'local-demo')
    vi.stubEnv('NEXTAUTH_URL', 'http://127.0.0.1:3001')
    vi.stubEnv('NEXTAUTH_SECRET', secret)

    const { authOptions } = await import('@/lib/auth')
    expect(authOptions.useSecureCookies).toBe(false)

    const { GET: nextAuthGet, POST: nextAuthPost } = await import('@/app/api/auth/[...nextauth]/route')
    const csrfRes = await nextAuthGet(makeReq('http://127.0.0.1:3001/api/auth/csrf', new Map()), {
      params: Promise.resolve({ nextauth: ['csrf'] }),
    })
    const csrfCookie = csrfRes.headers
      .getSetCookie()
      .map(parseSetCookie)
      .find((c) => c.name === 'next-auth.csrf-token')
    expect(csrfCookie).toMatchObject({
      hasValue: true,
      secure: false,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      domain: null,
    })

    // Local HTTP clear-session clears both non-secure and __Secure- names plus chunked variants
    const { GET: clearGet } = await import('@/app/api/auth/clear-session/route')
    const clearRes = await clearGet(
      new Request('http://127.0.0.1:3001/api/auth/clear-session', {
        headers: { cookie: 'next-auth.session-token.0=a' },
      })
    )
    expect(clearRes.status).toBe(307)
    expect(clearRes.headers.get('location')).toBe('http://127.0.0.1:3001/login')
    expect(clearRes.headers.get('cache-control')).toBe('private, no-cache, no-store')
    const clearNames = clearRes.headers.getSetCookie().map((c) => parseSetCookie(c).name).sort()
    expect(clearNames).toEqual([
      '__Secure-next-auth.session-token',
      'next-auth.session-token',
      'next-auth.session-token.0',
    ])

    // reset-rate-limit remains permanently 404
    const rrlGet = await nextAuthGet(makeReq('http://127.0.0.1:3001/api/auth/reset-rate-limit', new Map()), {
      params: Promise.resolve({ nextauth: ['reset-rate-limit'] }),
    })
    const rrlPost = await nextAuthPost(makeReq('http://127.0.0.1:3001/api/auth/reset-rate-limit', new Map(), { method: 'POST' }), {
      params: Promise.resolve({ nextauth: ['reset-rate-limit'] }),
    })
    expect(rrlGet.status).toBe(404)
    expect(rrlPost.status).toBe(404)
  })

  it('fails closed with HTTP 503 and no cookie clearing on transient DB errors during GET/POST /api/auth/session, then recovers', async () => {
    const secret = crypto.randomBytes(32).toString('hex')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://hrms.example.com')
    vi.stubEnv('NEXTAUTH_SECRET', secret)

    const { GET, POST } = await import('@/app/api/auth/[...nextauth]/route')
    const validJwt = await encodeNextAuthJwt({
      secret,
      token: {
        sub: 'user-transient-1',
        role: 'EMPLOYEE',
        tokenVersion: 1,
        name: 'Synth User',
        email: 'synth@unihr.test',
        mfaVerified: false,
        sid: 'mock-active-session-token-transient',
      },
      maxAge: 12 * 60 * 60,
    })

    const activeUser: NonNullable<MockDbUser> = {
      id: 'user-transient-1',
      email: 'synth@unihr.test',
      name: 'Synth User',
      role: 'EMPLOYEE',
      isActive: true,
      tokenVersion: 1,
      mustChangePassword: false,
      employee: { id: 'emp-1', employeeCode: 'EMP-1' },
    }
    mockDbUser = activeUser

    // 1. Transient user lookup DB error (must NOT leak secrets or emit Max-Age=0)
    const dbErr = Object.assign(
      new Error('Can\'t reach database server postgres://secret:pw@db:5432/prod'),
      { code: 'P1001' }
    )
    mockUserFindUniqueError = dbErr
    const res1 = await GET(
      makeReq('https://hrms.example.com/api/auth/session', new Map([['__Secure-next-auth.session-token', validJwt]])),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    expect(res1.status).toBe(503)
    expect(res1.headers.get('cache-control')).toContain('no-store')
    expect(res1.headers.getSetCookie()).toEqual([])
    const text1 = await res1.text()
    expect(text1).not.toContain('secret')
    expect(text1).not.toContain('mock-active-session-token-transient')
    const body1 = JSON.parse(text1) as { user?: unknown; code?: string }
    expect(body1.user).toBeUndefined()
    expect(body1.code).toBe('SESSION_UNAVAILABLE')

    // 2. Transient userSession lookup DB error (must NOT emit Max-Age=0)
    mockUserFindUniqueError = null
    mockUserSessionFindUniqueError = new Error('Query timeout')
    const res2 = await GET(
      makeReq('https://hrms.example.com/api/auth/session', new Map([['__Secure-next-auth.session-token', validJwt]])),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    expect(res2.status).toBe(503)
    expect(res2.headers.get('cache-control')).toContain('no-store')
    expect(res2.headers.getSetCookie()).toEqual([])
    const body2 = (await res2.json()) as { user?: unknown; code?: string }
    expect(body2.user).toBeUndefined()
    expect(body2.code).toBe('SESSION_UNAVAILABLE')

    // 3. Recovery: next request succeeds with valid session once DB recovers
    mockUserSessionFindUniqueError = null
    const recoveredRes = await GET(
      makeReq('https://hrms.example.com/api/auth/session', new Map([['__Secure-next-auth.session-token', validJwt]])),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    expect(recoveredRes.status).toBe(200)
    expect(recoveredRes.headers.get('cache-control')).toContain('no-store')
    const recoveredBody = (await recoveredRes.json()) as { user?: { id?: string } }
    expect(recoveredBody.user?.id).toBe('user-transient-1')

    // 4. POST /api/auth/session (trigger=update) transient DB error -> 503 with zero cookie clears
    const csrfRes = await GET(makeReq('https://hrms.example.com/api/auth/csrf', new Map()), {
      params: Promise.resolve({ nextauth: ['csrf'] }),
    })
    const csrfBody = (await csrfRes.json()) as { csrfToken: string }
    const csrfCookieRaw = csrfRes.headers.getSetCookie().find((c) => c.startsWith('__Host-next-auth.csrf-token='))!
    const csrfCookieValue = decodeURIComponent(csrfCookieRaw.split(';', 1)[0].split('=').slice(1).join('='))
    mockUserFindUniqueError = new Error('Connection reset')
    const updateRes = await POST(
      makeReq(
        'https://hrms.example.com/api/auth/session',
        new Map([
          ['__Host-next-auth.csrf-token', csrfCookieValue],
          ['__Secure-next-auth.session-token', validJwt],
        ]),
        {
          method: 'POST',
          contentType: 'application/json',
          body: JSON.stringify({ csrfToken: csrfBody.csrfToken, data: {} }),
        }
      ),
      { params: Promise.resolve({ nextauth: ['session'] }) }
    )
    expect(updateRes.status).toBe(503)
    expect(updateRes.headers.get('cache-control')).toContain('no-store')
    expect(updateRes.headers.getSetCookie()).toEqual([])
    const updateBody = (await updateRes.json()) as { user?: unknown; code?: string }
    expect(updateBody.user).toBeUndefined()
    expect(updateBody.code).toBe('SESSION_UNAVAILABLE')
  })

  it('isolates transient DB error state per concurrent request via AsyncLocalStorage', async () => {
    const secret = crypto.randomBytes(32).toString('hex')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://hrms.example.com')
    vi.stubEnv('NEXTAUTH_SECRET', secret)

    const { GET } = await import('@/app/api/auth/[...nextauth]/route')
    const validJwt = await encodeNextAuthJwt({
      secret,
      token: {
        sub: 'user-conc-1',
        role: 'EMPLOYEE',
        tokenVersion: 1,
        name: 'Synth User',
        email: 'synth@unihr.test',
        mfaVerified: false,
        sid: 'mock-active-session-token-conc',
      },
      maxAge: 12 * 60 * 60,
    })
    const activeUser: NonNullable<MockDbUser> = {
      id: 'user-conc-1',
      email: 'synth@unihr.test',
      name: 'Synth User',
      role: 'EMPLOYEE',
      isActive: true,
      tokenVersion: 1,
      mustChangePassword: false,
      employee: { id: 'emp-1', employeeCode: 'EMP-1' },
    }
    mockDbUser = activeUser

    let calls = 0
    mockUserFindUniqueHandler = async () => {
      const idx = ++calls
      await new Promise((resolve) => setTimeout(resolve, idx === 1 ? 25 : 5))
      if (idx === 1) {
        throw new Error('Transient pool timeout')
      }
      return activeUser
    }

    const req = () =>
      makeReq('https://hrms.example.com/api/auth/session', new Map([['__Secure-next-auth.session-token', validJwt]]))
    const [failedRes, okRes] = await Promise.all([
      GET(req(), { params: Promise.resolve({ nextauth: ['session'] }) }),
      GET(req(), { params: Promise.resolve({ nextauth: ['session'] }) }),
    ])

    expect(failedRes.status).toBe(503)
    expect(failedRes.headers.getSetCookie()).toEqual([])
    expect(okRes.status).toBe(200)
    const okBody = (await okRes.json()) as { user?: { id?: string } }
    expect(okBody.user?.id).toBe('user-conc-1')
  })
})
