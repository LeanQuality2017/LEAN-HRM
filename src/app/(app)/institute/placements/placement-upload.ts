import {
  putFileWithProgress,
  shouldUploadBytes,
  validateClientDocumentFile,
} from '@/lib/institute/student-document-upload'

export async function uploadPlacementDocument(params: {
  ownerType: 'EXTERNAL_CANDIDATE' | 'PLACEMENT_OFFER'
  ownerId: string
  type: 'RESUME' | 'OFFER_LETTER'
  file: File
}): Promise<string> {
  const validationError = validateClientDocumentFile(params.file)
  if (validationError) throw new Error(validationError)

  const presignRes = await fetch('/api/documents/presign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ownerType: params.ownerType,
      ownerId: params.ownerId,
      type: params.type,
      mime: params.file.type,
      size: params.file.size,
      fileName: params.file.name,
    }),
    cache: 'no-store',
  })

  const presignJson = (await presignRes.json().catch(() => ({}))) as {
    data?: {
      document?: { id: string }
      uploadUrl?: string
      headers?: Record<string, string>
    }
    error?: string
  }
  const documentId = presignJson.data?.document?.id
  if (!presignRes.ok || !documentId) {
    throw new Error(presignJson.error || 'Failed to prepare upload.')
  }

  const uploadUrl = presignJson.data?.uploadUrl
  if (uploadUrl && shouldUploadBytes(uploadUrl)) {
    const headers = presignJson.data?.headers ?? { 'Content-Type': params.file.type }
    await putFileWithProgress(uploadUrl, headers, params.file, () => undefined)
  }

  return documentId
}
