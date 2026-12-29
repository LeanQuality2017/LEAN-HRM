import { describe, it, expect } from 'vitest'
import crypto from 'node:crypto'
import {
  buildOtpauthUri,
  decodeBase32,
  decryptMfaSecret,
  encodeBase32,
  encryptMfaSecret,
  formatManualKey,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpCodeForStep,
  generateTotpSecret,
  getTotpStep,
  hashRecoveryCode,
  verifyTotpCode,
} from '@/lib/security/mfa'

const TEST_ENV = {
  MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
}

describe('mfa TOTP core (DEP-01C)', () => {
  it('matches official RFC 6238 SHA-1 test vector (t = 59 -> 94287082, 6-digit 287082)', () => {
    // RFC 6238 Appendix B ASCII secret: "12345678901234567890"
    const rfcSecretBase32 = encodeBase32(Buffer.from('12345678901234567890', 'ascii'))
    const step = Math.floor(59 / 30) // 1
    expect(generateTotpCodeForStep(rfcSecretBase32, step, 6)).toBe('287082')
    expect(generateTotpCodeForStep(rfcSecretBase32, Math.floor(1111111109 / 30), 6)).toBe('081804')
    expect(generateTotpCodeForStep(rfcSecretBase32, Math.floor(1234567890 / 30), 6)).toBe('005924')
  })

  it('round-trips Base32 encoding and decoding', () => {
    const raw = crypto.randomBytes(20)
    const encoded = encodeBase32(raw)
    expect(decodeBase32(encoded).equals(raw)).toBe(true)
    expect(decodeBase32(formatManualKey(encoded)).equals(raw)).toBe(true)
  })

  it('encrypts and decrypts MFA secrets with AES-256-GCM and rejects tampering', () => {
    const secret = generateTotpSecret()
    const enc = encryptMfaSecret(secret, TEST_ENV)
    expect(enc.startsWith('v1:')).toBe(true)
    expect(enc).not.toContain(secret)
    expect(decryptMfaSecret(enc, TEST_ENV)).toBe(secret)

    const tampered = enc.slice(0, -2) + (enc.endsWith('AA') ? 'BB' : 'AA')
    expect(() => decryptMfaSecret(tampered, TEST_ENV)).toThrow()
    expect(() => encryptMfaSecret(secret, {})).toThrow(/MFA_ENCRYPTION_KEY/)

    // Canonical 32-byte base64 key works; malformed base64 with non-base64 junk is rejected
    const b64Env = { MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64') }
    expect(decryptMfaSecret(encryptMfaSecret(secret, b64Env), b64Env)).toBe(secret)
    expect(() => encryptMfaSecret(secret, { MFA_ENCRYPTION_KEY: 'A'.repeat(43) + '!' })).toThrow(/MFA_ENCRYPTION_KEY/)
  })

  it('verifies valid TOTP within bounded ±1 step tolerance and rejects expired or invalid codes', () => {
    const secret = generateTotpSecret()
    const nowMs = 1_700_000_000_000
    const currentStep = getTotpStep(nowMs)

    const currentCode = generateTotpCode(secret, nowMs)
    const prevStepCode = generateTotpCodeForStep(secret, currentStep - 1)
    const tooOldCode = generateTotpCodeForStep(secret, currentStep - 2)
    const tooNewCode = generateTotpCodeForStep(secret, currentStep + 2)

    expect(verifyTotpCode(secret, currentCode, { nowMs })).toEqual({
      valid: true,
      step: currentStep,
      replayed: false,
    })
    expect(verifyTotpCode(secret, prevStepCode, { nowMs }).valid).toBe(true)
    expect(verifyTotpCode(secret, tooOldCode, { nowMs }).valid).toBe(false)
    expect(verifyTotpCode(secret, tooNewCode, { nowMs }).valid).toBe(false)
    expect(verifyTotpCode(secret, '12ab56', { nowMs }).valid).toBe(false)
  })

  it('blocks replay of an already-used TOTP step', () => {
    const secret = generateTotpSecret()
    const nowMs = 1_700_000_000_000
    const step = getTotpStep(nowMs)
    const code = generateTotpCode(secret, nowMs)

    const replayed = verifyTotpCode(secret, code, { nowMs, lastUsedStep: step })
    expect(replayed).toEqual({ valid: false, step, replayed: true })

    const older = verifyTotpCode(secret, generateTotpCodeForStep(secret, step - 1), {
      nowMs,
      lastUsedStep: step,
    })
    expect(older.valid).toBe(false)
    expect(older.replayed).toBe(true)
  })

  it('generates formatted single-use recovery codes and binds hashes to userId', () => {
    const codes = generateRecoveryCodes(10)
    expect(codes).toHaveLength(10)
    expect(new Set(codes).size).toBe(10)
    for (const c of codes) {
      expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    }

    const h1 = hashRecoveryCode('user-a', codes[0], TEST_ENV)
    const h1Lower = hashRecoveryCode('user-a', codes[0].toLowerCase().replace(/-/g, ''), TEST_ENV)
    const h2 = hashRecoveryCode('user-b', codes[0], TEST_ENV)
    expect(h1).toBe(h1Lower)
    expect(h1).not.toBe(h2)
    expect(h1).not.toContain(codes[0])
  })

  it('builds a valid otpauth:// URI for authenticator apps', () => {
    const secret = generateTotpSecret()
    const uri = buildOtpauthUri(secret, 'owner@example.com')
    expect(uri.startsWith('otpauth://totp/')).toBe(true)
    expect(uri).toContain(`secret=${secret}`)
    expect(uri).toContain('algorithm=SHA1')
    expect(uri).toContain('digits=6')
    expect(uri).toContain('period=30')
  })
})
