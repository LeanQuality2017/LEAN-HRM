import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildMockUploadUrl,
  isMockStorageEnabled,
  mockStorageRoot,
  readMockObject,
  resolveMockObjectPath,
  verifyMockUploadToken,
  writeMockObject,
} from '@/lib/documents/mock-storage'
import {
  isAllowedDocumentMime,
  isInlineViewableMime,
  sanitizeDocumentFileName,
} from '@/lib/documents/constants'
import { generatePresignedPutUrl } from '@/lib/s3'

const ORIGINAL_ENV = { ...process.env }
let tempDir = ''

describe('Mock object storage (no external S3 credentials)', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV }
    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY
    delete process.env.DISABLE_MOCK_STORAGE
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unihr-mock-test-'))
    process.env.MOCK_STORAGE_DIR = tempDir
  })

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // best effort cleanup
    }
  })

  it('is enabled without credentials and disabled when credentials or production mode apply', () => {
    expect(isMockStorageEnabled()).toBe(true)

    process.env.S3_ACCESS_KEY_ID = 'key'
    process.env.S3_SECRET_ACCESS_KEY = 'secret'
    expect(isMockStorageEnabled()).toBe(false)

    delete process.env.S3_ACCESS_KEY_ID
    delete process.env.S3_SECRET_ACCESS_KEY
    process.env.DISABLE_MOCK_STORAGE = 'true'
    expect(isMockStorageEnabled()).toBe(false)

    delete process.env.DISABLE_MOCK_STORAGE
    vi.stubEnv('NODE_ENV', 'production')
    expect(isMockStorageEnabled()).toBe(false)
    vi.unstubAllEnvs()
  })

  it('never resolves an object path outside the mock root', () => {
    expect(resolveMockObjectPath('employees/emp_1/id_proof/1700000000-abcdefabcdef.pdf')).toContain(
      path.resolve(tempDir)
    )
    expect(resolveMockObjectPath('../../etc/passwd')).toBeNull()
    expect(resolveMockObjectPath('employees/../../escape.pdf')).toBeNull()
    expect(resolveMockObjectPath('/absolute/path.pdf')).toBeNull()
    expect(resolveMockObjectPath('windows\\path.pdf')).toBeNull()
    expect(resolveMockObjectPath('bad key;rm -rf.pdf')).toBeNull()
    expect(resolveMockObjectPath('')).toBeNull()
  })

  it('stores and reads back object bytes', () => {
    const key = 'employees/emp_1/id_proof/1700000000-abcdefabcdef.pdf'
    const bytes = new Uint8Array([1, 2, 3, 4, 5])

    expect(readMockObject(key)).toBeNull()
    writeMockObject(key, bytes)
    const stored = readMockObject(key)
    expect(stored).not.toBeNull()
    expect(Array.from(stored as Uint8Array)).toEqual([1, 2, 3, 4, 5])
    expect(mockStorageRoot()).toBe(tempDir)
  })

  it('signs mock upload URLs and rejects tampered or expired tokens', () => {
    const key = 'employees/emp_1/id_proof/1700000000-abcdefabcdef.pdf'
    const url = new URL(buildMockUploadUrl(key), 'http://localhost:3001')

    expect(url.pathname).toBe('/api/documents/mock-upload')
    expect(url.searchParams.get('key')).toBe(key)
    expect(url.searchParams.get('mock')).toBe('true')

    const exp = url.searchParams.get('exp') as string
    const sig = url.searchParams.get('sig') as string
    expect(verifyMockUploadToken(key, exp, sig)).toBe(true)
    expect(verifyMockUploadToken(`${key}-tampered`, exp, sig)).toBe(false)
    expect(verifyMockUploadToken(key, exp, 'deadbeef')).toBe(false)
    expect(verifyMockUploadToken(key, '1', sig)).toBe(false)
    expect(verifyMockUploadToken(key, exp, '')).toBe(false)
  })

  it('points the simulated presigned upload at the same-origin mock endpoint', () => {
    const key = 'employees/emp_1/resume/1700000000-abcdefabcdef.pdf'
    const result = generatePresignedPutUrl(key, 'application/pdf')

    expect(result.isSimulated).toBe(true)
    expect(result.uploadUrl.startsWith('/api/documents/mock-upload')).toBe(true)
    expect(result.uploadUrl).toContain('mock=true')
    expect(result.uploadUrl).toContain(key)
  })
})

describe('Document delivery policy', () => {
  it('only allows the upload allowlist MIME types', () => {
    expect(isAllowedDocumentMime('application/pdf')).toBe(true)
    expect(isAllowedDocumentMime('text/csv')).toBe(true)
    expect(isAllowedDocumentMime('text/html')).toBe(false)
    expect(isAllowedDocumentMime('image/svg+xml')).toBe(false)
    expect(isAllowedDocumentMime(null)).toBe(false)
  })

  it('marks only safe browser-viewable types as inline', () => {
    expect(isInlineViewableMime('application/pdf')).toBe(true)
    expect(isInlineViewableMime('image/png')).toBe(true)
    expect(isInlineViewableMime('image/jpeg')).toBe(true)
    expect(isInlineViewableMime('image/webp')).toBe(true)
    expect(isInlineViewableMime('text/csv')).toBe(false)
    expect(isInlineViewableMime('application/zip')).toBe(false)
    expect(isInlineViewableMime('application/msword')).toBe(false)
    expect(isInlineViewableMime(undefined)).toBe(false)
  })

  it('sanitizes stored file names for safe Content-Disposition usage', () => {
    expect(sanitizeDocumentFileName('../../../etc/passwd')).toBe('passwd')
    expect(sanitizeDocumentFileName('my resume (1).pdf')).toBe('my_resume__1_.pdf')
    expect(sanitizeDocumentFileName('...')).toBe('document')
    expect(sanitizeDocumentFileName(null)).toBe('document')
    expect(sanitizeDocumentFileName('a"b\r\nc.pdf')).toBe('a_b__c.pdf')
  })
})
