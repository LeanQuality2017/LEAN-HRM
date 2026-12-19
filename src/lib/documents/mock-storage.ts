import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

function getNodeFs(): typeof import('node:fs') | undefined {
  // Loaded via getBuiltinModule so Turbopack/NFT does not trace the entire repo from dynamic mock paths
  const getter = (process as unknown as { getBuiltinModule?: (id: string) => typeof import('node:fs') | undefined }).getBuiltinModule
  return typeof getter === 'function' ? getter('node:fs') : undefined
}

/**
 * Local, filesystem-backed mock object storage.
 *
 * Purpose: allow the document upload/download flow to be exercised end to end in
 * local development, CI and Playwright runs WITHOUT any external S3 credentials.
 *
 * Safety rules:
 * - Never enabled in production (`NODE_ENV === 'production'`) and never enabled
 *   when real object-storage credentials are configured.
 * - Object keys are strictly validated, so a key can never escape the mock root.
 * - Mock uploads require a signed, expiring token issued by the server, so the
 *   mock store cannot be used to write arbitrary objects.
 * - Reads are still performed only after the caller passed the normal
 *   authorization checks; the mock backend never bypasses authorization.
 */

const MOCK_UPLOAD_TTL_SECONDS = 900
const MAX_MOCK_KEY_LENGTH = 512
const SAFE_KEY_PATTERN = /^[A-Za-z0-9._/-]+$/

function mockSecret(): string {
  return (
    process.env.MOCK_STORAGE_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    'unihr-mock-storage-local-only-secret'
  )
}

/**
 * Mock storage is active only when no real object-storage credentials exist and
 * the process is not running in production.
 */
export function isMockStorageEnabled(): boolean {
  if (process.env.DISABLE_MOCK_STORAGE === 'true') return false
  if (process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY) return false
  return process.env.NODE_ENV !== 'production'
}

/** Root directory holding the mock objects. */
export function mockStorageRoot(): string {
  return process.env.MOCK_STORAGE_DIR || path.join(os.tmpdir(), 'unihr-mock-storage')
}

/**
 * Resolves an object key to an absolute path inside the mock root.
 * Returns `null` for any key that could escape the root or contains illegal characters.
 */
export function resolveMockObjectPath(fileKey: string): string | null {
  if (!fileKey || fileKey.length > MAX_MOCK_KEY_LENGTH) return null
  if (fileKey.includes('..') || fileKey.includes('\\') || fileKey.startsWith('/')) return null
  if (!SAFE_KEY_PATTERN.test(fileKey)) return null
  const root = path.resolve(/* turbopackIgnore: true */ mockStorageRoot())
  const full = path.resolve(/* turbopackIgnore: true */ root, fileKey)
  if (!full.startsWith(root + path.sep)) return null
  return full
}

function signMockUpload(fileKey: string, expiresAt: number): string {
  return crypto
    .createHmac('sha256', mockSecret())
    .update(`${fileKey}|${expiresAt}`)
    .digest('hex')
}

/**
 * Builds the same-origin mock upload URL used when object storage is not configured.
 * The URL is signed and expires, mirroring S3 presigned-PUT semantics.
 */
export function buildMockUploadUrl(fileKey: string, expiresInSeconds = MOCK_UPLOAD_TTL_SECONDS): string {
  if (!resolveMockObjectPath(fileKey)) {
    throw new Error('Unsafe mock storage object key')
  }
  const expiresAt = Math.floor(Date.now() / 1000) + expiresInSeconds
  const signature = signMockUpload(fileKey, expiresAt)
  return `/api/documents/mock-upload?key=${fileKey}&exp=${expiresAt}&sig=${signature}&mock=true`
}

/** Verifies a mock upload token (signature + expiry). Never throws. */
export function verifyMockUploadToken(fileKey: string, expiresAt: string, signature: string): boolean {
  if (!fileKey || !expiresAt || !signature) return false
  const exp = Number(expiresAt)
  if (!Number.isFinite(exp) || exp <= 0) return false
  if (exp < Math.floor(Date.now() / 1000)) return false
  const expected = Buffer.from(signMockUpload(fileKey, exp))
  const provided = Buffer.from(signature)
  if (expected.length !== provided.length) return false
  return crypto.timingSafeEqual(expected, provided)
}

/** Writes an object into the mock store. */
export function writeMockObject(fileKey: string, bytes: Uint8Array): void {
  const full = resolveMockObjectPath(fileKey)
  if (!full) {
    throw new Error('Unsafe mock storage object key')
  }
  const fs = getNodeFs()
  if (!fs) {
    throw new Error('Mock storage filesystem is unavailable in this runtime')
  }
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, bytes)
}

/** Reads an object from the mock store. Returns `null` when it does not exist. */
export function readMockObject(fileKey: string): Uint8Array | null {
  const full = resolveMockObjectPath(fileKey)
  if (!full) return null
  const fs = getNodeFs()
  if (!fs) return null
  try {
    if (!fs.existsSync(full)) return null
    const buffer = fs.readFileSync(full)
    return new Uint8Array(buffer)
  } catch {
    return null
  }
}

/** Removes an object from the mock store when present. Returns true if absent or removed, false on error. */
export function deleteMockObject(fileKey: string): boolean {
  const full = resolveMockObjectPath(fileKey)
  if (!full) return false
  const fs = getNodeFs()
  if (!fs) return false
  try {
    if (fs.existsSync(full)) {
      fs.unlinkSync(full)
    }
    return true
  } catch {
    return false
  }
}
