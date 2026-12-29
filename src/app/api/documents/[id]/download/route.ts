import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { readDocumentObject } from '@/lib/s3'
import { assertDocumentReadable } from '@/lib/documents/access'
import {
  MAX_DOCUMENT_SIZE,
  isAllowedDocumentMime,
  isInlineViewableMime,
  sanitizeDocumentFileName,
} from '@/lib/documents/constants'

/**
 * GET /api/documents/[id]/download
 *
 * Streams a stored document to an authorized caller.
 *
 * Security rules:
 * - The client only ever supplies a document ID. The storage key is resolved
 *   on the server from the database, so a client can never select an arbitrary
 *   object in the bucket.
 * - Every request is authenticated and authorized against the existing
 *   ownerType / ownerId / company-scope rules.
 * - Missing, out-of-scope and unauthorized IDs all fail with the same 404 so
 *   the existence of another employee's document is never disclosed.
 * - No storage key, bucket URL or signed URL is returned to the client.
 */

const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await params

    // Fail closed for anything that is not a plain document identifier.
    if (!id || !DOCUMENT_ID_PATTERN.test(id)) {
      throw new ApiError(404, 'Document not found')
    }

    const document = await db.document.findUnique({ where: { id } })
    if (!document || document.deletedAt) {
      throw new ApiError(404, 'Document not found')
    }

    await assertDocumentReadable(auth, document)

    const bytes = await readDocumentObject(document.fileKey)
    if (!bytes || bytes.byteLength === 0) {
      throw new ApiError(404, 'Document file is not available')
    }
    if (bytes.byteLength > MAX_DOCUMENT_SIZE) {
      throw new ApiError(413, 'Document exceeds the maximum allowed size')
    }

    // Only MIME types from the upload allowlist may be served; anything else is
    // delivered as an opaque binary download.
    const mime = isAllowedDocumentMime(document.mime)
      ? document.mime.trim().toLowerCase()
      : 'application/octet-stream'
    const inline = isInlineViewableMime(mime)
    const fileName = sanitizeDocumentFileName(document.fileName)

    await logAudit(
      db,
      auth.userId,
      AUDIT_ACTIONS.DOCUMENT_DOWNLOAD,
      'Document',
      document.id,
      {
        ownerType: document.ownerType,
        ownerId: document.ownerId,
        type: document.type,
        fileName: document.fileName,
        delivery: inline ? 'inline' : 'attachment',
      }
    )

    return new Response(Uint8Array.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store, max-age=0',
        Pragma: 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    })
  })
}
