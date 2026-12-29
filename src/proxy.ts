import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { getToken } from 'next-auth/jwt'
import { checkPageAccess } from '@/lib/page-guard'
import {
  OFFICE_NETWORK_ERROR_MESSAGE,
  evaluateOfficeNetworkAccess,
  isNetworkPolicyExemptApiPath,
  isOfficeNetworkEnforced,
  isRoleExemptFromOfficeNetwork,
} from '@/lib/security/network-access'

const isDev = process.env.NODE_ENV !== 'production'
const PUBLIC_FONT_ASSET_RE = /^\/fonts\/[^/]+\.woff2$/

// Next.js 16 proxy / middleware with per-request Nonce & CSP
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl
  if (PUBLIC_FONT_ASSET_RE.test(pathname) && !pathname.includes('..')) {
    return NextResponse.next()
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')

  const cspHeader = isDev
    ? `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`
    : `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`

  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET })
  const staffRoles = ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE']
  const isAbsoluteExpired =
    typeof token?.sessionAbsoluteExpiresAt === 'number' &&
    Date.now() >= token.sessionAbsoluteExpiresAt
  const hasSession = !!token && staffRoles.includes(String(token.role || '')) && !isAbsoluteExpired

  if (
    token &&
    isAbsoluteExpired &&
    !pathname.startsWith('/api/auth/') &&
    pathname !== '/login' &&
    pathname !== '/offline' &&
    pathname !== '/forgot-password' &&
    pathname !== '/reset-password' &&
    pathname !== '/activate'
  ) {
    if (pathname.startsWith('/api')) {
      return NextResponse.json(
        { error: 'Session expired. Please sign in again.', code: 'SESSION_EXPIRED' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      )
    }
    return NextResponse.redirect(new URL('/api/auth/clear-session?reason=expired', req.url))
  }

  // DEP-01C: Enforce office network access on existing sessions across pages & APIs.
  // Remote access is allowed ONLY for SUPER_ADMIN sessions that completed MFA.
  if (isOfficeNetworkEnforced()) {
    const networkDecision = evaluateOfficeNetworkAccess(req)
    const role = String(token?.role || '')
    const hasRemoteMfa = isRoleExemptFromOfficeNetwork(role) && token?.mfaVerified === true
    if (!networkDecision.allowed) {
      if (pathname.startsWith('/api')) {
        if (hasSession && !hasRemoteMfa && !isNetworkPolicyExemptApiPath(pathname, req.method)) {
          return NextResponse.json(
            { error: OFFICE_NETWORK_ERROR_MESSAGE, code: isRoleExemptFromOfficeNetwork(role) ? 'MFA_REQUIRED' : 'OFFICE_NETWORK_REQUIRED' },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          )
        }
      } else if (hasSession && !hasRemoteMfa) {
        return NextResponse.redirect(new URL('/api/auth/clear-session?reason=network', req.url))
      }
    }
  }

  if (pathname === '/login' && hasSession) {
    const target = token?.mustChangePassword ? '/change-password' : '/dashboard'
    return NextResponse.redirect(new URL(target, req.url))
  }

  if (pathname === '/' && hasSession) {
    const target = token?.mustChangePassword ? '/change-password' : '/dashboard'
    return NextResponse.redirect(new URL(target, req.url))
  }

  if (!hasSession && !pathname.startsWith('/api') && pathname !== '/login' && pathname !== '/offline' && pathname !== '/forgot-password' && pathname !== '/reset-password' && pathname !== '/activate') {
    return NextResponse.redirect(new URL('/login', req.url))
  }

  // Enforce mandatory password change before accessing protected app pages
  if (hasSession && !pathname.startsWith('/api') && pathname !== '/activate') {
    if (token?.mustChangePassword === true && pathname !== '/change-password') {
      return NextResponse.redirect(new URL('/change-password', req.url))
    }
    if (pathname !== '/change-password') {
      const role = (token?.role as string) || ''
      const redirectTarget = checkPageAccess(role, pathname)
      if (redirectTarget && redirectTarget !== pathname) {
        return NextResponse.redirect(new URL(redirectTarget, req.url))
      }
    }
  }

  const requestHeaders = new Headers(req.headers)
  requestHeaders.set('x-pathname', pathname)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', cspHeader)

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  })
  response.headers.set('Content-Security-Policy', cspHeader)
  return response
}

export const middleware = proxy

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icons|manifest.json|sw.js|fonts/[^/]+\\.woff2$|.*\\.png$).*)'],
}
