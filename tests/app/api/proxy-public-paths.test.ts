import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('next-auth/jwt', () => ({
  getToken: vi.fn(),
}))

import { getToken } from 'next-auth/jwt'
import { config as proxyConfig, proxy } from '@/proxy'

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

  it('signed-out GET /fonts/*.woff2 bypasses authentication proxying without invoking getToken', async () => {
    signedOut()

    for (const fontPath of ['/fonts/outfit.woff2', '/fonts/poiret-one.woff2']) {
      const res = await proxy(request(fontPath))
      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
    }
    expect(mockedGetToken).not.toHaveBeenCalled()
  })

  it('matcher excludes only /fonts/*.woff2 and keeps dynamic/non-woff2 routes guarded', async () => {
    const matcherPattern = proxyConfig.matcher[0]
    const matcherRe = new RegExp(`^${matcherPattern}$`)

    expect(matcherRe.test('/fonts/outfit.woff2')).toBe(false)
    expect(matcherRe.test('/fonts/poiret-one.woff2')).toBe(false)

    expect(matcherRe.test('/fonts')).toBe(true)
    expect(matcherRe.test('/fonts/')).toBe(true)
    expect(matcherRe.test('/fonts/readme.txt')).toBe(true)
    expect(matcherRe.test('/fonts/nested/outfit.woff2')).toBe(true)
    expect(matcherRe.test('/dashboard')).toBe(true)
    expect(matcherRe.test('/api/health')).toBe(true)

    signedOut()
    for (const blockedPath of ['/fonts', '/fonts/readme.txt', '/fonts/nested/outfit.woff2']) {
      const res = await proxy(request(blockedPath))
      expect(res.status).toBe(307)
      expect(res.headers.get('location')).toBe('http://localhost:3001/login')
    }
  })
})
