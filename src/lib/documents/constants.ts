export const MAX_DOCUMENT_SIZE = 15 * 1024 * 1024 // 15 Megabytes

export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'text/csv',
  'application/zip',
] as const

export const DOCUMENT_ACCEPT_STRING = [
  ...ALLOWED_MIME_TYPES,
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.doc',
  '.docx',
  '.csv',
  '.zip',
].join(',')

/**
 * MIME types that may be rendered inline by the browser.
 * Everything else that is allowed by the upload policy MUST be served as a forced download.
 */
export const INLINE_VIEWABLE_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
] as const

export const DOCUMENT_OWNER_TYPES = ['COMPANY', 'EMPLOYEE', 'AUDIT', 'STUDENT', 'STUDENT_DRAFT', 'EXTERNAL_CANDIDATE', 'PLACEMENT_OFFER'] as const
export type DocumentOwnerType = (typeof DOCUMENT_OWNER_TYPES)[number]

export const DOCUMENT_TYPES = [
  'CONTRACT',
  'POLICY',
  'ID_PROOF',
  'RESUME',
  'EDUCATION_CERTIFICATE',
  'TRAINING_CERTIFICATE',
  'PAYSLIP',
  'AUDIT_REPORT',
  'OFFER_LETTER',
  'OTHER',
] as const
export type DocumentType = (typeof DOCUMENT_TYPES)[number]

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  CONTRACT: 'Contract',
  POLICY: 'Policy',
  ID_PROOF: 'ID Proof',
  RESUME: 'Resume',
  EDUCATION_CERTIFICATE: 'Educational Certificate',
  TRAINING_CERTIFICATE: 'Training Certificate',
  PAYSLIP: 'Payslip',
  AUDIT_REPORT: 'Audit Report',
  OFFER_LETTER: 'Offer Letter',
  OTHER: 'Other',
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/** True when the MIME type is part of the upload allowlist. */
export function isAllowedDocumentMime(mime: string | null | undefined): boolean {
  if (!mime) return false
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime.trim().toLowerCase())
}

/** True when the MIME type may be previewed inline (safe browser-viewable types only). */
export function isInlineViewableMime(mime: string | null | undefined): boolean {
  if (!mime) return false
  return (INLINE_VIEWABLE_MIME_TYPES as readonly string[]).includes(mime.trim().toLowerCase())
}

/**
 * Sanitizes a stored file name for safe use in `Content-Disposition` headers:
 * strips any directory component and every character outside `[A-Za-z0-9._-]`.
 */
export function sanitizeDocumentFileName(fileName: string | null | undefined): string {
  const baseName = (fileName || 'document').split(/[/\\]/).pop() || 'document'
  const safe = baseName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '')
  return safe || 'document'
}
