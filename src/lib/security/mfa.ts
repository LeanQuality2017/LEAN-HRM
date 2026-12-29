/**
 * Super Admin TOTP MFA core (DEP-01C).
 *
 * Implements RFC 6238 / RFC 4226 TOTP (HMAC-SHA1, 6 digits, 30-second step),
 * RFC 4648 Base32 encoding/decoding, AES-256-GCM secret encryption (matching
 * src/lib/company-mail/crypto.ts format), and HMAC-SHA256 single-use recovery codes.
 *
 * Uses Node.js built-in `node:crypto` only — zero unapproved runtime dependencies.
 * Pure helpers have no DB import; DB orchestration lives in mfa-service.ts.
 */

import crypto from 'node:crypto'

export const MFA_ISSUER = 'LEAN CUBE HRMS'
export const TOTP_PERIOD_SECONDS = 30
export const TOTP_DIGITS = 6
export const TOTP_TOLERANCE_STEPS = 1 // ±30 seconds bounded clock tolerance
export const RECOVERY_CODE_COUNT = 10
export const MFA_MAX_FAILED_ATTEMPTS = 5
export const MFA_LOCKOUT_MS = 15 * 60 * 1000

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const ENC_ALGORITHM = 'aes-256-gcm'
const ENC_IV_BYTES = 12
const ENC_KEY_BYTES = 32
const ENC_PREFIX = 'v1'

export function getMfaEncryptionKey(env: Record<string, string | undefined> = process.env): Buffer {
  const raw = env.MFA_ENCRYPTION_KEY?.trim()
  if (!raw) {
    throw new Error('MFA_ENCRYPTION_KEY is not configured')
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex')
  }
  if (/^[A-Za-z0-9+/]{43}=$/.test(raw)) {
    const b64 = Buffer.from(raw, 'base64')
    if (b64.length === ENC_KEY_BYTES && b64.toString('base64') === raw) {
      return b64
    }
  }
  throw new Error('MFA_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64)')
}

export function encryptMfaSecret(
  plaintext: string,
  env: Record<string, string | undefined> = process.env
): string {
  if (!plaintext) {
    throw new Error('Cannot encrypt empty MFA secret')
  }
  const key = getMfaEncryptionKey(env)
  const iv = crypto.randomBytes(ENC_IV_BYTES)
  const cipher = crypto.createCipheriv(ENC_ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${ENC_PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
}

export function decryptMfaSecret(
  ciphertext: string,
  env: Record<string, string | undefined> = process.env
): string {
  if (!ciphertext || !ciphertext.startsWith(`${ENC_PREFIX}:`)) {
    throw new Error('Invalid encrypted MFA secret format')
  }
  const parts = ciphertext.split(':')
  if (parts.length !== 4) {
    throw new Error('Invalid encrypted MFA secret structure')
  }
  const [, ivB64, tagB64, dataB64] = parts
  const key = getMfaEncryptionKey(env)
  const iv = Buffer.from(ivB64, 'base64')
  const tag = Buffer.from(tagB64, 'base64')
  const data = Buffer.from(dataB64, 'base64')

  const decipher = crypto.createDecipheriv(ENC_ALGORITHM, key, iv)
  decipher.setAuthTag(tag)
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()])
  return decrypted.toString('utf8')
}

export function encodeBase32(bytes: Buffer): string {
  let bits = 0
  let value = 0
  let output = ''

  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  }
  return output
}

export function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, '')
  if (!cleaned) {
    throw new Error('Empty Base32 secret')
  }
  let bits = 0
  let value = 0
  const output: number[] = []

  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char)
    if (idx === -1) {
      throw new Error('Invalid Base32 character')
    }
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(output)
}

/**
 * Generates a 160-bit (20-byte) Base32 TOTP secret per RFC 4226 / RFC 6238 recommendation.
 */
export function generateTotpSecret(byteLength = 20): string {
  return encodeBase32(crypto.randomBytes(byteLength))
}

export function formatManualKey(secret: string): string {
  const cleaned = secret.toUpperCase().replace(/\s+/g, '')
  return cleaned.match(/.{1,4}/g)?.join(' ') ?? cleaned
}

