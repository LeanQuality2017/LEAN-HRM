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

export const DOCUMENT_OWNER_TYPES = ['COMPANY', 'EMPLOYEE', 'AUDIT', 'STUDENT'] as const
export type DocumentOwnerType = (typeof DOCUMENT_OWNER_TYPES)[number]

export const DOCUMENT_TYPES = [
  'CONTRACT',
  'POLICY',
  'ID_PROOF',
  'RESUME',
  'PAYSLIP',
  'AUDIT_REPORT',
  'OTHER',
] as const
export type DocumentType = (typeof DOCUMENT_TYPES)[number]

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  CONTRACT: 'Contract',
  POLICY: 'Policy',
  ID_PROOF: 'ID Proof',
  RESUME: 'Resume',
  PAYSLIP: 'Payslip',
  AUDIT_REPORT: 'Audit Report',
  OTHER: 'Other',
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
