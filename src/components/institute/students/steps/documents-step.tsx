'use client'

import { useEffect, useRef, useState, type DragEvent } from 'react'
import {
  AlertCircle,
  Download,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  DOCUMENT_ACCEPT_STRING,
  DOCUMENT_TYPE_LABELS,
  MAX_DOCUMENT_SIZE,
  formatFileSize,
  isInlineViewableMime,
  type DocumentType,
} from '@/lib/documents/constants'
import {
  STUDENT_DOCUMENT_UPLOAD_TYPES,
  getStudentResumeReadiness,
} from '@/lib/institute/student-documents-policy'
import {
  downloadOrPreviewStudentDocument,
  putFileWithProgress,
  shouldUploadBytes,
  validateClientDocumentFile,
} from '@/lib/institute/student-document-upload'
import { cn } from '@/lib/utils'
import type { DraftDocumentItem } from '../registration-types'
import {
  FieldWrapper,
  REG_OUTLINE_BUTTON_CLASS,
  REG_SELECT_TRIGGER_CLASS,
  SectionHeading,
} from '../form-primitives'

interface FailedUploadItem {
  id: string
  file: File
  docType: DocumentType
  error: string
  replaceTarget?: DraftDocumentItem | null
}

function extractErrorMessage(payload: unknown): string | undefined {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'error' in payload &&
    typeof payload.error === 'string'
  ) {
    return payload.error
  }
  return undefined
}

