import crypto from 'node:crypto'
import { ApiError } from '@/lib/api-auth'
import {
  MAX_DOCUMENT_SIZE,
  ALLOWED_MIME_TYPES,
  DOCUMENT_OWNER_TYPES,
  DOCUMENT_TYPES,
  sanitizeDocumentFileName,
  type DocumentOwnerType,
  type DocumentType,
} from '@/lib/documents/constants'
import {
  buildMockUploadUrl,
  deleteMockObject,
  isMockStorageEnabled,
  readMockObject,
} from '@/lib/documents/mock-storage'
import { redactSensitiveText } from '@/lib/log-safe'

/**
 * Enterprise S3-Compatible Object Storage & Presigned Upload Utility.
 * Supports AWS S3, Cloudflare R2, MinIO, Wasabi, and LocalStack.
 * Implements AWS Signature Version 4 (SigV4) for direct client-to-store PUT uploads,
 * ensuring file bytes are NEVER proxied through the Next.js application server.
 */

export {
  MAX_DOCUMENT_SIZE,
  ALLOWED_MIME_TYPES,
  DOCUMENT_OWNER_TYPES,
  DOCUMENT_TYPES,
  type DocumentOwnerType,
  type DocumentType,
}

export interface DocumentUploadValidationInput {
  ownerType: string
  ownerId: string
  type: string
  mime: string
  size: number
  fileName?: string | null
  expiryDate?: Date | string | null
}

export interface ValidatedDocumentUpload {
  ownerType: DocumentOwnerType
  ownerId: string
  type: DocumentType
  mime: string
  size: number
  fileName: string
  expiryDate: Date | null
}

/**
 * Server-side validation for document uploads (mime type, file size, owner type).
 * Throws explicit descriptive errors on failure.
 */
