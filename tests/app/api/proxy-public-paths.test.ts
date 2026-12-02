import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('next-auth/jwt', () => ({
  getToken: vi.fn(),
}))

import { getToken } from 'next-auth/jwt'
import { proxy } from '@/proxy'

const mockedGetToken = vi.mocked(getToken)

function signedOut(): void {
  mockedGetToken.mockResolvedValue(null)
}

function signedIn(role: string): void {
  mockedGetToken.mockResolvedValue({ role, sub: 'test-user', name: 'Test User' })
}

function request(path: string): NextRequest {
  return new NextRequest(`http://localhost:3001${path}`)
}

describe('proxy: signed-out public paths reach the password recovery pages', () => {
  beforeEach(() => {
    mockedGetToken.mockReset()
  })

  it('signed-out GET /forgot-password is not redirected to /login', async () => {
    signedOut()
    const res = await proxy(request('/forgot-password'))
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
  })

  it('signed-out GET /reset-password with a token query string is not redirected', async () => {
    signedOut()
    const res = await proxy(request('/reset-password?token=abc123&email=user%40example.com'))
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
  })

  it('signed-out GET /dashboard is still redirected to /login', async () => {
    signedOut()
    const res = await proxy(request('/dashboard'))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('http://localhost:3001/login')
  })

  it('signed-in GET /forgot-password does not loop or redirect', async () => {
    signedIn('EMPLOYEE')
    const res = await proxy(request('/forgot-password'))
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
  })
})
