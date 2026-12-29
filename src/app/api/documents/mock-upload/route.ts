import { db } from '@/lib/db'
import { handle, ApiError } from '@/lib/api-auth'
import { MAX_DOCUMENT_SIZE } from '@/lib/documents/constants'
import {
  isMockStorageEnabled,
  verifyMockUploadToken,
  writeMockObject,
} from '@/lib/documents/mock-storage'

/**
 * PUT /api/documents/mock-upload
 *
 * Local-only object storage endpoint used when no S3-compatible credentials are
 * configured (development, CI, Playwright). It stands in for the S3 presigned PUT
 * so the bytes of an uploaded document are really persisted and can be read back
 * through `GET /api/documents/[id]/download`.
 *
 * Safety rules:
 * - Disabled entirely when object storage is configured or in production.
 * - Requires the signed, expiring token handed out by `POST /api/documents/presign`.
 * - The object key must belong to an existing Document record.
 * - The payload may never exceed the declared size or the 15 MB policy limit.
 */
export async function PUT(req: Request) {
  return handle(async () => {
    if (!isMockStorageEnabled()) {
      throw new ApiError(404, 'Not found')
    }

    const url = new URL(req.url)
    const fileKey = url.searchParams.get('key') ?? ''
    const expiresAt = url.searchParams.get('exp') ?? ''
    const signature = url.searchParams.get('sig') ?? ''

    if (!verifyMockUploadToken(fileKey, expiresAt, signature)) {
      throw new ApiError(403, 'Forbidden: invalid or expired upload token')
    }

    const document = await db.document.findUnique({
      where: { fileKey },
      select: { id: true, size: true, deletedAt: true },
    })
    if (!document || document.deletedAt) {
      throw new ApiError(404, 'Document not found')
    }

    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.byteLength === 0) {
      throw new ApiError(400, 'Uploaded file is empty')
    }
    if (bytes.byteLength > MAX_DOCUMENT_SIZE) {
      throw new ApiError(413, 'Uploaded file exceeds the maximum allowed size')
    }
    if (bytes.byteLength > document.size) {
      throw new ApiError(400, 'Uploaded file exceeds the declared document size')
    }

    writeMockObject(fileKey, bytes)

    return Response.json({ ok: true, stored: bytes.byteLength })
  })
}
