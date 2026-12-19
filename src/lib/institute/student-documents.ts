import type { Prisma, PrismaClient } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { db } from '@/lib/db'

type DbClient = PrismaClient | Prisma.TransactionClient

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

export const STUDENT_DOCUMENT_SAFE_SELECT = {
  id: true,
  ownerType: true,
  ownerId: true,
  type: true,
  expiryDate: true,
  fileName: true,
  mime: true,
  size: true,
  uploadedBy: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.DocumentSelect

/**
 * Lists safe student/draft document metadata (never includes private fileKey).
 */
export async function listOwnedDocumentsMetadata(
  ownerType: 'STUDENT' | 'STUDENT_DRAFT',
  ownerId: string,
  client: DbClient = db
): Promise<StudentDocumentSummary[]> {
  if (typeof client.document?.findMany !== 'function') {
    return []
  }
  return client.document.findMany({
    where: { ownerType, ownerId },
    orderBy: { createdAt: 'desc' },
    select: STUDENT_DOCUMENT_SAFE_SELECT,
  })
}

/**
 * Evaluates resume availability for a submitted student record.
 */
export async function checkStudentResumeReadiness(
  studentId: string,
  client: DbClient = db
): Promise<ResumeReadinessResult> {
  const docs = await listOwnedDocumentsMetadata('STUDENT', studentId, client)
  return getStudentResumeReadiness(docs)
}

/**
 * Reusable gate for the future placement lifecycle: blocks Placement Ready transitions
 * when a student has no uploaded RESUME document.
 */
export async function assertStudentResumeReadyForPlacement(
  studentId: string,
  client: DbClient = db
): Promise<ResumeReadinessResult> {
  const readiness = await checkStudentResumeReadiness(studentId, client)
  if (!readiness.placementReady) {
    throw new ApiError(409, RESUME_REQUIRED_REASON, {
      field: 'resume',
      code: 'RESUME_REQUIRED',
    })
  }
  return readiness
}

/**
 * Batch-fetches resume counts for a list of students in a single query (zero N+1).
 */
export async function getStudentResumeCountsMap(
  studentIds: string[],
  client: DbClient = db
): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  if (studentIds.length === 0 || typeof client.document?.groupBy !== 'function') {
    return map
  }
  const grouped = await client.document.groupBy({
    by: ['ownerId'],
    where: {
      ownerType: 'STUDENT',
      type: 'RESUME',
      ownerId: { in: studentIds },
    },
    _count: { _all: true },
  })
  for (const row of grouped) {
    map.set(row.ownerId, row._count._all)
  }
  return map
}
