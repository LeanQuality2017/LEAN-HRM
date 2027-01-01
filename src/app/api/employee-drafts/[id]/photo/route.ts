import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { EMPLOYEE_DRAFT_STATUS, ROLES } from '@/lib/constants'
import {
  deleteMockObject,
  isMockStorageEnabled,
  readMockObject,
  writeMockObject,
} from '@/lib/documents/mock-storage'
import {
  ALLOWED_PHOTO_MIMES,
  detectImageMime,
  MAX_PHOTO_BYTES,
} from '@/lib/employees/registration'

const EXT_BY_MIME: Record<(typeof ALLOWED_PHOTO_MIMES)[number], string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

function parseExpectedVersion(raw: string | FormDataEntryValue | null): number {
  if (typeof raw !== 'string') {
    throw new ApiError(400, 'expectedVersion is required')
  }
  const parsed = Number.parseInt(raw.trim(), 10)
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new ApiError(400, 'expectedVersion must be a positive integer')
  }
  return parsed
}

async function parsePhotoFormData(req: Request): Promise<FormData> {
  const rawContentType = req.headers.get('content-type') ?? ''
  const mediaType = rawContentType.split(';', 1)[0].trim().toLowerCase()
  if (mediaType !== 'multipart/form-data') {
    throw new ApiError(400, 'Content-Type must be multipart/form-data')
  }
  const hasBoundary = /;\s*boundary\s*=\s*(?:"[^"]+"|[^\s;]+)/i.test(rawContentType)
  if (!hasBoundary) {
    throw new ApiError(400, 'Invalid multipart/form-data request: missing boundary')
  }
  try {
    return await req.formData()
  } catch (err) {
    if (err instanceof TypeError) {
      throw new ApiError(400, 'Invalid multipart/form-data body')
    }
    throw err
  }
}

function safeDeleteMock(fileKey: string | null | undefined) {
  if (!fileKey || !isMockStorageEnabled()) return
  try {
    deleteMockObject(fileKey)
  } catch {
    // Non-fatal cleanup
  }
}

// GET /api/employee-drafts/[id]/photo - SUPER_ADMIN only private photo preview
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    const draft = await db.employeeRegistrationDraft.findUnique({
      where: { id },
      select: { photoFileKey: true, photoMime: true },
    })
    if (!draft?.photoFileKey || !draft.photoMime) {
      throw new ApiError(404, 'Photo not found')
    }
    if (!isMockStorageEnabled()) {
      throw new ApiError(503, 'Photo storage is not configured in this environment')
    }
    const bytes = readMockObject(draft.photoFileKey)
    if (!bytes) throw new ApiError(404, 'Photo file not found')

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': draft.photoMime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}

