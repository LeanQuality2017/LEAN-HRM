export interface StudentDocumentSummary {
  id: string
  ownerType: string
  ownerId: string
  type: string
  expiryDate: Date | null
  fileName: string | null
  mime: string
  size: number
  uploadedBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface ResumeReadinessResult {
  hasResume: boolean
  resumeCount: number
  placementReady: boolean
  status: 'READY' | 'PENDING_RESUME'
  latestResume: {
    id: string
    fileName: string | null
    mime: string
    size: number
    createdAt: string
  } | null
  reason: string | null
}

export const RESUME_REQUIRED_REASON =
  'Resume upload is required before progressing to Placement Ready'

export const STUDENT_DOCUMENT_UPLOAD_TYPES = [
  'RESUME',
  'EDUCATION_CERTIFICATE',
  'TRAINING_CERTIFICATE',
  'ID_PROOF',
  'OTHER',
] as const

/**
 * Pure domain check for student resume availability and placement readiness eligibility.
 * Does not depend on Prisma or private storage keys.
 */
export function getStudentResumeReadiness(
  documents: ReadonlyArray<
    Pick<StudentDocumentSummary, 'id' | 'type' | 'fileName' | 'mime' | 'size' | 'createdAt'>
  >
): ResumeReadinessResult {
  const resumes = documents
    .filter((doc) => doc.type === 'RESUME')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  const latest = resumes[0] ?? null
  const hasResume = resumes.length > 0

  return {
    hasResume,
    resumeCount: resumes.length,
    placementReady: hasResume,
    status: hasResume ? 'READY' : 'PENDING_RESUME',
    latestResume: latest
      ? {
          id: latest.id,
          fileName: latest.fileName,
          mime: latest.mime,
          size: latest.size,
          createdAt:
            latest.createdAt instanceof Date
              ? latest.createdAt.toISOString()
              : String(latest.createdAt),
        }
      : null,
    reason: hasResume ? null : RESUME_REQUIRED_REASON,
  }
}
