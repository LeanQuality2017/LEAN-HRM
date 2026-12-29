import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { validateBootstrapEnv } from '@/lib/bootstrap-superadmin'
import {
  assertValidProductionStartupEnv,
  shouldValidateProductionStartupEnv,
  validateProductionStartupEnv,
} from '@/lib/security/startup-env'

function validProdEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NODE_ENV: 'production',
    APP_ENV: 'production',
    NEXTAUTH_URL: 'https://hrms.example.com',
    NEXTAUTH_SECRET: crypto.randomBytes(32).toString('hex'),
    MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    OFFICE_ALLOWED_CIDRS: '203.0.113.10/32,2001:db8:cafe::/48',
    TRUSTED_PROXY_MODE: 'X_REAL_IP',
    ENABLE_COMPANY_MAIL: 'false',
    EMAIL_ENABLED: 'false',
    ...overrides,
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('production startup env validation (OPT03-F08)', () => {
  it('accepts valid production configuration with hex or base64 secrets and disabled optional jobs', () => {
    expect(validateProductionStartupEnv(validProdEnv())).toEqual({
      skipped: false,
      valid: true,
      issues: [],
    })

    const withBase64AndSalary = validProdEnv({
      APP_ENV: undefined,
      NEXTAUTH_SECRET: crypto.randomBytes(32).toString('base64'),
      MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
      NETWORK_ACCESS_POLICY: 'ENFORCE',
      SALARY_JOB_SECRET: crypto.randomBytes(32).toString('hex'),
      SALARY_NOTIFICATIONS_FROM: '2027-02-01',
    })
    expect(validateProductionStartupEnv(withBase64AndSalary).valid).toBe(true)

    // Removing SALARY_JOB_SECRET while retaining cutoff preserves documented stop-delivery procedure
    const salaryStopped = validProdEnv({
      SALARY_JOB_SECRET: undefined,
      SALARY_NOTIFICATIONS_FROM: '2027-02-01',
    })
    expect(validateProductionStartupEnv(salaryStopped).valid).toBe(true)
  })

  it('skips validation for development, test, build phase, and isolated loopback local-demo', () => {
    expect(shouldValidateProductionStartupEnv({ NODE_ENV: 'development' })).toBe(false)
    expect(shouldValidateProductionStartupEnv({ NODE_ENV: 'test' })).toBe(false)
    expect(
      shouldValidateProductionStartupEnv({
        NODE_ENV: 'production',
        NEXT_PHASE: 'phase-production-build',
      })
    ).toBe(false)
    expect(
      shouldValidateProductionStartupEnv({
        NODE_ENV: 'production',
        APP_ENV: 'local-demo',
        NEXTAUTH_URL: 'http://127.0.0.1:3001',
      })
    ).toBe(false)
    expect(
      shouldValidateProductionStartupEnv({
        NODE_ENV: 'production',
        APP_ENV: 'local-demo',
        NEXTAUTH_URL: 'http://localhost:3001',
      })
    ).toBe(false)
    expect(validateProductionStartupEnv({ NODE_ENV: 'development' })).toEqual({
      skipped: true,
      valid: true,
      issues: [],
    })
  })

  it('rejects unsafe APP_ENV values under NODE_ENV=production', () => {
    for (const bad of [
      { APP_ENV: 'local-demo', NEXTAUTH_URL: 'https://hrms.example.com' },
      { APP_ENV: 'local-demo', NEXTAUTH_URL: undefined },
      { APP_ENV: 'development' },
      { APP_ENV: 'test' },
    ]) {
      const res = validateProductionStartupEnv(validProdEnv(bad))
      expect(res.valid).toBe(false)
      expect(res.issues.some((i) => i.key === 'APP_ENV')).toBe(true)
    }
  })

  it('rejects missing, non-HTTPS, malformed, or credential-bearing NEXTAUTH_URL', () => {
    for (const badUrl of [
      undefined,
      '',
      'http://hrms.example.com',
      'not-a-url',
      'https://user:pass@hrms.example.com',
    ]) {
      const res = validateProductionStartupEnv(validProdEnv({ NEXTAUTH_URL: badUrl }))
      expect(res.valid).toBe(false)
      expect(res.issues.some((i) => i.key === 'NEXTAUTH_URL')).toBe(true)
    }
  })

  it('rejects missing, short, placeholder, whitespace, or low-entropy NEXTAUTH_SECRET without leaking it', () => {
    const shortHex = crypto.randomBytes(16).toString('hex') // 32 hex chars = 128-bit
    const placeholder = 'your-64-character-random-hex-secret-here-1234567890abcdef12345678'
    const ciValue = 'ci-only-nextauth-secret-64-chars-minimum-0123456789abcdef01234567'
    const withSpace = `${crypto.randomBytes(16).toString('hex')} ${crypto.randomBytes(16).toString('hex')}`
    const lowEntropy = 'ab'.repeat(32)

    for (const badSecret of [undefined, '', 'short', shortHex, placeholder, ciValue, withSpace, lowEntropy]) {
      const res = validateProductionStartupEnv(validProdEnv({ NEXTAUTH_SECRET: badSecret }))
      expect(res.valid).toBe(false)
      expect(res.issues.some((i) => i.key === 'NEXTAUTH_SECRET')).toBe(true)
    }

    const leakedCandidate = 'ci-only-leaked-sentinel-value-0123456789abcdef0123456789abcdef'
    expect(() => assertValidProductionStartupEnv(validProdEnv({ NEXTAUTH_SECRET: leakedCandidate }))).toThrow(
      /NEXTAUTH_SECRET/
    )
    try {
      assertValidProductionStartupEnv(validProdEnv({ NEXTAUTH_SECRET: leakedCandidate }))
    } catch (err) {
      expect(err instanceof Error ? err.message : '').not.toContain(leakedCandidate)
    }
  })

  it('rejects missing, malformed, low-entropy, or reused MFA_ENCRYPTION_KEY', () => {
    const shared = crypto.randomBytes(32).toString('hex')
    const junkBase64 = 'A'.repeat(42) + '!='
    const zeroKeyHex = '0'.repeat(64)
    const zeroKeyB64 = Buffer.alloc(32, 0).toString('base64')
    const shortKey = crypto.randomBytes(16).toString('hex')

    for (const badKey of [undefined, '', shortKey, junkBase64, zeroKeyHex, zeroKeyB64]) {
      const res = validateProductionStartupEnv(validProdEnv({ MFA_ENCRYPTION_KEY: badKey }))
      expect(res.valid).toBe(false)
      expect(res.issues.some((i) => i.key === 'MFA_ENCRYPTION_KEY')).toBe(true)
    }

    const reused = validateProductionStartupEnv(
      validProdEnv({ NEXTAUTH_SECRET: shared, MFA_ENCRYPTION_KEY: shared })
    )
    expect(reused.valid).toBe(false)
    expect(reused.issues.some((i) => i.key === 'MFA_ENCRYPTION_KEY')).toBe(true)
  })

  it('rejects unsafe NETWORK_ACCESS_POLICY, missing/invalid TRUSTED_PROXY_MODE, and invalid/wildcard OFFICE_ALLOWED_CIDRS', () => {
    expect(
      validateProductionStartupEnv(validProdEnv({ NETWORK_ACCESS_POLICY: 'DISABLED' })).issues.map((i) => i.key)
    ).toContain('NETWORK_ACCESS_POLICY')
    expect(
      validateProductionStartupEnv(validProdEnv({ NETWORK_ACCESS_POLICY: 'BOGUS' })).issues.map((i) => i.key)
    ).toContain('NETWORK_ACCESS_POLICY')

    expect(
      validateProductionStartupEnv(validProdEnv({ TRUSTED_PROXY_MODE: undefined })).issues.map((i) => i.key)
    ).toContain('TRUSTED_PROXY_MODE')
    expect(
      validateProductionStartupEnv(validProdEnv({ TRUSTED_PROXY_MODE: 'UNKNOWN_HEADER' })).issues.map((i) => i.key)
    ).toContain('TRUSTED_PROXY_MODE')

    for (const badCidrs of [undefined, '', '   ,  ', 'not-a-cidr', '203.0.113.10/32,0.0.0.0/0', '::/0']) {
      const res = validateProductionStartupEnv(validProdEnv({ OFFICE_ALLOWED_CIDRS: badCidrs }))
      expect(res.valid).toBe(false)
      expect(res.issues.some((i) => i.key === 'OFFICE_ALLOWED_CIDRS')).toBe(true)
    }
  })

  it('validates SALARY_JOB_SECRET and SALARY_NOTIFICATIONS_FROM only when configured and prevents reuse', () => {
    const base = validProdEnv()
    expect(
      validateProductionStartupEnv({
        ...base,
        SALARY_JOB_SECRET: 'too-short',
      }).issues.map((i) => i.key)
    ).toContain('SALARY_JOB_SECRET')

    expect(
      validateProductionStartupEnv({
        ...base,
        SALARY_JOB_SECRET: base.NEXTAUTH_SECRET,
      }).issues.map((i) => i.key)
    ).toContain('SALARY_JOB_SECRET')

    expect(
      validateProductionStartupEnv({
        ...base,
        SALARY_JOB_SECRET: base.MFA_ENCRYPTION_KEY,
      }).issues.map((i) => i.key)
    ).toContain('SALARY_JOB_SECRET')

    expect(
      validateProductionStartupEnv({
        ...base,
        SALARY_NOTIFICATIONS_FROM: '2027-02-29',
      }).issues.map((i) => i.key)
    ).toContain('SALARY_NOTIFICATIONS_FROM')
  })

  it('rejects lingering SUPER_ADMIN_INITIAL_PASSWORD and malformed SUPER_ADMIN_EMAIL in production startup', () => {
    const lingering = validateProductionStartupEnv(
      validProdEnv({ SUPER_ADMIN_INITIAL_PASSWORD: 'StrongBootstrapPassword123!' })
    )
    expect(lingering.valid).toBe(false)
    expect(lingering.issues.some((i) => i.key === 'SUPER_ADMIN_INITIAL_PASSWORD')).toBe(true)

    const badEmail = validateProductionStartupEnv(validProdEnv({ SUPER_ADMIN_EMAIL: 'not-an-email' }))
    expect(badEmail.valid).toBe(false)
    expect(badEmail.issues.some((i) => i.key === 'SUPER_ADMIN_EMAIL')).toBe(true)
  })

  it('rejects placeholder or blank passwords in bootstrapSuperAdmin env validation', () => {
    expect(
      validateBootstrapEnv({
        SUPER_ADMIN_EMAIL: 'owner@example.com',
        SUPER_ADMIN_INITIAL_PASSWORD: 'ValidSyntheticPassword42!',
      }).email
    ).toBe('owner@example.com')

    expect(() =>
      validateBootstrapEnv({
        SUPER_ADMIN_EMAIL: 'owner@example.com',
        SUPER_ADMIN_INITIAL_PASSWORD: '   change-me-12345   ',
      })
    ).toThrow(/placeholder/i)

    expect(() =>
      validateBootstrapEnv({
        SUPER_ADMIN_EMAIL: 'owner@example.com',
        SUPER_ADMIN_INITIAL_PASSWORD: '            ',
      })
    ).toThrow()
  })

  it('enforces validation inside src/instrumentation.ts register() on production Node.js startup only', async () => {
    const { register } = await import('@/instrumentation')
    const { GET: healthGET } = await import('@/app/api/health/route')
    const { isProductionStartupEnvInvalid } = await import('@/lib/security/startup-env')

    // Fails closed on invalid production startup and marks /api/health unready (503)
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PHASE', '')
    vi.stubEnv('APP_ENV', 'production')
    vi.stubEnv('NEXTAUTH_URL', 'https://hrms.example.com')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    vi.stubEnv('MFA_ENCRYPTION_KEY', '')
    vi.stubEnv('OFFICE_ALLOWED_CIDRS', '')
    vi.stubEnv('TRUSTED_PROXY_MODE', '')
    await expect(register()).rejects.toThrow(/Invalid production startup configuration/)
    expect(isProductionStartupEnvInvalid()).toBe(true)
    const unhealthyRes = await healthGET()
    expect(unhealthyRes.status).toBe(503)
    expect(unhealthyRes.headers.get('cache-control')).toBe('no-store')
    expect(await unhealthyRes.json()).toEqual({ ok: false, config: 'invalid' })

    // Succeeds on valid production startup with optional integrations disabled
    vi.stubEnv('NEXTAUTH_SECRET', crypto.randomBytes(32).toString('hex'))
    vi.stubEnv('MFA_ENCRYPTION_KEY', crypto.randomBytes(32).toString('hex'))
    vi.stubEnv('OFFICE_ALLOWED_CIDRS', '203.0.113.10/32')
    vi.stubEnv('TRUSTED_PROXY_MODE', 'X_REAL_IP')
    vi.stubEnv('ENABLE_COMPANY_MAIL', 'false')
    vi.stubEnv('EMAIL_ENABLED', 'false')
    vi.stubEnv('SUPER_ADMIN_INITIAL_PASSWORD', '')
    await expect(register()).resolves.toBeUndefined()
    expect(isProductionStartupEnvInvalid()).toBe(false)

    // Skips during phase-production-build even if secrets are absent
    vi.stubEnv('NEXT_PHASE', 'phase-production-build')
    vi.stubEnv('NEXTAUTH_SECRET', '')
    await expect(register()).resolves.toBeUndefined()
  })

  it('keeps .env.example synchronized with all startup-validated variables using safe placeholders', () => {
    const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8')
    for (const name of [
      'APP_ENV',
      'NEXTAUTH_URL',
      'NEXTAUTH_SECRET',
      'MFA_ENCRYPTION_KEY',
      'OFFICE_ALLOWED_CIDRS',
      'TRUSTED_PROXY_MODE',
      'NETWORK_ACCESS_POLICY',
      'SALARY_JOB_SECRET',
      'SALARY_NOTIFICATIONS_FROM',
      'SUPER_ADMIN_EMAIL',
      'SUPER_ADMIN_INITIAL_PASSWORD',
    ]) {
      expect(envExample).toContain(name)
    }
  })
})
