'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import {
  AlertCircle,
  CheckCircle2,
  Download as DownloadIcon,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react'
import { fmtDate } from '@/lib/constants'
import {
  ALLOWED_MIME_TYPES,
  DOCUMENT_ACCEPT_STRING,
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPES,
  MAX_DOCUMENT_SIZE,
  formatFileSize,
  isInlineViewableMime,
  type DocumentType,
} from '@/lib/documents/constants'

interface DocumentItem {
  id: string
  type: string
  fileName: string | null
  mime: string
  size: number
  expiryDate: string | null
  createdAt: string
  uploader?: {
    id: string
    name: string
  } | null
}

function isAllowedMime(mime: string): boolean {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime.trim().toLowerCase())
}

/**
 * The upload target is either a real object-storage presigned URL or, when no
 * credentials are configured, the app's own same-origin mock storage endpoint.
 * Same-origin mock targets must actually receive the bytes so the document can
 * be read back later; external simulated targets are skipped.
 */
function shouldUploadBytes(uploadUrl: string): boolean {
  try {
    const url = new URL(uploadUrl, window.location.origin)
    const isMock = url.searchParams.get('mock') === 'true'
    if (!isMock) return true
    return url.origin === window.location.origin
  } catch {
    return false
  }
}

/** Saves an already retrieved file to the user's device. */
function triggerBlobDownload(objectUrl: string, fileName: string) {
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = fileName
  anchor.rel = 'noopener noreferrer'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000)
}

