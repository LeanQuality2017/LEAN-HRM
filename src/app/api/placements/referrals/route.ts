import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { resolveCreateCompanyId } from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'
import {
  referralCreateSchema,
  placementListQuerySchema,
} from '@/lib/institute/placement-validation'
import {
  assertExternalCandidateResumeReady,
  assertHiringCompanyAccessible,
  assertPlacementManageAccess,
  assertRecruiterInHiringCompany,
  assertStudentResumeReady,
  buildEarlyInterviewApprovalData,
  canViewSalaryForCompany,
  isUniqueConstraintError,
  parseOptionalDate,
  requirePlacementScope,
} from '@/lib/institute/placement-service'
import { assertNoDuplicateReferral } from '@/lib/institute/placement-referrals'
import {
  PLACEMENT_REFERRAL_INCLUDE,
  buildPlacementReferralSearchWhere,
  serializePlacementReferralForActor,
} from '@/lib/institute/placement-query'

const DAY_MS = 24 * 60 * 60 * 1000

// GET /api/placements/referrals - paginated, searchable, filterable referrals
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const url = new URL(req.url)
    const parsed = placementListQuerySchema.safeParse(Object.fromEntries(url.searchParams.entries()))
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      throw new ApiError(400, issue?.message || 'Invalid placement query')
    }
    const query = parsed.data

    if (query.companyId && scopeIds !== null && !scopeIds.includes(query.companyId)) {
      throw new ApiError(403, 'Forbidden: company out of scope')
    }

    const now = new Date()
    const where: Prisma.PlacementReferralWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(query.companyId ? { companyId: query.companyId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.hiringCompanyId ? { hiringCompanyId: query.hiringCompanyId } : {}),
      ...(query.candidateType === 'STUDENT' ? { studentId: { not: null } } : {}),
      ...(query.candidateType === 'EXTERNAL' ? { externalCandidateId: { not: null } } : {}),
      ...(query.followUp === 'ANY'
        ? { nextFollowUpAt: { not: null } }
        : query.followUp === 'OVERDUE'
          ? { nextFollowUpAt: { lt: now } }
          : query.followUp === 'DUE_SOON'
            ? { nextFollowUpAt: { gte: now, lte: new Date(now.getTime() + DAY_MS) } }
            : {}),
      ...(query.q ? buildPlacementReferralSearchWhere(query.q) : {}),
    }
    const skip = (query.page - 1) * query.pageSize

    const [total, rows] = await Promise.all([
      db.placementReferral.count({ where }),
      db.placementReferral.findMany({
        where,
        orderBy: [{ referredAt: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.pageSize,
        include: PLACEMENT_REFERRAL_INCLUDE,
      }),
    ])

    return Response.json({
      ok: true,
      data: rows.map((row) =>
        serializePlacementReferralForActor(
          row,
          canViewSalaryForCompany(auth, scopeIds, row.companyId),
          now
        )
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
    })
  })
}

