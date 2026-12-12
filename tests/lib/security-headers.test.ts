import { describe, it, expect } from 'vitest'
import nextConfig from '../../next.config'

describe('Security headers in next.config.ts', () => {
  it('sends Strict-Transport-Security without preload and preserves existing headers on /:path*', async () => {
    expect(nextConfig.headers).toBeDefined()
    const entries = await nextConfig.headers!()
    const rootEntry = entries.find((e) => e.source === '/:path*')
    expect(rootEntry).toBeDefined()

    const headers = rootEntry!.headers
    const hsts = headers.find((h) => h.key === 'Strict-Transport-Security')
    expect(hsts).toBeDefined()
    expect(hsts!.value).toBe('max-age=31536000; includeSubDomains')
    expect(hsts!.value).not.toContain('preload')

    const maxAgeMatch = hsts!.value.match(/max-age=(\d+)/)
    expect(maxAgeMatch).not.toBeNull()
    expect(Number(maxAgeMatch![1])).toBeGreaterThanOrEqual(31536000)

    expect(headers).toEqual(
      expect.arrayContaining([
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ])
    )
  })
})