// POST /api/employee-drafts/[id]/photo - SUPER_ADMIN only upload/replace photo with version guard
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isMockStorageEnabled()) {
      throw new ApiError(503, 'Photo storage is not configured in this environment')
    }

    const { id } = await context.params
    const form = await parsePhotoFormData(req)
    const expectedVersion = parseExpectedVersion(form.get('expectedVersion'))

    const file = form.get('file')
    if (!(file instanceof File)) {
      throw new ApiError(400, 'Image file is required')
    }
    if (file.size === 0) {
      throw new ApiError(400, 'Uploaded image is empty')
    }
    if (file.size > MAX_PHOTO_BYTES) {
      throw new ApiError(413, 'Profile photo must be 2 MB or smaller')
    }

    const bytes = new Uint8Array(await file.arrayBuffer())
    const detectedMime = detectImageMime(bytes)
    if (!detectedMime) {
      throw new ApiError(400, 'Only valid PNG, JPEG, or WebP images are allowed')
    }

    const draft = await db.employeeRegistrationDraft.findUnique({
      where: { id },
      select: { id: true, status: true, version: true, photoFileKey: true },
    })
    if (!draft) throw new ApiError(404, 'Draft not found')
    if (draft.status !== EMPLOYEE_DRAFT_STATUS.DRAFT) {
      throw new ApiError(409, 'Submitted drafts cannot be modified')
    }
    if (draft.version !== expectedVersion) {
      throw new ApiError(
        409,
        'Draft was updated in another tab or session. Reload latest before uploading photo.',
        { code: 'STALE_DRAFT', currentVersion: draft.version }
      )
    }

    const ext = EXT_BY_MIME[detectedMime]
    const fileKey = `employee-photos/draft-${draft.id}/${crypto.randomUUID()}.${ext}`
    writeMockObject(fileKey, bytes)

    try {
      const updatedVersion = await db.$transaction(async (tx) => {
        const res = await tx.employeeRegistrationDraft.updateMany({
          where: {
            id: draft.id,
            status: EMPLOYEE_DRAFT_STATUS.DRAFT,
            version: expectedVersion,
          },
          data: {
            photoFileKey: fileKey,
            photoMime: detectedMime,
            photoSize: bytes.byteLength,
            version: { increment: 1 },
            updatedById: auth.userId,
          },
        })
        if (res.count === 0) {
          const latest = await tx.employeeRegistrationDraft.findUnique({
            where: { id: draft.id },
            select: { status: true, version: true },
          })
          throw new ApiError(
            409,
            latest?.status === EMPLOYEE_DRAFT_STATUS.CONVERTED
              ? 'Submitted drafts cannot be modified'
              : 'Draft was updated in another tab or session. Reload latest before uploading photo.',
            { code: 'STALE_DRAFT', currentVersion: latest?.version ?? draft.version }
          )
        }
        return expectedVersion + 1
      })

      // Delete old file only after DB atomically commits the new key
      if (draft.photoFileKey && draft.photoFileKey !== fileKey) {
        safeDeleteMock(draft.photoFileKey)
      }

      return Response.json({
        ok: true,
        data: {
          hasPhoto: true,
          photoMime: detectedMime,
          photoSize: bytes.byteLength,
          version: updatedVersion,
        },
      })
    } catch (err) {
      // Remove orphaned newly-written file on race failure or DB error
      safeDeleteMock(fileKey)
      throw err
    }
  })
}

// DELETE /api/employee-drafts/[id]/photo?expectedVersion=... - SUPER_ADMIN only remove photo with version guard
export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    const url = new URL(req.url)
    const expectedVersion = parseExpectedVersion(url.searchParams.get('expectedVersion'))

    const draft = await db.employeeRegistrationDraft.findUnique({
      where: { id },
      select: { id: true, status: true, version: true, photoFileKey: true },
    })
    if (!draft) throw new ApiError(404, 'Draft not found')
    if (draft.status !== EMPLOYEE_DRAFT_STATUS.DRAFT) {
      throw new ApiError(409, 'Submitted drafts cannot be modified')
    }
    if (draft.version !== expectedVersion) {
      throw new ApiError(
        409,
        'Draft was updated in another tab or session. Reload latest before removing photo.',
        { code: 'STALE_DRAFT', currentVersion: draft.version }
      )
    }

    const updatedVersion = await db.$transaction(async (tx) => {
      const res = await tx.employeeRegistrationDraft.updateMany({
        where: {
          id: draft.id,
          status: EMPLOYEE_DRAFT_STATUS.DRAFT,
          version: expectedVersion,
        },
        data: {
          photoFileKey: null,
          photoMime: null,
          photoSize: null,
          version: { increment: 1 },
          updatedById: auth.userId,
        },
      })
      if (res.count === 0) {
        const latest = await tx.employeeRegistrationDraft.findUnique({
          where: { id: draft.id },
          select: { status: true, version: true },
        })
        throw new ApiError(
          409,
          latest?.status === EMPLOYEE_DRAFT_STATUS.CONVERTED
            ? 'Submitted drafts cannot be modified'
            : 'Draft was updated in another tab or session. Reload latest before removing photo.',
          { code: 'STALE_DRAFT', currentVersion: latest?.version ?? draft.version }
        )
      }
      return expectedVersion + 1
    })

    // Only delete file after DB commit; finalized employees keep their own photoFileKey untouched
    safeDeleteMock(draft.photoFileKey)

    return Response.json({
      ok: true,
      data: {
        hasPhoto: false,
        version: updatedVersion,
      },
    })
  })
}