export function buildOtpauthUri(secret: string, accountEmail: string, issuer = MFA_ISSUER): string {
  const cleanIssuer = issuer.trim()
  const cleanEmail = accountEmail.trim().toLowerCase()
  const label = `${encodeURIComponent(cleanIssuer)}:${encodeURIComponent(cleanEmail)}`
  const params = new URLSearchParams({
    secret: secret.toUpperCase().replace(/\s+/g, ''),
    issuer: cleanIssuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  })
  return `otpauth://totp/${label}?${params.toString()}`
}

export function getTotpStep(nowMs = Date.now(), periodSeconds = TOTP_PERIOD_SECONDS): number {
  return Math.floor(nowMs / 1000 / periodSeconds)
}

/**
 * Generates a 6-digit HOTP/TOTP code for a specific integer time step (RFC 4226 §5.3).
 */
export function generateTotpCodeForStep(
  secretBase32: string,
  step: number,
  digits = TOTP_DIGITS
): string {
  if (!Number.isInteger(step) || step < 0) {
    throw new Error('Invalid TOTP step')
  }
  const key = decodeBase32(secretBase32)
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step), 0)

  const hmac = crypto.createHmac('sha1', key).update(counter).digest()
  const offset = hmac[hmac.length - 1] & 0x0f
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)

  const otp = binary % 10 ** digits
  return otp.toString().padStart(digits, '0')
}

export function generateTotpCode(secretBase32: string, nowMs = Date.now()): string {
  return generateTotpCodeForStep(secretBase32, getTotpStep(nowMs))
}

export interface TotpVerifyResult {
  valid: boolean
  step: number | null
  replayed: boolean
}

/**
 * Verifies a 6-digit TOTP code with constant-time comparison, bounded clock tolerance,
 * and replay prevention (step must be strictly greater than lastUsedStep).
 */
export function verifyTotpCode(
  secretBase32: string,
  rawCode: string,
  options: {
    nowMs?: number
    lastUsedStep?: number | null
    toleranceSteps?: number
  } = {}
): TotpVerifyResult {
  const cleaned = rawCode.replace(/\s+/g, '')
  if (!/^\d{6}$/.test(cleaned)) {
    return { valid: false, step: null, replayed: false }
  }

  const nowMs = options.nowMs ?? Date.now()
  const tolerance = options.toleranceSteps ?? TOTP_TOLERANCE_STEPS
  const currentStep = getTotpStep(nowMs)
  const suppliedBuf = Buffer.from(cleaned, 'utf8')

  let matchedStep: number | null = null
  for (let delta = -tolerance; delta <= tolerance; delta++) {
    const candidateStep = currentStep + delta
    if (candidateStep < 0) continue
    const expected = generateTotpCodeForStep(secretBase32, candidateStep)
    const expectedBuf = Buffer.from(expected, 'utf8')
    if (suppliedBuf.length === expectedBuf.length && crypto.timingSafeEqual(suppliedBuf, expectedBuf)) {
      matchedStep = candidateStep
      break
    }
  }

  if (matchedStep === null) {
    return { valid: false, step: null, replayed: false }
  }

  if (
    typeof options.lastUsedStep === 'number' &&
    matchedStep <= options.lastUsedStep
  ) {
    return { valid: false, step: matchedStep, replayed: true }
  }

  return { valid: true, step: matchedStep, replayed: false }
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // Excludes ambiguous 0/O/1/I

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes: string[] = []
  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(12)
    let raw = ''
    for (let j = 0; j < 12; j++) {
      raw += RECOVERY_ALPHABET[bytes[j] % RECOVERY_ALPHABET.length]
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`)
  }
  return codes
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/**
 * Computes a domain-separated keyed hash for storing single-use recovery codes.
 * Uses MFA_ENCRYPTION_KEY as the HMAC key when available, bound to the specific userId.
 */
export function hashRecoveryCode(
  userId: string,
  rawCode: string,
  env: Record<string, string | undefined> = process.env
): string {
  const normalized = normalizeRecoveryCode(rawCode)
  const key = getMfaEncryptionKey(env)
  return crypto
    .createHmac('sha256', key)
    .update(`mfa-recovery:${userId}:${normalized}`, 'utf8')
    .digest('hex')
}