export function validateDocumentUpload(
  input: DocumentUploadValidationInput
): ValidatedDocumentUpload {
  if (!input) {
    throw new Error('Upload input is required')
  }

  // 1. Validate Owner Type
  const normalizedOwnerType = (input.ownerType || '').trim().toUpperCase() as DocumentOwnerType
  if (!DOCUMENT_OWNER_TYPES.includes(normalizedOwnerType)) {
    throw new Error(
      `Invalid ownerType '${input.ownerType}'. Allowed: ${DOCUMENT_OWNER_TYPES.join(', ')}`
    )
  }

  // 2. Validate Owner Id
  const ownerId = (input.ownerId || '').trim()
  if (!ownerId) {
    throw new Error('ownerId is required')
  }

  // 3. Validate Document Type
  const normalizedType = (input.type || '').trim().toUpperCase() as DocumentType
  if (!DOCUMENT_TYPES.includes(normalizedType)) {
    throw new Error(
      `Invalid document type '${input.type}'. Allowed: ${DOCUMENT_TYPES.join(', ')}`
    )
  }

  // 4. Validate MIME Type
  const normalizedMime = (input.mime || '').trim().toLowerCase()
  if (!ALLOWED_MIME_TYPES.includes(normalizedMime as any)) {
    throw new Error(
      `Invalid or unpermitted file mime type '${input.mime}'. Allowed: ${ALLOWED_MIME_TYPES.join(', ')}`
    )
  }

  // 5. Validate File Size
  const size = Number(input.size)
  if (isNaN(size) || size <= 0) {
    throw new Error('File size must be a positive integer in bytes')
  }
  if (size > MAX_DOCUMENT_SIZE) {
    throw new Error(
      `File size (${(size / (1024 * 1024)).toFixed(2)} MB) exceeds maximum allowed limit of ${(MAX_DOCUMENT_SIZE / (1024 * 1024)).toFixed(0)} MB`
    )
  }

  // 6. Sanitize File Name (extract basename, strip path traversals and illegal characters)
  const fileName = sanitizeDocumentFileName(input.fileName)

  // 7. Expiry Date
  let expiryDate: Date | null = null
  if (input.expiryDate) {
    const d = new Date(input.expiryDate)
    if (isNaN(d.getTime())) {
      throw new Error('Invalid expiryDate format')
    }
    expiryDate = d
  }

  return {
    ownerType: normalizedOwnerType,
    ownerId,
    type: normalizedType,
    mime: normalizedMime,
    size,
    fileName,
    expiryDate,
  }
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

/**
 * Validates an S3-compatible object key against empty values, leading/trailing
 * slashes, empty segments, path traversal (`..`), backslashes, and control characters.
 * Throws a safe error message that never echoes credentials or the raw key.
 */
export function validateObjectKeyPath(fileKey: string): string {
  if (typeof fileKey !== 'string' || fileKey.length === 0 || fileKey.trim().length === 0) {
    throw new Error('Invalid object key: key must be a non-empty string')
  }
  if (
    fileKey.startsWith('/') ||
    fileKey.includes('\\') ||
    fileKey.includes('..') ||
    CONTROL_CHAR_RE.test(fileKey)
  ) {
    throw new Error('Invalid object key: path traversal or unsafe characters are not allowed')
  }
  const segments = fileKey.split('/')
  if (segments.some((segment) => segment.length === 0)) {
    throw new Error('Invalid object key: empty path segments are not allowed')
  }
  return fileKey
}

/**
 * Validates that an object key is structurally safe and resides strictly inside
 * one of the allowed owner namespace prefixes (each prefix must end with `/`).
 */
export function isOwnedDocumentFileKey(fileKey: string, allowedPrefixes: string[]): boolean {
  if (!Array.isArray(allowedPrefixes) || allowedPrefixes.length === 0) {
    return false
  }
  try {
    validateObjectKeyPath(fileKey)
  } catch {
    return false
  }
  return allowedPrefixes.some((prefix) => {
    if (typeof prefix !== 'string' || !prefix.endsWith('/')) {
      return false
    }
    try {
      validateObjectKeyPath(prefix.slice(0, -1))
    } catch {
      return false
    }
    return fileKey.startsWith(prefix)
  })
}

/**
 * Generates an isolated, collision-resistant S3 object key.
 */
export function generateDocumentFileKey(
  ownerType: string,
  ownerId: string,
  type: string,
  fileName: string
): string {
  const normalizedOwnerId = typeof ownerId === 'string' ? ownerId.trim() : ''
  if (
    !normalizedOwnerId ||
    normalizedOwnerId.includes('/') ||
    normalizedOwnerId.includes('\\') ||
    normalizedOwnerId.includes('..') ||
    CONTROL_CHAR_RE.test(normalizedOwnerId)
  ) {
    throw new Error('Invalid ownerId for document storage key')
  }
  const timestamp = Date.now()
  const randomSuffix = crypto.randomBytes(6).toString('hex')
  const ext = fileName.includes('.') ? fileName.split('.').pop() : 'bin'
  const sanitizedExt = (ext || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')
  return `${ownerType.toLowerCase()}s/${normalizedOwnerId}/${type.toLowerCase()}/${timestamp}-${randomSuffix}.${sanitizedExt}`
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf-8').digest()
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf-8').digest('hex')
}

export interface S3Target {
  host: string
  canonicalUri: string
  baseUrl: string
  pathStyle: boolean
}

function resolvePathStyle(): boolean {
  const forcePathStyle = process.env.S3_FORCE_PATH_STYLE
  if (forcePathStyle === 'true') return true
  if (forcePathStyle === 'false') return false
  return true
}

/**
 * Resolves the S3 host, canonical URI, base URL, and addressing style for a given object key.
 * Encodes each path segment once consistently for both PUT and GET SigV4 signing.
 */
export function resolveS3Target(fileKey: string): S3Target {
  const validatedKey = validateObjectKeyPath(fileKey)
  const bucket = process.env.S3_BUCKET || 'unihr-documents'
  const region = process.env.S3_REGION || 'ap-south-1'
  const endpoint = process.env.S3_ENDPOINT?.trim()
  const encodedKey = validatedKey.split('/').map(encodeURIComponent).join('/')

  if (!endpoint) {
    const host = `${bucket}.s3.${region}.amazonaws.com`
    return {
      host,
      canonicalUri: `/${encodedKey}`,
      baseUrl: `https://${host}`,
      pathStyle: false,
    }
  }

  const normalizedEndpoint = endpoint.replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(normalizedEndpoint)
  } catch {
    throw new Error('Invalid S3_ENDPOINT URL')
  }

  const pathStyle = resolvePathStyle()
  const host = url.host
  const baseUrl = `${url.protocol}//${url.host}`
  const endpointPath = url.pathname.replace(/\/+$/, '')

  let canonicalUri: string
  if (pathStyle) {
    const hasBucketInPath =
      endpointPath === `/${bucket}` ||
      endpointPath.endsWith(`/${bucket}`) ||
      endpointPath.includes(`/${bucket}/`)
    canonicalUri = hasBucketInPath
      ? `${endpointPath}/${encodedKey}`
      : `${endpointPath}/${bucket}/${encodedKey}`
  } else {
    canonicalUri = `${endpointPath}/${encodedKey}`
  }

  return {
    host,
    canonicalUri,
    baseUrl,
    pathStyle,
  }
}

/**
 * Fails closed in production when object storage credentials are missing and mock storage is not enabled.
 */
export function assertObjectStorageConfigured(): void {
  const accessKeyId = process.env.S3_ACCESS_KEY_ID
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY

  if (
    process.env.NODE_ENV === 'production' &&
    (!accessKeyId || !secretAccessKey) &&
    !isMockStorageEnabled()
  ) {
    throw new ApiError(
      503,
      'Object storage is not configured: S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY are required in production'
    )
  }
}

export interface PresignedPutUrlResult {
  uploadUrl: string
  fileKey: string
  expiresInSeconds: number
  headers: Record<string, string>
  isSimulated: boolean
}

/**
 * Generates an AWS SigV4 signed PUT URL for direct-to-S3 client uploads.
 * If S3 credentials are not configured in environment, produces a safe mock presigned URL for local/CI.
 */
export function generatePresignedPutUrl(
  fileKey: string,
  mime: string,
  expiresInSeconds = 900
): PresignedPutUrlResult {
  assertObjectStorageConfigured()

  const bucket = process.env.S3_BUCKET || 'unihr-documents'
  const region = process.env.S3_REGION || 'ap-south-1'
  const endpoint = process.env.S3_ENDPOINT // e.g. https://<account>.r2.cloudflarestorage.com or MinIO
  const accessKeyId = process.env.S3_ACCESS_KEY_ID
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY

  const headers = {
    'Content-Type': mime,
  }

  // If live credentials are not present, return simulated URL (local dev / CI testing)
  if (!accessKeyId || !secretAccessKey) {
    // When the local mock object store is active, the upload target is the app's own
    // signed mock-upload endpoint so the bytes are really persisted for later reads.
    if (isMockStorageEnabled()) {
      return {
        uploadUrl: buildMockUploadUrl(fileKey, expiresInSeconds),
        fileKey,
        expiresInSeconds,
        headers,
        isSimulated: true,
      }
    }
    const baseUrl = endpoint ? `${endpoint.replace(/\/$/, '')}/${bucket}` : `https://${bucket}.s3.${region}.amazonaws.com`
    const mockUrl = `${baseUrl}/${fileKey}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=${expiresInSeconds}&mock=true`
    return {
      uploadUrl: mockUrl,
      fileKey,
      expiresInSeconds,
      headers,
      isSimulated: true,
    }
  }

  // AWS Signature Version 4 Presigned URL Calculation
  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.substring(0, 8)

  const { host, canonicalUri, baseUrl } = resolveS3Target(fileKey)

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`
  const queryParams = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': expiresInSeconds.toString(),
    'X-Amz-SignedHeaders': 'content-type;host',
  })

  // Sort query params alphabetically
  queryParams.sort()
  const canonicalQueryString = queryParams.toString()

  const canonicalHeaders = `content-type:${mime}\nhost:${host}\n`
  const signedHeaders = 'content-type;host'
  const payloadHash = 'UNSIGNED-PAYLOAD'

  const canonicalRequest = `PUT\n${canonicalUri}\n${canonicalQueryString}\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`

  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${sha256Hex(canonicalRequest)}`

  // Key derivation
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp)
  const kRegion = hmacSha256(kDate, region)
  const kService = hmacSha256(kRegion, 's3')
  const kSigning = hmacSha256(kService, 'aws4_request')

  const signature = hmacSha256(kSigning, stringToSign).toString('hex')

  const uploadUrl = `${baseUrl}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`

  return {
    uploadUrl,
    fileKey,
    expiresInSeconds,
    headers,
    isSimulated: false,
  }
}

