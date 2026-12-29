import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { AUDIT_ACTIONS } from '@/lib/constants'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  canViewStudentFees,
  requireStudentHistoryScope,
} from '@/lib/institute/student-policy'
import { buildStudentHistoryResponse } from '@/lib/institute/student-history-view'
import { serializeMoney } from '@/lib/shared/money'

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 50

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) return fallback
  return Math.min(n, max)
}

// GET /api/students/[id]/history - read-only chronological student timeline
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const scopeIds = await requireStudentHistoryScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Student id is required')

    const url = new URL(req.url)
    const page = parsePositiveInt(url.searchParams.get('page'), 1, 1000)
    const pageSize = parsePositiveInt(url.searchParams.get('pageSize'), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)

    const student = await db.student.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        company: { select: { timezone: true } },
        convertedFromDraft: { select: { id: true } },
        educations: { select: { id: true } },
        skills: { select: { id: true } },
        certifications: { select: { id: true } },
        enrollments: {
          orderBy: { enrolledAt: 'desc' },
          select: {
            id: true,
            status: true,
            enrolledAt: true,
            batch: {
              select: {
                name: true,
                course: { select: { code: true, name: true } },
              },
            },
          },
        },
      },
    })
    assertRecordInInstituteScope(student, scopeIds, 'Student')

    const includeFees = await canViewStudentFees(auth)
    const convertedDraftId = student.convertedFromDraft?.id ?? null

    const [ownedDocs, payments] = await Promise.all([
      db.document.findMany({
        where: { ownerType: 'STUDENT', ownerId: student.id, deletedAt: null },
        select: { id: true },
      }),
      includeFees
        ? db.feePayment.findMany({
            where: { studentId: student.id, companyId: student.companyId },
            orderBy: { paidAt: 'desc' },
            select: {
              id: true,
              invoiceNo: true,
              kind: true,
              status: true,
              amount: true,
              method: true,
              paidAt: true,
              receivedBy: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
    ])

    const ownedDocumentIds = new Set(ownedDocs.map((d) => d.id))
    const ownedEducationIds = new Set(student.educations.map((e) => e.id))
    const ownedSkillIds = new Set(student.skills.map((s) => s.id))
    const ownedCertificationIds = new Set(student.certifications.map((c) => c.id))
    const ownedPaymentIds = new Set(payments.map((p) => p.id))

    const orClauses: Prisma.AuditLogWhereInput[] = [
      { entity: 'Student', entityId: student.id },
      ...(convertedDraftId
        ? [
            { entity: 'StudentDraft', entityId: convertedDraftId },
            {
              entity: 'Document',
              action: AUDIT_ACTIONS.DOCUMENT_UPLOAD,
              meta: { contains: convertedDraftId },
            },
          ]
        : []),
      {
        entity: 'Document',
        action: AUDIT_ACTIONS.DOCUMENT_UPLOAD,
        meta: { contains: student.id },
      },
      ...(ownedDocumentIds.size > 0
        ? [
            {
              entity: 'Document',
              action: AUDIT_ACTIONS.DOCUMENT_UPLOAD,
              entityId: { in: Array.from(ownedDocumentIds) },
            },
          ]
        : []),
      {
        entity: { in: ['StudentEducation', 'StudentSkill', 'StudentCertification'] },
        meta: { contains: student.id },
      },
      ...(ownedEducationIds.size > 0
        ? [{ entity: 'StudentEducation', entityId: { in: Array.from(ownedEducationIds) } }]
        : []),
      ...(ownedSkillIds.size > 0
        ? [{ entity: 'StudentSkill', entityId: { in: Array.from(ownedSkillIds) } }]
        : []),
      ...(ownedCertificationIds.size > 0
        ? [{ entity: 'StudentCertification', entityId: { in: Array.from(ownedCertificationIds) } }]
        : []),
      ...(includeFees
        ? [
            { entity: 'FeePayment', meta: { contains: student.id } },
            ...(ownedPaymentIds.size > 0
              ? [{ entity: 'FeePayment', entityId: { in: Array.from(ownedPaymentIds) } }]
              : []),
          ]
        : []),
    ]

    // Scan scoped audit logs in bounded 500-row keyset batches so >500-event histories
    // (including old STUDENT_CREATE records) are never silently truncated.
    const auditLogs: Array<{
      id: string
      action: string
      entity: string
      entityId: string | null
      meta: string | null
      createdAt: Date
      user: { name: string; role: string } | null
    }> = []
    const BATCH_SIZE = 500
    const MAX_BATCHES = 50
    let cursorId: string | undefined

    for (let batchIdx = 0; batchIdx < MAX_BATCHES; batchIdx += 1) {
      const batch = await db.auditLog.findMany({
        where: { OR: orClauses },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: BATCH_SIZE,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        select: {
          id: true,
          action: true,
          entity: true,
          entityId: true,
          meta: true,
          createdAt: true,
          user: {
            select: {
              name: true,
              role: true,
            },
          },
        },
      })
      auditLogs.push(...batch)
      if (batch.length < BATCH_SIZE) break
      cursorId = batch[batch.length - 1]?.id
      if (!cursorId) break
    }

    const data = buildStudentHistoryResponse({
      studentId: student.id,
      companyId: student.companyId,
      timeZone: student.company?.timezone ?? 'Asia/Kolkata',
      convertedDraftId,
      ownedEducationIds,
      ownedSkillIds,
      ownedCertificationIds,
      ownedDocumentIds,
      ownedPaymentIds,
      includeFees,
      auditLogs,
      enrollments: student.enrollments,
      payments: payments.map((p) => ({
        ...p,
        amount: serializeMoney(p.amount),
      })),
      page,
      pageSize,
    })

    return Response.json({ ok: true, data })
  })
}
