import {
  MAX_DOCUMENT_SIZE,
  formatFileSize,
  isAllowedDocumentMime,
} from '@/lib/documents/constants'

export function shouldUploadBytes(uploadUrl: string): boolean {
  try {
    const url = new URL(uploadUrl, window.location.origin)
    const isMock = url.searchParams.get('mock') === 'true'
    if (!isMock) return true
    return url.origin === window.location.origin
  } catch {
    return false
  }
}

export function putFileWithProgress(
  uploadUrl: string,
  headers: Record<string, string>,
  file: File,
  onProgress: (percent: number | null) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', uploadUrl, true)
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v)
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      } else {
        onProgress(null)
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100)
        resolve()
      } else {
        reject(new Error(`Storage upload failed (HTTP ${xhr.status})`))
      }
    }
    xhr.onerror = () => reject(new Error('Network error during file upload'))
    xhr.send(file)
  })
}

export function validateClientDocumentFile(file: File): string | null {
  if (file.size <= 0) {
    return 'Selected file is empty.'
  }
  if (file.size > MAX_DOCUMENT_SIZE) {
    return `File exceeds the ${formatFileSize(MAX_DOCUMENT_SIZE)} maximum upload size.`
  }
  if (!file.type || !isAllowedDocumentMime(file.type)) {
    return 'Unsupported file type. Allowed: PDF, PNG, JPG, WEBP, DOC, DOCX, CSV, ZIP.'
  }
  return null
}

export async function downloadOrPreviewStudentDocument(
  docId: string,
  fileName: string | null | undefined,
  mode: 'preview' | 'download'
): Promise<void> {
  const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/download`, {
    cache: 'no-store',
  })
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(json.error || 'Could not retrieve document.')
  }

  const disposition = (res.headers.get('Content-Disposition') || '').toLowerCase()
  const objectUrl = URL.createObjectURL(await res.blob())

  if (mode === 'preview' && disposition.startsWith('inline')) {
    const tab = window.open(objectUrl, '_blank')
    if (tab) {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
      return
    }
  }

  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = fileName || 'document'
  anchor.rel = 'noopener noreferrer'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000)
}