// ---------------------------------------------------------------------------
// Server-side object read (used by the secure document download endpoint)
// ---------------------------------------------------------------------------

const EMPTY_PAYLOAD_SHA256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

/**
 * Downloads an object straight from S3-compatible storage using a server-side
 * SigV4 signed GET. The object URL is never returned to any client.
 */
export async function fetchS3Object(fileKey: string): Promise<Uint8Array | null> {
  assertObjectStorageConfigured()

  const region = process.env.S3_REGION || 'ap-south-1'
  const accessKeyId = process.env.S3_ACCESS_KEY_ID
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY

  if (!accessKeyId || !secretAccessKey) {
    return null
  }

  const { host, canonicalUri, baseUrl } = resolveS3Target(fileKey)

  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.substring(0, 8)
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`
  const signedHeaders = 'host;x-amz-content-sha256'
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${EMPTY_PAYLOAD_SHA256}\n`
  const canonicalRequest = `GET\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${EMPTY_PAYLOAD_SHA256}`
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${sha256Hex(canonicalRequest)}`

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp)
  const kRegion = hmacSha256(kDate, region)
  const kService = hmacSha256(kRegion, 's3')
  const kSigning = hmacSha256(kService, 'aws4_request')
  const signature = hmacSha256(kSigning, stringToSign).toString('hex')

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`

  const response = await fetch(`${baseUrl}${canonicalUri}`, {
    method: 'GET',
    headers: {
      Authorization: authorization,
      'x-amz-content-sha256': EMPTY_PAYLOAD_SHA256,
    },
  })

  if (response.status === 404) return null
  if (!response.ok) {
    throw new Error(`Object storage read failed with status ${response.status}`)
  }

  return new Uint8Array(await response.arrayBuffer())
}

