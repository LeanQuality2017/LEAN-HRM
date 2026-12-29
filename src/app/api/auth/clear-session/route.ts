import { NextResponse } from 'next/server'

function getIncomingChunkedSessionCookieNames(req: Request, prefix: string): string[] {
  const header = req.headers.get('cookie')
  if (!header) return []
  const names: string[] = []
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=')
    const name = (eqIdx >= 0 ? part.slice(0, eqIdx) : part).trim()
    if (name.startsWith(`${prefix}.`)) {
      names.push(name)
    }
  }
  return names
}

// Clears stale/revoked NextAuth session cookies and redirects to /login
export async function GET(req: Request) {
  const incomingUrl = new URL(req.url)
  const reason = incomingUrl.searchParams.get('reason')
  const isHttps = Boolean(process.env.NEXTAUTH_URL?.startsWith('https://'))
  const loginUrl = new URL('/login', process.env.NEXTAUTH_URL || req.url)
  if (reason === 'network') {
    loginUrl.searchParams.set('error', 'NetworkRestricted')
  } else if (reason === 'expired') {
    loginUrl.searchParams.set('error', 'SessionExpired')
  } else if (reason === 'revoked') {
    loginUrl.searchParams.set('error', 'SessionRevoked')
  }
  const res = NextResponse.redirect(loginUrl)
  res.headers.set('Cache-Control', 'private, no-cache, no-store')

  if (!isHttps) {
    for (const name of new Set([
      'next-auth.session-token',
      ...getIncomingChunkedSessionCookieNames(req, 'next-auth.session-token'),
    ])) {
      res.cookies.set(name, '', { path: '/', maxAge: 0, httpOnly: true, sameSite: 'lax' })
    }
  }

  for (const name of new Set([
    '__Secure-next-auth.session-token',
    ...getIncomingChunkedSessionCookieNames(req, '__Secure-next-auth.session-token'),
  ])) {
    res.cookies.set(name, '', {
      path: '/',
      maxAge: 0,
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
    })
  }

  return res
}