export function EmployeeDocumentsPanel({
  employeeId,
  employeeName,
  employeeCode,
  readOnly = false,
}: {
  employeeId: string
  employeeName?: string
  employeeCode?: string
  readOnly?: boolean
}) {
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  const [docType, setDocType] = useState<DocumentType>('ID_PROOF')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [expiryDate, setExpiryDate] = useState('')
  const [uploading, setUploading] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyDocId, setBusyDocId] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const loadDocuments = useCallback(async () => {
    setLoading(true)
    setListError(null)
    try {
      const params = new URLSearchParams({
        ownerType: 'EMPLOYEE',
        ownerId: employeeId,
        page: '1',
        pageSize: '25',
      })
      const res = await fetch(`/api/documents?${params.toString()}`, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setDocuments([])
        setTotal(0)
        setListError(json.error || 'Failed to load documents. Try again.')
        return
      }
      setDocuments(Array.isArray(json.data) ? json.data : [])
      setTotal(typeof json.total === 'number' ? json.total : 0)
    } catch {
      setDocuments([])
      setTotal(0)
      setListError('Network error while loading documents. Try again.')
    } finally {
      setLoading(false)
    }
  }, [employeeId])

  useEffect(() => {
    void loadDocuments()
  }, [loadDocuments])

  async function handleUpload(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    setUploadSuccess(null)

    if (!selectedFile) {
      setFormError('Select a file to upload.')
      return
    }
    if (selectedFile.size <= 0) {
      setFormError('Selected file is empty.')
      return
    }
    if (selectedFile.size > MAX_DOCUMENT_SIZE) {
      setFormError('File exceeds the 15 MB maximum size limit.')
      return
    }
    if (!selectedFile.type || !isAllowedMime(selectedFile.type)) {
      setFormError('Unsupported file type. Allowed: PDF, PNG, JPG, WEBP, DOC, DOCX, CSV, ZIP.')
      return
    }

    setUploading(true)
    try {
      const presignRes = await fetch('/api/documents/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerType: 'EMPLOYEE',
          ownerId: employeeId,
          type: docType,
          mime: selectedFile.type,
          size: selectedFile.size,
          fileName: selectedFile.name,
          expiryDate: expiryDate || null,
        }),
      })
      const presignJson = await presignRes.json().catch(() => ({}))
      if (!presignRes.ok) {
        const msg = presignJson.error || 'Failed to prepare document upload.'
        setFormError(msg)
        toast({ title: 'Upload failed', description: msg, variant: 'destructive' })
        return
      }

      const uploadUrl: string | undefined = presignJson.data?.uploadUrl
      const headers: Record<string, string> | undefined = presignJson.data?.headers
      if (uploadUrl && shouldUploadBytes(uploadUrl)) {
        const putRes = await fetch(uploadUrl, {
          method: 'PUT',
          headers: headers ?? { 'Content-Type': selectedFile.type },
          body: selectedFile,
        })
        if (!putRes.ok) {
          const msg = 'Object storage upload failed. Try again.'
          setFormError(msg)
          toast({ title: 'Upload failed', description: msg, variant: 'destructive' })
          return
        }
      }

      const uploadedName = presignJson.data?.document?.fileName || selectedFile.name
      setUploadSuccess(`Uploaded ${uploadedName}`)
      toast({ title: 'Document uploaded', description: uploadedName })
      setSelectedFile(null)
      setExpiryDate('')
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      await loadDocuments()
    } catch {
      const msg = 'Network error while uploading document. Try again.'
      setFormError(msg)
      toast({ title: 'Upload failed', description: msg, variant: 'destructive' })
    } finally {
      setUploading(false)
    }
  }

  /**
   * Retrieves a stored document through the secure, document-ID based endpoint.
   * The storage location is never known to the browser: only the document ID is
   * used, and the endpoint answers with the file bytes (or a safe error).
   */
  async function handleDocumentAction(doc: DocumentItem) {
    setActionError(null)
    setBusyDocId(doc.id)
    const endpoint = `/api/documents/${encodeURIComponent(doc.id)}/download`
    try {
      const res = await fetch(endpoint, { cache: 'no-store' })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        setActionError(json.error || 'Could not retrieve this document. Try again.')
        return
      }

      const disposition = (res.headers.get('Content-Disposition') || '').toLowerCase()
      const objectUrl = URL.createObjectURL(await res.blob())

      if (disposition.startsWith('inline')) {
        // Safe browser-viewable types are previewed in a separate tab.
        const previewTab = window.open(objectUrl, '_blank')
        if (!previewTab) {
          triggerBlobDownload(objectUrl, doc.fileName || 'document')
          setActionError('The preview tab was blocked, so the file was downloaded instead.')
          return
        }
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
        return
      }

      // Every other allowed type is forced to download.
      triggerBlobDownload(objectUrl, doc.fileName || 'document')
    } catch {
      setActionError('Network error while retrieving the document. Try again.')
    } finally {
      setBusyDocId(null)
    }
  }

  const typeSelectId = `doc-type-${employeeId}`
  const fileInputId = `doc-file-${employeeId}`
  const expiryInputId = `doc-expiry-${employeeId}`
  const formErrorId = `doc-upload-error-${employeeId}`
  const actionErrorId = `doc-action-error-${employeeId}`

  return (
    <div className="space-y-4">
      {(employeeName || employeeCode) && (
        <div className="text-xs text-muted-foreground">
          {employeeName && <span className="font-medium text-foreground">{employeeName}</span>}
          {employeeName && employeeCode && <span> · </span>}
          {employeeCode && <span className="font-mono">{employeeCode}</span>}
        </div>
      )}

      {listError && (
        <div
          role="alert"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive bg-destructive/10 p-3 rounded-lg border border-destructive"
        >
          <div className="flex items-center gap-1.5">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{listError}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadDocuments()}
            className="min-h-11 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Retry
          </Button>
        </div>
      )}

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div aria-busy="true" className="p-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading documents...</span>
            </div>
          ) : documents.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground space-y-1">
              <FileText className="h-8 w-8 mx-auto mb-2 opacity-40" />
              <p className="font-medium text-foreground">No documents uploaded</p>
              {!readOnly && (
                <p className="text-xs">Upload a PDF, image, Word document, CSV, or ZIP file (max 15 MB).</p>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[45vh] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted/80 backdrop-blur z-10 text-left">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Document</th>
                    <th scope="col" className="px-3 py-2 font-medium">Type</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">Size</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">Uploaded</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">Expiry</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((doc) => (
                    <tr key={doc.id} className="border-t border-border hover:bg-muted/40">
                      <td className="px-3 py-2">
                        <div className="font-medium break-all">{doc.fileName || 'document'}</div>
                        <div className="text-xs text-muted-foreground">
                          {doc.mime}
                          {doc.uploader?.name ? ` · ${doc.uploader.name}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-xs font-medium whitespace-nowrap">
                        {DOCUMENT_TYPE_LABELS[doc.type as DocumentType] ?? doc.type}
                      </td>
                      <td className="px-3 py-2 text-right text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatFileSize(doc.size)}
                      </td>
                      <td className="px-3 py-2 text-right text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {fmtDate(doc.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-right text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {doc.expiryDate ? fmtDate(doc.expiryDate) : '-'}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11 text-xs"
                          disabled={busyDocId === doc.id}
                          aria-label={`${isInlineViewableMime(doc.mime) ? 'View' : 'Download'} ${doc.fileName || 'document'}`}
                          onClick={() => void handleDocumentAction(doc)}
                        >
                          {busyDocId === doc.id ? (
                            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                          ) : isInlineViewableMime(doc.mime) ? (
                            <Eye className="h-3.5 w-3.5 mr-1.5" />
                          ) : (
                            <DownloadIcon className="h-3.5 w-3.5 mr-1.5" />
                          )}
                          {isInlineViewableMime(doc.mime) ? 'View' : 'Download'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {actionError && (
        <div
          id={actionErrorId}
          role="alert"
          aria-live="polite"
          className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2.5 rounded-lg border border-destructive"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span>
          {documents.length === 0
            ? 'Showing 0 to 0 of 0 records'
            : `Showing 1 to ${documents.length} of ${total} records`}
        </span>
        <span>
          {readOnly
            ? 'Read-only view. Secure preview and download are enabled.'
            : 'Secure preview and download are enabled. Editing and deletion are not available.'}
        </span>
      </div>

      {!readOnly && (
      <form onSubmit={handleUpload} className="space-y-3 border-t border-border pt-4">
        <div className="text-sm font-medium">Upload Document</div>

        {formError && (
          <div
            id={formErrorId}
            role="alert"
            aria-live="polite"
            className="flex items-center gap-1.5 text-xs text-destructive bg-destructive/10 p-2.5 rounded-lg border border-destructive"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {uploadSuccess && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-1.5 text-xs text-success bg-success/10 p-2.5 rounded-lg border border-success/30"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{uploadSuccess}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor={typeSelectId}>Document Type</Label>
            <Select name="type" value={docType} onValueChange={(v) => setDocType(v as DocumentType)}>
              <SelectTrigger id={typeSelectId} className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DOCUMENT_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {DOCUMENT_TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={expiryInputId}>Expiry Date (optional)</Label>
            <Input
              id={expiryInputId}
              name="expiryDate"
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="min-h-11"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={fileInputId}>File (max 15 MB)</Label>
          <Input
            ref={fileInputRef}
            id={fileInputId}
            name="file"
            type="file"
            accept={DOCUMENT_ACCEPT_STRING}
            aria-invalid={Boolean(formError)}
            aria-describedby={formError ? formErrorId : undefined}
            onChange={(e) => {
              setFormError(null)
              setUploadSuccess(null)
              setSelectedFile(e.target.files?.[0] ?? null)
            }}
            className="min-h-11 pt-2"
          />
        </div>

        <Button
          type="submit"
          disabled={uploading}
          className="w-full sm:w-auto min-h-11"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin mr-2" />
          ) : (
            <Upload className="h-4 w-4 mr-2" />
          )}
          Upload Document
        </Button>
      </form>
      )}
    </div>
  )
}
