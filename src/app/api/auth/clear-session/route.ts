import { NextResponse } from 'next/server'

// Clears stale/revoked NextAuth session cookies and redirects to /login
export async function GET(req: Request) {
  const res = NextResponse.redirect(new URL('/login', process.env.NEXTAUTH_URL || req.url))
  res.cookies.set('next-auth.session-token', '', { path: '/', maxAge: 0, httpOnly: true, sameSite: 'lax' })
  res.cookies.set('__Secure-next-auth.session-token', '', {
    path: '/',
    maxAge: 0,
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
  })
  return res
}