/**
 * Reads a stored document object through the configured backend.
 * Uses the local mock object store when object storage is not configured
 * (development / CI / Playwright), otherwise a server-side signed S3 GET.
 */
export async function readDocumentObject(fileKey: string): Promise<Uint8Array | null> {
  if (isMockStorageEnabled()) {
    return readMockObject(fileKey)
  }
  return fetchS3Object(fileKey)
}

export type DeleteDocumentObjectStatus =
  | 'DELETED'
  | 'FAILED'
  | 'SKIPPED_INVALID_KEY'
  | 'SKIPPED_LIVE_S3'

export interface DeleteDocumentObjectResult {
  status: DeleteDocumentObjectStatus
  backend: 'mock' | 's3' | 'none'
  error?: string
}

/**
 * Safely cleans up a document object after verifying it belongs to one of the
 * caller's allowed owner namespaces. Permanent live S3 DELETE is intentionally
 * disabled pending Owner retention policy approval.
 */
export async function deleteDocumentObject(
  fileKey: string,
  allowedPrefixes: string[]
): Promise<DeleteDocumentObjectResult> {
  if (!isOwnedDocumentFileKey(fileKey, allowedPrefixes)) {
    return {
      status: 'SKIPPED_INVALID_KEY',
      backend: 'none',
      error: 'Storage key outside allowed owner namespace',
    }
  }

  if (isMockStorageEnabled()) {
    try {
      const deleted = deleteMockObject(fileKey)
      if (deleted) {
        return { status: 'DELETED', backend: 'mock' }
      }
      return {
        status: 'FAILED',
        backend: 'mock',
        error: 'Local mock storage object could not be deleted',
      }
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err)
      const scrubbed = rawMessage.includes(fileKey)
        ? rawMessage.replaceAll(fileKey, '<redacted-key>')
        : rawMessage
      return {
        status: 'FAILED',
        backend: 'mock',
        error: redactSensitiveText(scrubbed),
      }
    }
  }

  // Destructive live S3 DELETE is pending Owner retention policy approval.
  return {
    status: 'SKIPPED_LIVE_S3',
    backend: 's3',
    error: 'Live S3 deletion pending Owner retention policy approval',
  }
}
