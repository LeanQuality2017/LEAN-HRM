import crypto from 'node:crypto'
import { ApiError } from '@/lib/api-auth'

const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
const KEY_BYTES = 32
const PREFIX = 'v1'

function getEncryptionKey(): Buffer {
  const raw = process.env.COMPANY_MAIL_ENCRYPTION_KEY?.trim()
  if (!raw) {
    throw new ApiError(500, 'Company Mail encryption key is not configured')
  }

  // Support 64-char hex or canonical 44-char base64-encoded 32-byte key
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex')
  }

  if (/^[A-Za-z0-9+/]{43}=$/.test(raw)) {
    const b64 = Buffer.from(raw, 'base64')
    if (b64.length === KEY_BYTES && b64.toString('base64') === raw) {
      return b64
    }
  }

  throw new ApiError(500, 'Company Mail encryption key must be 32 bytes (64 hex chars or base64)')
}

export function encryptMailToken(plaintext: string): string {
  if (!plaintext) {
    throw new ApiError(500, 'Cannot encrypt empty token')
  }
  const key = getEncryptionKey()
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
}

export function decryptMailToken(ciphertext: string): string {
  if (!ciphertext || !ciphertext.startsWith(`${PREFIX}:`)) {
    throw new ApiError(500, 'Invalid encrypted token format')
  }
  const parts = ciphertext.split(':')
  if (parts.length !== 4) {
    throw new ApiError(500, 'Invalid encrypted token structure')
  }
  const [, ivB64, tagB64, dataB64] = parts
  const key = getEncryptionKey()
  const iv = Buffer.from(ivB64, 'base64')
  const tag = Buffer.from(tagB64, 'base64')
  const data = Buffer.from(dataB64, 'base64')

  try {
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(tag)
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()])
    return decrypted.toString('utf8')
  } catch {
    throw new ApiError(500, 'Failed to decrypt stored mail token')
  }
}

export function generateOAuthStateToken(): string {
  return crypto.randomBytes(32).toString('base64url')
}

export function hashOAuthState(rawState: string): string {
  return crypto.createHash('sha256').update(rawState, 'utf8').digest('hex')
}
