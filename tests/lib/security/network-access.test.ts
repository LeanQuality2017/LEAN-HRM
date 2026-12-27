import { describe, it, expect, vi, afterEach } from 'vitest'
import { getClientIp } from '@/lib/rate-limit'
import {
  normalizeIpAddress,
  parseCidrEntry,
  isOfficeNetworkEnforced,
  getNetworkAccessConfig,
  extractTrustedClientIp,
  isIpAllowedInOffice,
  evaluateOfficeNetworkAccess,
  isRoleExemptFromOfficeNetwork,
  isNetworkPolicyExemptApiPath,
} from '@/lib/security/network-access'

describe('network-access policy (DEP-01C)', () => {
  it('normalizes IPv4, IPv6, and IPv4-mapped IPv6 addresses', () => {
    expect(normalizeIpAddress('203.0.113.10')).toBe('203.0.113.10')
    expect(normalizeIpAddress('::ffff:203.0.113.10')).toBe('203.0.113.10')
    expect(normalizeIpAddress('::FFFF:198.51.100.7')).toBe('198.51.100.7')
    expect(normalizeIpAddress('[2001:db8::1]')).toBe('2001:db8::1')
    expect(normalizeIpAddress('2001:DB8::1%eth0')).toBe('2001:db8::1')
    expect(normalizeIpAddress('999.1.2.3')).toBeNull()
    expect(normalizeIpAddress('01.02.03.04')).toBeNull()
    expect(normalizeIpAddress('not-an-ip')).toBeNull()
    expect(normalizeIpAddress('')).toBeNull()
  })

  it('parses IPv4 and IPv6 CIDRs and rejects malformed entries', () => {
    const v4 = parseCidrEntry('203.0.113.0/24')
    expect(v4.family).toBe(4)
    expect(v4.prefixLength).toBe(24)

    const v6 = parseCidrEntry('2001:db8:abcd::/48')
    expect(v6.family).toBe(6)
    expect(v6.prefixLength).toBe(48)

    expect(() => parseCidrEntry('203.0.113.1/33')).toThrow()
    expect(() => parseCidrEntry('2001:db8::/129')).toThrow()
    expect(() => parseCidrEntry('bad-cidr/24')).toThrow()
    expect(() => parseCidrEntry('')).toThrow()
  })

  it('matches IPv4, IPv4-mapped IPv6, and IPv6 against allowed CIDRs', () => {
    const cidrs = [
      parseCidrEntry('203.0.113.10/32'),
      parseCidrEntry('198.51.100.0/24'),
      parseCidrEntry('2001:db8:1234::/48'),
    ]
    expect(isIpAllowedInOffice('203.0.113.10', cidrs)).toBe(true)
    expect(isIpAllowedInOffice('::ffff:203.0.113.10', cidrs)).toBe(true)
    expect(isIpAllowedInOffice('203.0.113.11', cidrs)).toBe(false)
    expect(isIpAllowedInOffice('198.51.100.42', cidrs)).toBe(true)
    expect(isIpAllowedInOffice('198.51.101.42', cidrs)).toBe(false)
    expect(isIpAllowedInOffice('2001:db8:1234:ffff::5', cidrs)).toBe(true)
    expect(isIpAllowedInOffice('2001:db8:9999::1', cidrs)).toBe(false)
  })

  it('always enforces in production and cannot silently inherit dev bypass', () => {
    expect(isOfficeNetworkEnforced({ NODE_ENV: 'production' })).toBe(true)
    expect(isOfficeNetworkEnforced({ NODE_ENV: 'production', NETWORK_ACCESS_POLICY: 'DISABLED' })).toBe(true)
    expect(isOfficeNetworkEnforced({ NODE_ENV: 'development' })).toBe(false)
    expect(isOfficeNetworkEnforced({ NODE_ENV: 'development', NETWORK_ACCESS_POLICY: 'ENFORCE' })).toBe(true)
    expect(
      isOfficeNetworkEnforced({
        NODE_ENV: 'production',
        APP_ENV: 'local-demo',
        NEXTAUTH_URL: 'http://127.0.0.1:3001',
      })
    ).toBe(false)
    expect(
      isOfficeNetworkEnforced({
        NODE_ENV: 'production',
        APP_ENV: 'local-demo',
        NEXTAUTH_URL: 'https://hrms.example.com',
      })
    ).toBe(true)
    expect(isOfficeNetworkEnforced({ NODE_ENV: 'production', APP_ENV: 'local-demo' })).toBe(true)

    const accidentalDemoInProd = getNetworkAccessConfig({
      NODE_ENV: 'production',
      APP_ENV: 'local-demo',
      NEXTAUTH_URL: 'https://hrms.example.com',
      OFFICE_ALLOWED_CIDRS: '203.0.113.10/32',
      TRUSTED_PROXY_MODE: 'X_REAL_IP',
    })
    expect(accidentalDemoInProd.enforced).toBe(true)
    expect(accidentalDemoInProd.configError).toMatch(/APP_ENV=local-demo/)
  })

  it('fails closed in production when OFFICE_ALLOWED_CIDRS is missing or invalid', () => {
    const missing = evaluateOfficeNetworkAccess(
      { headers: { 'x-forwarded-for': '203.0.113.10' } },
      { NODE_ENV: 'production', TRUSTED_PROXY_MODE: 'X_FORWARDED_FOR_FIRST' }
    )
    expect(missing.allowed).toBe(false)
    expect(missing.reason).toBe('CONFIG_ERROR')

    const invalid = getNetworkAccessConfig({
      NODE_ENV: 'production',
      OFFICE_ALLOWED_CIDRS: '203.0.113.10/32,not-valid-ip',
    })
    expect(invalid.enforced).toBe(true)
    expect(invalid.configError).not.toBeNull()
    expect(invalid.cidrs).toHaveLength(0)
  })

  it('extracts IP strictly from the configured trusted proxy header mode', () => {
    const headers = new Headers({
      'x-forwarded-for': '198.51.100.99, 203.0.113.10',
      'x-real-ip': '192.0.2.5',
      'cf-connecting-ip': '192.0.2.88',
    })

    expect(extractTrustedClientIp(headers, { TRUSTED_PROXY_MODE: 'X_FORWARDED_FOR_FIRST' })).toBe('198.51.100.99')
    expect(extractTrustedClientIp(headers, { TRUSTED_PROXY_MODE: 'X_FORWARDED_FOR_LAST' })).toBe('203.0.113.10')
    expect(extractTrustedClientIp(headers, { TRUSTED_PROXY_MODE: 'X_REAL_IP' })).toBe('192.0.2.5')
    expect(extractTrustedClientIp(headers, { TRUSTED_PROXY_MODE: 'CF_CONNECTING_IP' })).toBe('192.0.2.88')
    expect(extractTrustedClientIp(headers, { TRUSTED_PROXY_MODE: 'DIRECT' })).toBeNull()
  })

  it('fails closed when client IP header is missing under enforced mode', () => {
    const decision = evaluateOfficeNetworkAccess(
      { headers: new Headers() },
      {
        NODE_ENV: 'production',
        OFFICE_ALLOWED_CIDRS: '203.0.113.10/32',
        TRUSTED_PROXY_MODE: 'X_REAL_IP',
      }
    )
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toBe('MISSING_CLIENT_IP')
  })

  it('exempts only SUPER_ADMIN from office-network restriction', () => {
    expect(isRoleExemptFromOfficeNetwork('SUPER_ADMIN')).toBe(true)
    expect(isRoleExemptFromOfficeNetwork('COMPANY_ADMIN')).toBe(false)
    expect(isRoleExemptFromOfficeNetwork('HR')).toBe(false)
    expect(isRoleExemptFromOfficeNetwork('EMPLOYEE')).toBe(false)
    expect(isRoleExemptFromOfficeNetwork(null)).toBe(false)
  })

  it('classifies health, machine sync POST, internal jobs, and NextAuth callbacks accurately', () => {
    expect(isNetworkPolicyExemptApiPath('/api/health', 'GET')).toBe(true)
    expect(isNetworkPolicyExemptApiPath('/api/attendance/sync', 'POST')).toBe(true)
    expect(isNetworkPolicyExemptApiPath('/api/attendance/sync', 'GET')).toBe(false)
    expect(isNetworkPolicyExemptApiPath('/api/internal/jobs/salary-effective-notifications', 'POST')).toBe(true)
    expect(isNetworkPolicyExemptApiPath('/api/auth/callback/credentials', 'POST')).toBe(true)
    expect(isNetworkPolicyExemptApiPath('/api/auth/mfa', 'GET')).toBe(false)
    expect(isNetworkPolicyExemptApiPath('/api/auth/mfa/setup', 'POST')).toBe(false)
    expect(isNetworkPolicyExemptApiPath('/api/auth/change-password', 'POST')).toBe(false)
    expect(isNetworkPolicyExemptApiPath('/api/employees', 'GET')).toBe(false)
    expect(isNetworkPolicyExemptApiPath('/api/export/employees', 'GET')).toBe(false)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('aligns rate-limit getClientIp with TRUSTED_PROXY_MODE to ignore spoofed forwarding headers', () => {
    vi.stubEnv('TRUSTED_PROXY_MODE', 'X_REAL_IP')
    const spoofed = new Headers({
      'x-forwarded-for': '198.51.100.250',
      'x-real-ip': '203.0.113.10',
    })
    expect(getClientIp(spoofed)).toBe('203.0.113.10')

    const missingRealIp = new Headers({
      'x-forwarded-for': '198.51.100.250',
    })
    expect(getClientIp(missingRealIp)).toBe('127.0.0.1')
  })
})
