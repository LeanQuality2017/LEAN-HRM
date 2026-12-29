import type { Prisma, PrismaClient } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { db } from '@/lib/db'
import {
  getStudentResumeReadiness,
  RESUME_REQUIRED_REASON,
  STUDENT_DOCUMENT_UPLOAD_TYPES,
  type ResumeReadinessResult,
  type StudentDocumentSummary,
} from '@/lib/institute/student-documents-policy'

export {
  getStudentResumeReadiness,
  RESUME_REQUIRED_REASON,
  STUDENT_DOCUMENT_UPLOAD_TYPES,
  type ResumeReadinessResult,
  type StudentDocumentSummary,
}

type DbClient = PrismaClient | Prisma.TransactionClient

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
    where: { ownerType, ownerId, deletedAt: null },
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
      deletedAt: null,
    },
    _count: { _all: true },
  })
  for (const row of grouped) {
    map.set(row.ownerId, row._count._all)
  }
  return map
}
