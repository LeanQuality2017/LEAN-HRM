import { NextResponse } from 'next/server'

// Clears stale/revoked NextAuth session cookies and redirects to /login
export async function GET(req: Request) {
  const res = NextResponse.redirect(new URL('/login', req.url))
  res.cookies.delete('next-auth.session-token')
  res.cookies.delete('__Secure-next-auth.session-token')
  return res
}
