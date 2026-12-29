import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('next-auth/jwt', () => ({
  getToken: vi.fn(),
}))

function extractNonce(csp: string | null): string | null {
  if (!csp) return null
  const match = /'nonce-([^']+)'/.exec(csp)
  return match ? match[1] : null
}

function getDirective(csp: string, name: string): string | null {
  const parts = csp.split(';').map((part) => part.trim())
  return parts.find((part) => part === name || part.startsWith(`${name} `)) ?? null
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('OPT-03B.2B CSP nonce generation and policy enforcement (OPT03-A01a)', () => {
  it('generates fresh, unique, valid base64 nonces per production request with strict script-src', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APP_ENV', 'local-demo')
    vi.stubEnv('NEXTAUTH_URL', 'http://127.0.0.1:3001')

    const { getToken } = await import('next-auth/jwt')
    vi.mocked(getToken).mockResolvedValue(null)
    const { proxy } = await import('@/proxy')

    const seen = new Set<string>()
    for (let i = 0; i < 25; i++) {
      const res = await proxy(new NextRequest('http://127.0.0.1:3001/login'))
      expect(res.status).toBe(200)

      const csp = res.headers.get('Content-Security-Policy')
      expect(csp).toBeTruthy()
      const nonce = extractNonce(csp)
      expect(nonce).toBeTruthy()
      expect(nonce!).toMatch(/^[A-Za-z0-9+/]+=*$/)
      expect(Buffer.from(nonce!, 'base64').byteLength).toBeGreaterThanOrEqual(16)
      expect(seen.has(nonce!)).toBe(false)
      seen.add(nonce!)

      const scriptSrc = getDirective(csp!, 'script-src')
      expect(scriptSrc).toBe(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`)
      expect(scriptSrc).not.toContain('unsafe-eval')
      expect(scriptSrc).not.toContain('unsafe-inline')

      expect(getDirective(csp!, 'default-src')).toBe("default-src 'self'")
      expect(getDirective(csp!, 'style-src')).toBe("style-src 'self' 'unsafe-inline'")
      expect(getDirective(csp!, 'img-src')).toBe("img-src 'self' data:")
      expect(getDirective(csp!, 'font-src')).toBe("font-src 'self'")
      expect(getDirective(csp!, 'connect-src')).toBe("connect-src 'self'")
      expect(getDirective(csp!, 'worker-src')).toBe("worker-src 'self'")
      expect(getDirective(csp!, 'manifest-src')).toBe("manifest-src 'self'")
      expect(getDirective(csp!, 'frame-ancestors')).toBe("frame-ancestors 'none'")
      expect(getDirective(csp!, 'base-uri')).toBe("base-uri 'self'")
      expect(getDirective(csp!, 'form-action')).toBe("form-action 'self'")
      expect(getDirective(csp!, 'object-src')).toBe("object-src 'none'")
    }
  })

  it('overwrites attacker-supplied x-nonce and Content-Security-Policy request headers', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APP_ENV', 'local-demo')
    vi.stubEnv('NEXTAUTH_URL', 'http://127.0.0.1:3001')

    const { getToken } = await import('next-auth/jwt')
    vi.mocked(getToken).mockResolvedValue({
      role: 'EMPLOYEE',
      sub: 'emp-1',
      name: 'Employee One',
    })
    const { proxy } = await import('@/proxy')

    const req = new NextRequest('http://127.0.0.1:3001/dashboard', {
      headers: {
        'x-nonce': 'spoofed-client-nonce',
        'content-security-policy': "script-src 'unsafe-inline' 'unsafe-eval'",
      },
    })
    const res = await proxy(req)
    expect(res.status).toBe(200)

    const responseCsp = res.headers.get('Content-Security-Policy')
    const nonce = extractNonce(responseCsp)
    expect(nonce).toBeTruthy()
    expect(nonce).not.toBe('spoofed-client-nonce')
    expect(responseCsp).not.toContain('spoofed-client-nonce')
    expect(responseCsp).not.toContain('unsafe-eval')
    expect(getDirective(responseCsp!, 'script-src')).not.toContain('unsafe-inline')

    // NextResponse.next({ request: { headers } }) propagates request overrides via x-middleware-request-*
    const forwardedNonce = res.headers.get('x-middleware-request-x-nonce')
    const forwardedCsp = res.headers.get('x-middleware-request-content-security-policy')
    expect(forwardedNonce).toBe(nonce)
    expect(forwardedCsp).toBe(responseCsp)
  })

  it('applies strict production CSP with fresh nonces to public and authenticated routes', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APP_ENV', 'local-demo')
    vi.stubEnv('NEXTAUTH_URL', 'http://127.0.0.1:3001')

    const { getToken } = await import('next-auth/jwt')
    const { proxy } = await import('@/proxy')

    vi.mocked(getToken).mockResolvedValue(null)
    for (const pathname of ['/login', '/forgot-password', '/reset-password', '/activate', '/offline']) {
      const res = await proxy(new NextRequest(`http://127.0.0.1:3001${pathname}`))
      expect(res.status).toBe(200)
      const csp = res.headers.get('Content-Security-Policy')
      const nonce = extractNonce(csp)
      expect(nonce).toBeTruthy()
      expect(getDirective(csp!, 'script-src')).toBe(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`)
    }

    vi.mocked(getToken).mockResolvedValue({
      role: 'SUPER_ADMIN',
      sub: 'owner-1',
      name: 'Owner',
      mfaVerified: true,
    })
    for (const pathname of ['/dashboard', '/employees', '/profile', '/settings/payroll/salary-structures']) {
      const res = await proxy(new NextRequest(`http://127.0.0.1:3001${pathname}`))
      expect(res.status).toBe(200)
      const csp = res.headers.get('Content-Security-Policy')
      const nonce = extractNonce(csp)
      expect(nonce).toBeTruthy()
      expect(getDirective(csp!, 'script-src')).toBe(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`)
    }
  })

  it('restricts unsafe-eval and script-src unsafe-inline strictly to non-production mode', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const { getToken } = await import('next-auth/jwt')
    vi.mocked(getToken).mockResolvedValue(null)
    const { proxy } = await import('@/proxy')

    const res = await proxy(new NextRequest('http://127.0.0.1:3001/login'))
    const csp = res.headers.get('Content-Security-Policy')
    const nonce = extractNonce(csp)
    expect(nonce).toBeTruthy()
    expect(getDirective(csp!, 'script-src')).toContain("'unsafe-eval'")
    expect(getDirective(csp!, 'script-src')).toContain("'unsafe-inline'")
  })

  it('wires force-dynamic rendering and nonce propagation through RootLayout, Providers, and SW rules', () => {
    const rootLayout = fs.readFileSync(path.resolve(process.cwd(), 'src/app/layout.tsx'), 'utf8')
    expect(rootLayout).toMatch(/export\s+const\s+dynamic\s*=\s*['"]force-dynamic['"]/)
    expect(rootLayout).toContain('get("x-nonce")')
    expect(rootLayout).toMatch(/<Providers\b[^>]*\bnonce=\{nonce\}/)

    const providers = fs.readFileSync(path.resolve(process.cwd(), 'src/components/providers.tsx'), 'utf8')
    expect(providers).toContain('nonce={nonce}')

    const sw = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8')
    // Documents use network-first fetch without putting live HTML responses into CACHE_NAME
    const docBlock = sw.slice(sw.indexOf('if (isDocument)'), sw.indexOf('// RULE 3:'))
    expect(docBlock).toContain('fetch(request).catch')
    expect(docBlock).not.toContain('cache.put')
    // /api/* never cached
    expect(sw).toContain("if (url.pathname.startsWith('/api/') || url.pathname === '/api')")
  })
})
