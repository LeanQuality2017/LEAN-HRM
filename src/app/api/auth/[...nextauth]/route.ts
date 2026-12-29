import NextAuth from 'next-auth'
import { getToken } from 'next-auth/jwt'
import {
  authOptions,
  isSessionValidationUnavailableError,
  runWithSessionErrorTracking,
} from '@/lib/auth'
import { revokeUserSessionByToken } from '@/lib/security/session-service'

const handler = NextAuth(authOptions)

function isSessionTokenCookieName(name: string): boolean {
  return (
    name === 'next-auth.session-token' ||
    name.startsWith('next-auth.session-token.') ||
    name === '__Secure-next-auth.session-token' ||
    name.startsWith('__Secure-next-auth.session-token.')
  )
}

function getCookieName(headerValue: string): string {
  const first = headerValue.split(';', 1)[0] ?? ''
  const eqIdx = first.indexOf('=')
  return (eqIdx >= 0 ? first.slice(0, eqIdx) : first).trim()
}

function getIncomingSessionCookieNames(req: Request): string[] {
  const cookieHeader = req.headers.get('cookie')
  if (!cookieHeader) return []
  const names: string[] = []
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=')
    const name = (eqIdx >= 0 ? part.slice(0, eqIdx) : part).trim()
    if (isSessionTokenCookieName(name)) {
      names.push(name)
    }
  }
  return names
}

function serializeClearedSessionCookie(name: string): string {
  const isSecure = name.startsWith('__Secure-') || Boolean(process.env.NEXTAUTH_URL?.startsWith('https://'))
  return `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${isSecure ? '; Secure' : ''}`
}

// NextAuth v4 routes/session.js re-encodes and re-sets a fresh 7-day session cookie even when
// callbacks.session() rejects an inactive or tokenVersion-mismatched user with `{ expires }`.
// Strip any re-minted session-token cookie and emit an immediate clearing cookie instead.
async function preventRevokedSessionCookieRefresh(
  req: Request,
  response: Response,
  action: string | undefined
): Promise<Response> {
  if (action !== 'session') return response

  const headers = new Headers(response.headers)
  if (!headers.get('Cache-Control')?.includes('no-store')) {
    headers.set('Cache-Control', 'private, no-cache, no-store')
  }

  let hasAuthenticatedUser = false
  const bodyText = await response.clone().text()
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText) as { user?: { id?: unknown } }
      hasAuthenticatedUser = Boolean(parsed?.user && typeof parsed.user.id === 'string' && parsed.user.id.length > 0)
    } catch {
      hasAuthenticatedUser = false
    }
  }

  if (hasAuthenticatedUser) {
    return new Response(bodyText, { status: response.status, statusText: response.statusText, headers })
  }

  const existingSetCookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  const sessionNamesToClear = new Set<string>(getIncomingSessionCookieNames(req))
  let hadSessionCookieInResponse = false
  const keptCookies: string[] = []

  for (const cookieStr of existingSetCookies) {
    const name = getCookieName(cookieStr)
    if (isSessionTokenCookieName(name)) {
      hadSessionCookieInResponse = true
      sessionNamesToClear.add(name)
    } else {
      keptCookies.push(cookieStr)
    }
  }

  if (!hadSessionCookieInResponse && sessionNamesToClear.size === 0) {
    return new Response(bodyText, { status: response.status, statusText: response.statusText, headers })
  }

  headers.delete('set-cookie')
  for (const cookieStr of keptCookies) {
    headers.append('set-cookie', cookieStr)
  }
  for (const name of sessionNamesToClear) {
    headers.append('set-cookie', serializeClearedSessionCookie(name))
  }

  return new Response(bodyText, { status: response.status, statusText: response.statusText, headers })
}

function createSessionUnavailableResponse(): Response {
  return new Response(
    JSON.stringify({
      error: 'Session validation temporarily unavailable. Please try again.',
      code: 'SESSION_UNAVAILABLE',
    }),
    {
      status: 503,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-cache, no-store',
        Pragma: 'no-cache',
        Expires: '0',
      },
    }
  )
}

async function handleSessionAction(
  req: Request,
  ctx: { params: Promise<{ nextauth: string[] }> }
): Promise<Response> {
  return runWithSessionErrorTracking(async (state) => {
    try {
      const res = await handler(req, ctx)
      // Fail closed on transient DB errors without clearing valid session cookies.
      if (state.transientError) {
        return createSessionUnavailableResponse()
      }
      return preventRevokedSessionCookieRefresh(req, res, 'session')
    } catch (err) {
      if (state.transientError || isSessionValidationUnavailableError(err)) {
        return createSessionUnavailableResponse()
      }
      throw err
    }
  })
}

export async function GET(req: Request, ctx: { params: Promise<{ nextauth: string[] }> }) {
  const params = await ctx?.params
  const action = params?.nextauth?.[0]
  if (action === 'reset-rate-limit') {
    return new Response(null, { status: 404 })
  }
  if (action === 'session') {
    return handleSessionAction(req, ctx)
  }
  const res = await handler(req, ctx)
  return preventRevokedSessionCookieRefresh(req, res, action)
}

export async function POST(req: Request, ctx: { params: Promise<{ nextauth: string[] }> }) {
  const params = await ctx?.params
  const action = params?.nextauth?.[0]
  if (action === 'reset-rate-limit') {
    return new Response(null, { status: 404 })
  }
  if (action === 'session') {
    return handleSessionAction(req, ctx)
  }
  if (action === 'signout') {
    try {
      const token = await getToken({
        req: req as Parameters<typeof getToken>[0]['req'],
        secret: process.env.NEXTAUTH_SECRET,
      })
      if (token?.sub && typeof token.sid === 'string' && token.sid) {
        await revokeUserSessionByToken(token.sid, token.sub, 'USER_LOGOUT').catch(() => {})
      }
    } catch {
      // Never block signout if token decode fails
    }
  }
  const res = await handler(req, ctx)
  return preventRevokedSessionCookieRefresh(req, res, action)
}