export function DocumentsStep({
  documents,
  ensureDraftPersisted,
  onDocumentsChange,
}: {
  documents: DraftDocumentItem[]
  ensureDraftPersisted: () => Promise<string | null>
  onDocumentsChange: (next: DraftDocumentItem[]) => void
}) {
  const [selectedType, setSelectedType] = useState<DocumentType>('RESUME')
  const [isDragging, setIsDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [uploadingFileName, setUploadingFileName] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [failedUploads, setFailedUploads] = useState<FailedUploadItem[]>([])
  const [busyDocId, setBusyDocId] = useState<string | null>(null)
  const [replacingDoc, setReplacingDoc] = useState<DraftDocumentItem | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)
  const documentsRef = useRef(documents)

  useEffect(() => {
    documentsRef.current = documents
  }, [documents])

  const resumeReadiness = getStudentResumeReadiness(
    documents.map((d) => ({
      id: d.id,
      type: d.type,
      fileName: d.fileName,
      mime: d.mime,
      size: d.size,
      createdAt: new Date(d.createdAt),
    }))
  )

  async function uploadSingleFile(
    file: File,
    docType: DocumentType,
    replaceTarget?: DraftDocumentItem | null
  ) {
    setUploadError(null)

    const validationError = validateClientDocumentFile(file)
    if (validationError) {
      setUploadError(validationError)
      return
    }

    setUploading(true)
    setUploadingFileName(file.name)
    setUploadProgress(0)

    let ownerDraftId: string | null = null
    let createdDocId: string | null = null
    let createdDocRef: DraftDocumentItem | null = null
    let oldDocDeleted = false

    try {
      ownerDraftId = await ensureDraftPersisted()
      if (!ownerDraftId) {
        throw new Error('Could not initialize registration draft before upload.')
      }

      const presignRes = await fetch('/api/documents/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerType: 'STUDENT_DRAFT',
          ownerId: ownerDraftId,
          type: docType,
          mime: file.type,
          size: file.size,
          fileName: file.name,
        }),
      })

      const presignJson = await presignRes.json().catch(() => ({}))
      if (!presignRes.ok) {
        throw new Error(presignJson.error || 'Failed to prepare upload.')
      }

      const createdDoc = presignJson.data?.document as DraftDocumentItem
      createdDocId = createdDoc.id
      createdDocRef = createdDoc
      const uploadUrl = presignJson.data?.uploadUrl as string | undefined
      const headers = (presignJson.data?.headers as Record<string, string> | undefined) ?? {
        'Content-Type': file.type,
      }

      if (uploadUrl && shouldUploadBytes(uploadUrl)) {
        await putFileWithProgress(uploadUrl, headers, file, (pct) => {
          setUploadProgress(pct)
        })
      }

      const currentDocs = documentsRef.current
      const activeReplaceTarget =
        replaceTarget && currentDocs.some((d) => d.id === replaceTarget.id)
          ? replaceTarget
          : null

      let nextDocs = [createdDoc, ...currentDocs.filter((d) => d.id !== createdDoc.id)]

      if (activeReplaceTarget) {
        const delRes = await fetch(
          `/api/student-drafts/${encodeURIComponent(ownerDraftId)}/documents/${encodeURIComponent(activeReplaceTarget.id)}`,
          {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: 'REPLACED', replacedById: createdDocId }),
          }
        )
        const delJson: unknown = await delRes.json().catch(() => ({}))
        if (!delRes.ok) {
          throw new Error(
            extractErrorMessage(delJson) ||
              'New file uploaded, but previous file could not be removed.'
          )
        }
        oldDocDeleted = true
        nextDocs = nextDocs.filter((d) => d.id !== activeReplaceTarget.id)
      }

      documentsRef.current = nextDocs
      onDocumentsChange(nextDocs)
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Upload failed.'
      // Only roll back newly registered Document metadata if the old document was not already deleted
      if (ownerDraftId && createdDocId && !oldDocDeleted) {
        const cleanupRes = await fetch(
          `/api/student-drafts/${encodeURIComponent(ownerDraftId)}/documents/${encodeURIComponent(createdDocId)}`,
          { method: 'DELETE' }
        ).catch(() => null)
        if (!cleanupRes || !cleanupRes.ok) {
          msg = `${msg} Cleanup of the incomplete upload record failed; please review the list below.`
          const retainedDoc = createdDocRef
          if (retainedDoc) {
            const synced = [
              retainedDoc,
              ...documentsRef.current.filter((d) => d.id !== retainedDoc.id),
            ]
            documentsRef.current = synced
            onDocumentsChange(synced)
          }
        }
      }
      setUploadError(msg)
      if (!oldDocDeleted) {
        setFailedUploads((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${file.name}`,
            file,
            docType,
            error: msg,
            replaceTarget,
          },
        ])
      }
    } finally {
      setUploading(false)
      setUploadingFileName(null)
      setUploadProgress(null)
      setReplacingDoc(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      if (replaceInputRef.current) replaceInputRef.current.value = ''
    }
  }

  async function handleRetryFailed(failedItem: FailedUploadItem) {
    if (uploading) return
    setFailedUploads((prev) => prev.filter((f) => f.id !== failedItem.id))
    await uploadSingleFile(
      failedItem.file,
      failedItem.docType,
      failedItem.replaceTarget ?? null
    )
  }

  async function handleRemoveDocument(doc: DraftDocumentItem) {
    setUploadError(null)
    setBusyDocId(doc.id)
    try {
      const ownerDraftId = doc.ownerId
      const res = await fetch(
        `/api/student-drafts/${encodeURIComponent(ownerDraftId)}/documents/${encodeURIComponent(doc.id)}`,
        { method: 'DELETE' }
      )
      const json: unknown = await res.json().catch(() => ({}))
      if (!res.ok) {
        setUploadError(extractErrorMessage(json) || 'Could not remove document.')
        return
      }
      onDocumentsChange(documents.filter((d) => d.id !== doc.id))
    } catch {
      setUploadError('Network error while removing document.')
    } finally {
      setBusyDocId(null)
    }
  }

  async function handlePreviewOrDownload(doc: DraftDocumentItem) {
    setUploadError(null)
    setBusyDocId(doc.id)
    try {
      await downloadOrPreviewStudentDocument(
        doc.id,
        doc.fileName,
        isInlineViewableMime(doc.mime) ? 'preview' : 'download'
      )
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Network error while retrieving document.'
      )
    } finally {
      setBusyDocId(null)
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setIsDragging(false)
    if (uploading) return
    const file = e.dataTransfer.files?.[0]
    if (file) {
      void uploadSingleFile(file, selectedType)
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Documents"
        subtitle="Upload student resume and supporting certificates (max 15 MB per file)."
      />

      {!resumeReadiness.hasResume && (
        <p
          role="status"
          className="text-[13px] font-medium text-[#92400E] dark:text-amber-400"
        >
          Resume required before placement.
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5 items-end">
        <FieldWrapper id="reg-doc-type" label="Document Category">
          <Select
            value={selectedType}
            onValueChange={(value) => setSelectedType(value as DocumentType)}
          >
            <SelectTrigger id="reg-doc-type" className={REG_SELECT_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STUDENT_DOCUMENT_UPLOAD_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {DOCUMENT_TYPE_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldWrapper>
      </div>

      {/* Drag and drop + browse input */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          if (!uploading) setIsDragging(true)
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={cn(
          'rounded-[6px] border border-dashed px-6 py-7 text-center transition-colors duration-150 motion-reduce:transition-none',
          isDragging
            ? 'border-[#B45309] bg-amber-50/40 dark:bg-amber-950/20'
            : 'border-[#D4D4D8] dark:border-input bg-background/50'
        )}
      >
        <input
          ref={fileInputRef}
          id="reg-doc-file-input"
          type="file"
          accept={DOCUMENT_ACCEPT_STRING}
          className="sr-only"
          disabled={uploading}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void uploadSingleFile(file, selectedType)
          }}
        />
        <input
          ref={replaceInputRef}
          id="reg-doc-replace-input"
          type="file"
          accept={DOCUMENT_ACCEPT_STRING}
          className="sr-only"
          disabled={uploading}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file && replacingDoc) {
              void uploadSingleFile(file, replacingDoc.type as DocumentType, replacingDoc)
            }
          }}
        />

        <Upload className="h-6 w-6 mx-auto mb-2.5 text-[#52525B] dark:text-muted-foreground" aria-hidden="true" />
        <p className="text-[14px] font-medium text-[#18181B] dark:text-foreground">
          Drop {DOCUMENT_TYPE_LABELS[selectedType]} here, or browse from device
        </p>
        <p className="text-[13px] text-[#52525B] dark:text-muted-foreground mt-1">
          PDF, PNG, JPG, WEBP, DOC, DOCX, CSV, or ZIP up to {formatFileSize(MAX_DOCUMENT_SIZE)}
        </p>

        <div className="mt-4">
          <Button
            type="button"
            variant="outline"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className={REG_OUTLINE_BUTTON_CLASS}
          >
            {uploading ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                {uploadProgress !== null
                  ? `Uploading ${uploadingFileName ?? ''} (${uploadProgress}%)`
                  : `Uploading ${uploadingFileName ?? ''}…`}
              </>
            ) : (
              'Browse Files'
            )}
          </Button>
        </div>

        {uploading && uploadProgress !== null && (
          <div className="mt-4 max-w-xs mx-auto">
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={uploadProgress}
              className="h-1.5 w-full rounded-full bg-muted overflow-hidden"
            >
              <div
                className="h-full bg-[#18181B] dark:bg-primary transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {uploadError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[6px] border border-[#B91C1C]/30 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px] text-[#B91C1C] dark:text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{uploadError}</span>
        </div>
      )}

      {failedUploads.length > 0 && (
        <div className="space-y-2">
          {failedUploads.map((failed) => (
            <div
              key={failed.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#B91C1C]/30 px-4 py-3 text-[13px]"
            >
              <div className="min-w-0">
                <div className="font-medium text-[#18181B] dark:text-foreground truncate">
                  {failed.file.name}
                </div>
                <div className="text-[#B91C1C] dark:text-destructive">{failed.error}</div>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleRetryFailed(failed)}
                className="min-h-10 h-10 rounded-[6px]"
              >
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Retry
              </Button>
            </div>
          ))}
        </div>
      )}

      {documents.length > 0 && (
        <div className="divide-y divide-border/60">
          {documents.map((doc) => {
            const canPreview = isInlineViewableMime(doc.mime)
            const busy = busyDocId === doc.id

            return (
              <div
                key={doc.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <FileText className="h-4 w-4 mt-1 shrink-0 text-[#52525B] dark:text-muted-foreground" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium text-[#18181B] dark:text-foreground truncate">
                      {doc.fileName || 'Document'}
                    </div>
                    <div className="text-[13px] text-[#52525B] dark:text-muted-foreground tabular-nums">
                      {DOCUMENT_TYPE_LABELS[doc.type as DocumentType] ?? doc.type} ·{' '}
                      {formatFileSize(doc.size)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || uploading}
                    onClick={() => void handlePreviewOrDownload(doc)}
                    className="min-h-11 px-3 text-[13px] font-medium"
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />
                    ) : canPreview ? (
                      <Eye className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                    ) : (
                      <Download className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                    )}
                    {canPreview ? 'Preview' : 'Download'}
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || uploading}
                    onClick={() => {
                      setReplacingDoc(doc)
                      replaceInputRef.current?.click()
                    }}
                    className="min-h-11 px-3 text-[13px] font-medium"
                  >
                    Replace
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || uploading}
                    onClick={() => void handleRemoveDocument(doc)}
                    className="min-h-11 px-3 text-[13px] font-medium text-[#B91C1C] dark:text-destructive hover:text-[#B91C1C]"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                    Remove
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
