import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { parsePaginationParams } from '@/lib/pagination'
import { resolveCreateCompanyId } from '@/lib/institute/scope'
import { externalCandidateCreateSchema } from '@/lib/institute/placement-validation'
import { findCandidateMatchesForReview } from '@/lib/institute/placement-candidates'
import {
  assertPlacementManageAccess,
  normalizeCandidateOrThrow,
  parseExperienceYears,
  requirePlacementScope,
} from '@/lib/institute/placement-service'

function serializeCandidate<
  T extends {
    totalExperienceYears: Prisma.Decimal | null
    resumeDocumentId: string | null
  },
>(candidate: T, hasResume: boolean) {
  return {
    ...candidate,
    totalExperienceYears:
      candidate.totalExperienceYears !== null ? candidate.totalExperienceYears.toString() : null,
    resumeReady: hasResume,
  }
}

// GET /api/placements/candidates - list external candidates (separate from students, never auto-merged)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)
    const q = url.searchParams.get('q')?.trim() ?? ''
    const status = url.searchParams.get('status')?.trim() ?? ''
    const includeArchived = url.searchParams.get('includeArchived') === 'true'

    const where: Prisma.ExternalCandidateWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(includeArchived ? {} : { archivedAt: null }),
      ...(status ? { status } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q, mode: 'insensitive' } },
              { skillsSummary: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const [total, rows] = await Promise.all([
      db.externalCandidate.count({ where }),
      db.externalCandidate.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: { _count: { select: { referrals: true, offers: true } } },
      }),
    ])

    const resumeIds = rows
      .map((row) => row.resumeDocumentId)
      .filter((id): id is string => Boolean(id))
    const validResumeDocs = resumeIds.length
      ? await db.document.findMany({
          where: {
            id: { in: resumeIds },
            ownerType: 'EXTERNAL_CANDIDATE',
            type: 'RESUME',
            deletedAt: null,
          },
          select: { id: true, ownerId: true },
        })
      : []
    const validResumeKeys = new Set(validResumeDocs.map((doc) => `${doc.ownerId}:${doc.id}`))

    return Response.json({
      ok: true,
      data: rows.map((row) =>
        serializeCandidate(
          row,
          Boolean(row.resumeDocumentId && validResumeKeys.has(`${row.id}:${row.resumeDocumentId}`))
        )
      ),
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/placements/candidates - create an external candidate (no login, no auto-merge)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const body = validateBody(externalCandidateCreateSchema, await req.json())

    const normalized = normalizeCandidateOrThrow({
      fullName: body.name,
      email: body.email,
      phone: body.phone,
      source: body.source,
    })
    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
    })
    assertPlacementManageAccess(auth, scopeIds, companyId)
    const experienceYears = parseExperienceYears(body.totalExperienceYears)

    const existingContacts = await db.externalCandidate.findMany({
      where: {
        companyId,
        archivedAt: null,
        OR: [
          ...(normalized.email ? [{ email: normalized.email }] : []),
          ...(normalized.phone ? [{ phone: normalized.phone }] : []),
        ],
      },
      select: { id: true, email: true, phone: true },
      take: 20,
    })
    const possibleMatches = findCandidateMatchesForReview(existingContacts, {
      email: normalized.email,
      phone: normalized.phone,
    })

    const code = `EXT-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`
    const created = await db.$transaction(async (tx) => {
      const record = await tx.externalCandidate.create({
        data: {
          companyId,
          code,
          name: normalized.fullName,
          email: normalized.email,
          phone: normalized.phone,
          qualification: body.qualification?.trim() || null,
          experienceType: body.experienceType ?? 'FRESHER',
          totalExperienceYears: experienceYears,
          skillsSummary: body.skillsSummary?.trim() || null,
          source: normalized.source,
          status: 'ACTIVE',
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_CANDIDATE_CREATE, 'ExternalCandidate', record.id, {
        companyId,
        code: record.code,
        source: normalized.source,
      })
      return record
    })

    return Response.json({
      ok: true,
      data: {
        ...serializeCandidate(created, false),
        possibleMatches,
        matchNote:
          possibleMatches.length > 0
            ? 'Shared contact details found. Review manually; candidates are never auto-merged.'
            : null,
      },
    })
  })
}
