import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { externalCandidateUpdateSchema } from '@/lib/institute/placement-validation'
import { findCandidateMatchesForReview } from '@/lib/institute/placement-candidates'
import {
  assertDocumentBelongsToOwner,
  assertPlacementManageAccess,
  normalizeOptionalEmailOrThrow,
  normalizeOptionalPhoneOrThrow,
  parseExperienceYears,
  requirePlacementScope,
} from '@/lib/institute/placement-service'

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Candidate id is required')

    const candidate = await db.externalCandidate.findUnique({
      where: { id },
      include: {
        referrals: {
          orderBy: { referredAt: 'desc' },
          select: {
            id: true,
            role: true,
            status: true,
            companyName: true,
            referredAt: true,
            nextFollowUpAt: true,
          },
        },
        _count: { select: { offers: true } },
      },
    })
    assertRecordInInstituteScope(candidate, scopeIds, 'External candidate')
    assertPlacementManageAccess(auth, scopeIds, candidate.companyId)

    const resumeDoc = candidate.resumeDocumentId
      ? await db.document.findUnique({
          where: { id: candidate.resumeDocumentId },
          select: { id: true, ownerType: true, ownerId: true, type: true, fileName: true, mime: true, size: true, deletedAt: true },
        })
      : null
    const resumeReady = Boolean(
      resumeDoc &&
        !resumeDoc.deletedAt &&
        resumeDoc.ownerType === 'EXTERNAL_CANDIDATE' &&
        resumeDoc.ownerId === candidate.id &&
        resumeDoc.type === 'RESUME'
    )

    return Response.json({
      ok: true,
      data: {
        ...candidate,
        totalExperienceYears:
          candidate.totalExperienceYears !== null ? candidate.totalExperienceYears.toString() : null,
        resumeReady,
        resumeDocument: resumeReady ? resumeDoc : null,
      },
    })
  })
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Candidate id is required')

    const existing = await db.externalCandidate.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'External candidate')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    const body = validateBody(externalCandidateUpdateSchema, await req.json())
    if (body.status === 'PLACED' && existing.status !== 'PLACED') {
      throw new ApiError(409, 'Confirm actual joining from the referral first')
    }
    if (existing.status === 'PLACED' && body.status !== undefined && body.status !== 'PLACED') {
      throw new ApiError(409, 'Placed status is preserved; manage additional opportunities through referrals')
    }
    const name =
      body.name !== undefined ? body.name.trim().replace(/\s+/g, ' ') : undefined
    const email =
      body.email !== undefined ? normalizeOptionalEmailOrThrow(body.email, 'Candidate email') : undefined
    const phone =
      body.phone !== undefined ? normalizeOptionalPhoneOrThrow(body.phone, 'Candidate phone') : undefined
    const effectiveEmail = email !== undefined ? email : existing.email
    const effectivePhone = phone !== undefined ? phone : existing.phone
    if (!effectiveEmail && !effectivePhone) {
      throw new ApiError(400, 'Candidate email or phone is required')
    }
    const experienceYears =
      body.totalExperienceYears !== undefined
        ? parseExperienceYears(body.totalExperienceYears)
        : undefined

    if (body.resumeDocumentId) {
      await assertDocumentBelongsToOwner(db, body.resumeDocumentId, {
        ownerType: 'EXTERNAL_CANDIDATE',
        ownerId: existing.id,
        type: 'RESUME',
        label: 'candidate resume',
      })
    }

    let possibleMatches: string[] = []
    if (email || phone) {
      const contacts = await db.externalCandidate.findMany({
        where: {
          companyId: existing.companyId,
          archivedAt: null,
          id: { not: existing.id },
          OR: [
            ...(email ? [{ email }] : []),
            ...(phone ? [{ phone }] : []),
          ],
        },
        select: { id: true, email: true, phone: true },
        take: 20,
      })
      possibleMatches = findCandidateMatchesForReview(contacts, {
        email: email ?? null,
        phone: phone ?? null,
      })
    }

    const updated = await db.$transaction(async (tx) => {
      const record = await tx.externalCandidate.update({
        where: { id },
        data: {
          name,
          email,
          phone,
          qualification:
            body.qualification !== undefined ? body.qualification?.trim() || null : undefined,
          experienceType: body.experienceType ?? undefined,
          totalExperienceYears: experienceYears,
          skillsSummary:
            body.skillsSummary !== undefined ? body.skillsSummary?.trim() || null : undefined,
          source:
            body.source !== undefined ? body.source?.trim() || null : undefined,
          status: body.status === existing.status ? undefined : body.status,
          resumeDocumentId:
            body.resumeDocumentId !== undefined ? body.resumeDocumentId : undefined,
          archivedAt:
            body.archived === true
              ? existing.archivedAt ?? new Date()
              : body.archived === false
                ? null
                : undefined,
          updatedById: auth.userId,
        },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_CANDIDATE_UPDATE, 'ExternalCandidate', id, {
        companyId: existing.companyId,
        archived: body.archived,
        fields: Object.keys(body),
      })
      return record
    })

    return Response.json({
      ok: true,
      data: {
        ...updated,
        totalExperienceYears:
          updated.totalExperienceYears !== null ? updated.totalExperienceYears.toString() : null,
        possibleMatches,
        matchNote:
          possibleMatches.length > 0
            ? 'Shared contact details found. Review manually; candidates are never auto-merged.'
            : null,
      },
    })
  })
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Candidate id is required')

    const existing = await db.externalCandidate.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'External candidate')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    await db.$transaction(async (tx) => {
      await tx.externalCandidate.update({
        where: { id },
        data: { archivedAt: existing.archivedAt ?? new Date(), updatedById: auth.userId },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_CANDIDATE_UPDATE, 'ExternalCandidate', id, {
        companyId: existing.companyId,
        archived: true,
      })
    })
    return Response.json({ ok: true })
  })
}
