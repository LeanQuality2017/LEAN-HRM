'use client'

import { useRef, useState, type DragEvent } from 'react'
import {
  AlertCircle,
  CheckCircle2,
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
  RESUME_REQUIRED_REASON,
  STUDENT_DOCUMENT_UPLOAD_TYPES,
} from '@/lib/institute/student-documents-policy'
import {
  downloadOrPreviewStudentDocument,
  putFileWithProgress,
  shouldUploadBytes,
  validateClientDocumentFile,
} from '@/lib/institute/student-document-upload'
import {
  formatStudentCalendarDate,
  type StudentProfileDetail,
  type StudentProfileDocumentItem,
} from '@/lib/institute/student-profile-view'
import { cn } from '@/lib/utils'
import {
  FieldWrapper,
  REG_OUTLINE_BUTTON_CLASS,
  REG_SELECT_TRIGGER_CLASS,
} from '../form-primitives'
import { ConfirmRemoveDialog } from '../profile-edit/confirm-remove-dialog'
import {
  ProfileEmptyState,
  ProfileSectionHeading,
} from './profile-tab-primitives'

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

export function StudentDocumentsTab({
  student,
  isArchived,
  onDocumentsUpdated,
}: {
  student: StudentProfileDetail
  isArchived: boolean
  onDocumentsUpdated: (message: string) => Promise<void> | void
}) {
  const documents = student.documents ?? []
  const resumeAvailability = student.resumeAvailability
  const hasResume = Boolean(resumeAvailability?.hasResume)

  const [selectedType, setSelectedType] = useState<DocumentType>('RESUME')
  const [isDragging, setIsDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [uploadingFileName, setUploadingFileName] = useState<string | null>(null)
  const [busyDocId, setBusyDocId] = useState<string | null>(null)
  const [replacingDoc, setReplacingDoc] = useState<StudentProfileDocumentItem | null>(null)
  const [removingDoc, setRemovingDoc] = useState<StudentProfileDocumentItem | null>(null)
  const [isRemoving, setIsRemoving] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)

  async function uploadFile(
    file: File,
    docType: DocumentType,
    replaceTarget?: StudentProfileDocumentItem | null
  ) {
    if (uploading) return
    setActionError(null)
    const validationErr = validateClientDocumentFile(file)
    if (validationErr) {
      setActionError(validationErr)
      return
    }

    setUploading(true)
    setUploadingFileName(file.name)
    setUploadProgress(0)

    let createdDocId: string | null = null
    let oldDocDeleted = false
    try {
      const presignRes = await fetch('/api/documents/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerType: 'STUDENT',
          ownerId: student.id,
          type: docType,
          mime: file.type,
          size: file.size,
          fileName: file.name,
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

      if (!presignRes.ok || !presignJson.data?.document?.id) {
        throw new Error(presignJson.error || 'Failed to prepare upload.')
      }

      createdDocId = presignJson.data.document.id
      const uploadUrl = presignJson.data.uploadUrl
      const headers = presignJson.data.headers ?? { 'Content-Type': file.type }

      if (uploadUrl && shouldUploadBytes(uploadUrl)) {
        await putFileWithProgress(uploadUrl, headers, file, (pct) => {
          setUploadProgress(pct)
        })
      }

      if (replaceTarget) {
        const delRes = await fetch(
          `/api/students/${encodeURIComponent(student.id)}/documents/${encodeURIComponent(replaceTarget.id)}`,
          {
            method: 'DELETE',
            cache: 'no-store',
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
      }

      await onDocumentsUpdated(
        replaceTarget ? 'Document replaced' : 'Document uploaded'
      )
    } catch (err) {
      let msg =
        err instanceof Error
          ? err.message
          : replaceTarget
            ? oldDocDeleted
              ? 'Document was replaced, but refreshing the document list failed.'
              : 'Replacement failed; existing document was preserved.'
            : 'Upload failed.'
      // Only roll back the newly registered Document metadata if the old document was not already deleted
      if (createdDocId && !oldDocDeleted) {
        const cleanupRes = await fetch(
          `/api/students/${encodeURIComponent(student.id)}/documents/${encodeURIComponent(createdDocId)}`,
          { method: 'DELETE', cache: 'no-store' }
        ).catch(() => null)
        if (!cleanupRes || !cleanupRes.ok) {
          msg = `${msg} Cleanup of the incomplete upload record failed; please review the document list.`
        }
      }
      setActionError(msg)
    } finally {
      setUploading(false)
      setUploadingFileName(null)
      setUploadProgress(null)
      setReplacingDoc(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      if (replaceInputRef.current) replaceInputRef.current.value = ''
    }
  }

  async function handleViewOrDownload(
    doc: StudentProfileDocumentItem,
    mode: 'preview' | 'download'
  ) {
    setActionError(null)
    setBusyDocId(doc.id)
    try {
      await downloadOrPreviewStudentDocument(doc.id, doc.fileName, mode)
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Network error while retrieving document.'
      )
    } finally {
      setBusyDocId(null)
    }
  }

  async function handleConfirmRemove() {
    if (!removingDoc) return
    setIsRemoving(true)
    setActionError(null)
    try {
      const res = await fetch(
        `/api/students/${encodeURIComponent(student.id)}/documents/${encodeURIComponent(removingDoc.id)}`,
        { method: 'DELETE', cache: 'no-store' }
      )
      const json: unknown = await res.json().catch(() => ({}))
      setIsRemoving(false)
      setRemovingDoc(null)
      if (!res.ok) {
        setActionError(extractErrorMessage(json) || 'Could not remove document.')
        return
      }
    } catch (err: unknown) {
      setIsRemoving(false)
      setRemovingDoc(null)
      setActionError(
        err instanceof Error
          ? err.message
          : 'Network error while removing document.'
      )
      return
    }
    await onDocumentsUpdated('Document removed')
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setIsDragging(false)
    if (isArchived || uploading) return
    const file = e.dataTransfer.files?.[0]
    if (file) {
      void uploadFile(file, selectedType)
    }
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="resume-readiness-heading" className="space-y-3">
        <ProfileSectionHeading
          id="resume-readiness-heading"
          title="Resume Readiness"
        />

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between pb-2">
          <div className="flex items-start gap-2.5 min-w-0">
            {hasResume ? (
              <CheckCircle2
                className="h-4 w-4 mt-0.5 shrink-0 text-[#065F46] dark:text-[#00BC7D]"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className="h-4 w-4 mt-0.5 shrink-0 text-[#92400E] dark:text-amber-400"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 space-y-0.5">
              <p
                className={
                  hasResume
                    ? 'text-[14px] font-medium text-[#065F46] dark:text-[#00BC7D]'
                    : 'text-[14px] font-medium text-[#92400E] dark:text-amber-400'
                }
              >
                {hasResume
                  ? `Resume uploaded (${resumeAvailability?.resumeCount ?? 1})`
                  : 'Resume pending'}
              </p>
              <p className="text-[13px] text-[#64615D] dark:text-muted-foreground break-words">
                {hasResume && resumeAvailability?.latestResume
                  ? `Latest resume: ${resumeAvailability.latestResume.fileName || 'Resume'} (${formatFileSize(resumeAvailability.latestResume.size)})`
                  : resumeAvailability?.reason || RESUME_REQUIRED_REASON}
              </p>
            </div>
          </div>

          {hasResume && resumeAvailability?.latestResume?.createdAt && (
            <span className="shrink-0 tabular-nums text-[12px] text-[#64615D] dark:text-muted-foreground">
              Uploaded {formatStudentCalendarDate(resumeAvailability.latestResume.createdAt)}
            </span>
          )}
        </div>
      </section>

      {!isArchived && (
        <section aria-labelledby="upload-document-heading" className="space-y-4">
          <ProfileSectionHeading
            id="upload-document-heading"
            title="Upload Document"
          />

          <div className="grid grid-cols-1 sm:grid-cols-[240px_minmax(0,1fr)] gap-4 items-end">
            <FieldWrapper id="profile-doc-category" label="Document Category">
              <Select
                value={selectedType}
                onValueChange={(value) => setSelectedType(value as DocumentType)}
              >
                <SelectTrigger id="profile-doc-category" className={REG_SELECT_TRIGGER_CLASS}>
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

            <div
              onDragOver={(e) => {
                e.preventDefault()
                if (!uploading) setIsDragging(true)
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={cn(
                'rounded-[6px] border border-dashed px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition-colors duration-150 motion-reduce:transition-none',
                isDragging
                  ? 'border-[#B45309] bg-amber-50/40 dark:bg-amber-950/20'
                  : 'border-[#D4D4D8] dark:border-input bg-background/40'
              )}
            >
              <input
                ref={fileInputRef}
                id="profile-doc-file-input"
                type="file"
                accept={DOCUMENT_ACCEPT_STRING}
                className="sr-only"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void uploadFile(file, selectedType)
                }}
              />
              <input
                ref={replaceInputRef}
                id="profile-doc-replace-input"
                type="file"
                accept={DOCUMENT_ACCEPT_STRING}
                className="sr-only"
                disabled={uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file && replacingDoc) {
                    void uploadFile(
                      file,
                      replacingDoc.type as DocumentType,
                      replacingDoc
                    )
                  }
                }}
              />

              <div className="flex items-center gap-2.5 min-w-0">
                <Upload
                  className="h-4 w-4 shrink-0 text-[#64615D] dark:text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-[#09090B] dark:text-foreground truncate">
                    Select {DOCUMENT_TYPE_LABELS[selectedType]} file
                  </p>
                  <p className="text-[12px] text-[#64615D] dark:text-muted-foreground">
                    PDF, images, DOC/DOCX, CSV, ZIP (max {formatFileSize(MAX_DOCUMENT_SIZE)})
                  </p>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className={cn(REG_OUTLINE_BUTTON_CLASS, 'shrink-0')}
              >
                {uploading ? (
                  <>
                    <Loader2
                      className="h-4 w-4 mr-2 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    {uploadProgress !== null
                      ? `Uploading ${uploadingFileName ?? ''} (${uploadProgress}%)`
                      : 'Uploading...'}
                  </>
                ) : (
                  'Upload File'
                )}
              </Button>
            </div>
          </div>
        </section>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[6px] border border-[#B91C1C]/30 bg-[#B91C1C]/5 dark:border-destructive/40 dark:bg-destructive/10 px-4 py-3 text-[13px] text-[#B91C1C] dark:text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      <section aria-labelledby="uploaded-documents-heading" className="space-y-3">
        <ProfileSectionHeading
          id="uploaded-documents-heading"
          title="Documents"
          count={documents.length}
        />

        {documents.length === 0 ? (
          <ProfileEmptyState
            icon={FileText}
            title="No documents uploaded"
            description="No resume, ID proof, or certificate files are currently attached to this student profile."
          />
        ) : (
          <ul className="divide-y divide-border/60">
            {documents.map((doc) => {
              const canPreview = isInlineViewableMime(doc.mime)
              const busy = busyDocId === doc.id
              const typeLabel =
                DOCUMENT_TYPE_LABELS[doc.type as DocumentType] ??
                doc.type.replaceAll('_', ' ')

              return (
                <li
                  key={doc.id}
                  className="py-3.5 first:pt-1 last:pb-0 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <FileText
                      className="h-4 w-4 mt-1 shrink-0 text-[#64615D] dark:text-muted-foreground"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium text-[#09090B] dark:text-foreground break-words">
                        {doc.fileName || 'Untitled document'}
                      </p>
                      <p className="text-[13px] text-[#64615D] dark:text-muted-foreground tabular-nums">
                        {typeLabel} · {formatFileSize(doc.size)} · Uploaded{' '}
                        {formatStudentCalendarDate(doc.createdAt)}
                        {doc.expiryDate
                          ? ` · Expires ${formatStudentCalendarDate(doc.expiryDate)}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1 shrink-0">
                    {canPreview && (
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy || uploading}
                        onClick={() => void handleViewOrDownload(doc, 'preview')}
                        className="min-h-11 sm:min-h-9 px-2.5 text-[13px] font-medium"
                      >
                        {busy ? (
                          <Loader2
                            className="h-3.5 w-3.5 mr-1.5 animate-spin motion-reduce:animate-none"
                            aria-hidden="true"
                          />
                        ) : (
                          <Eye className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                        )}
                        Preview
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy || uploading}
                      onClick={() => void handleViewOrDownload(doc, 'download')}
                      className="min-h-11 sm:min-h-9 px-2.5 text-[13px] font-medium"
                    >
                      <Download className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                      Download
                    </Button>

                    {!isArchived && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busy || uploading}
                          onClick={() => {
                            setReplacingDoc(doc)
                            replaceInputRef.current?.click()
                          }}
                          className="min-h-11 sm:min-h-9 px-2.5 text-[13px] font-medium"
                        >
                          <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                          Replace
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busy || uploading}
                          onClick={() => setRemovingDoc(doc)}
                          className="min-h-11 sm:min-h-9 px-2.5 text-[13px] font-medium text-[#B91C1C] dark:text-destructive hover:text-[#B91C1C]"
                        >
                          <Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                          Remove
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {!isArchived && (
        <ConfirmRemoveDialog
          open={Boolean(removingDoc)}
          onOpenChange={(next) => !next && setRemovingDoc(null)}
          title="Remove document?"
          description={`This will remove "${removingDoc?.fileName || 'this document'}" from active documents and recalculate profile completion and resume readiness. File history is preserved.`}
          isBusy={isRemoving}
          onConfirm={handleConfirmRemove}
        />
      )}
    </div>
  )
}