// POST /api/placements/referrals - create a referral for a student or external candidate
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const body = validateBody(referralCreateSchema, await req.json())

    const studentIdInput = body.studentId ?? null
    const externalCandidateIdInput = body.externalCandidateId ?? null
    if (Boolean(studentIdInput) === Boolean(externalCandidateIdInput)) {
      throw new ApiError(400, 'Provide exactly one of studentId or externalCandidateId')
    }

    let companyId: string
    let studentId: string | null = null
    let externalCandidateId: string | null = null
    let externalCandidate: {
      id: string
      companyId: string
      code: string
      resumeDocumentId: string | null
      archivedAt: Date | null
    } | null = null

    if (studentIdInput) {
      const student = await db.student.findUnique({
        where: { id: studentIdInput },
        select: {
          id: true,
          companyId: true,
          name: true,
          status: true,
          archivedAt: true,
          trainingCompletedAt: true,
          earlyInterviewApproved: true,
        },
      })
      if (!student) throw new ApiError(404, 'Student not found')
      assertStudentActive(student)
      companyId = await resolveCreateCompanyId(scopeIds, {
        requestedCompanyId: body.companyId,
        parentCompanyId: student.companyId,
        parentLabel: 'Student',
      })
      studentId = student.id
    } else if (externalCandidateIdInput) {
      const candidate = await db.externalCandidate.findUnique({
        where: { id: externalCandidateIdInput },
        select: {
          id: true,
          companyId: true,
          code: true,
          resumeDocumentId: true,
          status: true,
          archivedAt: true,
        },
      })
      if (!candidate) throw new ApiError(404, 'External candidate not found')
      if (candidate.status === 'INACTIVE') throw new ApiError(409, 'Inactive candidate')
      if (candidate.archivedAt) {
        throw new ApiError(409, 'Archived external candidates cannot be referred')
      }
      companyId = await resolveCreateCompanyId(scopeIds, {
        requestedCompanyId: body.companyId,
        parentCompanyId: candidate.companyId,
        parentLabel: 'External candidate',
      })
      externalCandidateId = candidate.id
      externalCandidate = candidate
    } else {
      throw new ApiError(400, 'Provide exactly one of studentId or externalCandidateId')
    }
    assertPlacementManageAccess(auth, scopeIds, companyId)

    const role = body.role.trim().replace(/\s+/g, ' ')
    const referredAt = parseOptionalDate(body.referredAt, 'Referred date') ?? new Date()
    const earlyApproval = buildEarlyInterviewApprovalData(
      body.earlyInterviewApproved === true,
      body.earlyInterviewReason,
      auth.userId
    )

    try {
      const created = await db.$transaction(async (tx) => {
        const hiringCompany = await assertHiringCompanyAccessible(tx, scopeIds, body.hiringCompanyId)
        if (hiringCompany.companyId !== companyId) {
          throw new ApiError(400, 'Hiring company must belong to the same institute company as the candidate')
        }
        if (body.recruiterId) {
          await assertRecruiterInHiringCompany(
            tx,
            body.recruiterId,
            hiringCompany.id,
            companyId
          )
        }

        const candidateKey = studentId ?? externalCandidateId ?? ''
        const lock = JSON.stringify([companyId, hiringCompany.id, candidateKey])
        await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lock}))) AS guard`
        const existing = await tx.placementReferral.findMany({
          where: {
            companyId,
            hiringCompanyId: hiringCompany.id,
            status: { notIn: ['REJECTED', 'WITHDRAWN'] },
            ...(studentId ? { studentId } : { externalCandidateId }),
          },
          select: { studentId: true, externalCandidateId: true, hiringCompanyId: true, role: true, status: true },
        })
        try {
          assertNoDuplicateReferral(
            existing.map((row) => ({
              studentId: row.studentId ?? row.externalCandidateId ?? '',
              hiringCompanyId: row.hiringCompanyId ?? hiringCompany.id,
              roleTitle: row.role,
              status: row.status,
            })),
            { studentId: candidateKey, hiringCompanyId: hiringCompany.id, roleTitle: role }
          )
        } catch {
          throw new ApiError(409, 'Duplicate active referral')
        }

        if (studentId) {
          await assertStudentResumeReady(studentId, tx)
        } else if (externalCandidate) {
          await assertExternalCandidateResumeReady(tx, {
            id: externalCandidate.id,
            companyId: externalCandidate.companyId,
            resumeDocumentId: externalCandidate.resumeDocumentId,
          })
        }

        const referral = await tx.placementReferral.create({
          data: {
            companyId,
            studentId,
            externalCandidateId,
            hiringCompanyId: hiringCompany.id,
            recruiterId: body.recruiterId ?? null,
            companyName: hiringCompany.name,
            role,
            jobLocation: body.jobLocation?.trim() || null,
            status: 'REFERRED',
            referredAt,
            referredById: auth.userId,
            earlyInterviewApproved: earlyApproval.earlyInterviewApproved,
            earlyInterviewApprovedById: earlyApproval.earlyInterviewApprovedById,
            earlyInterviewReason: earlyApproval.earlyInterviewReason,
            remarks: body.remarks?.trim() || null,
          },
          include: PLACEMENT_REFERRAL_INCLUDE,
        })

        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_REFERRAL_CREATE, 'PlacementReferral', referral.id, {
          companyId,
          hiringCompanyId: hiringCompany.id,
          candidateType: studentId ? 'STUDENT' : 'EXTERNAL',
          role,
          earlyInterviewApproved: earlyApproval.earlyInterviewApproved,
        })
        return referral
      })

      return Response.json({
        ok: true,
        data: serializePlacementReferralForActor(
          created,
          canViewSalaryForCompany(auth, scopeIds, created.companyId)
        ),
      })
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError(409, 'Duplicate active referral for this candidate, hiring company and role')
      }
      throw err
    }
  })
}
