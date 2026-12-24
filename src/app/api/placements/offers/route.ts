import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES, PLACEMENT_OFFER_STATUSES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { parsePaginationParams } from '@/lib/pagination'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { assertStudentActive } from '@/lib/institute/student-policy'
import { offerCreateSchema } from '@/lib/institute/placement-validation'
import {
  assertPlacementManageAccess,
  canViewSalaryForCompany,
  mapDomainError,
  parseOptionalDate,
  requirePlacementScope,
} from '@/lib/institute/placement-service'
import {
  serializePlacementOfferForActor,
  type PlacementOfferRecord,
} from '@/lib/institute/placement-query'
import { canRecordOffer, parseAnnualCtcInr } from '@/lib/institute/placement-offer'
import { canTransitionPlacement } from '@/lib/institute/placement-workflow'

function parseOfferCtc(input: unknown): Prisma.Decimal | null {
  if (input === null || input === undefined) return null
  if (typeof input === 'string' && input.trim() === '') return null
  const text = typeof input === 'number' ? input.toString() : input
  try {
    return parseAnnualCtcInr(text)
  } catch (err) {
    mapDomainError(err, 'Invalid annual CTC (INR)')
  }
}

// GET /api/placements/offers - paginated offers across authorized institute referrals
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)
    const status = url.searchParams.get('status')?.trim() ?? ''
    const referralId = url.searchParams.get('referralId')?.trim() ?? ''
    const companyId = url.searchParams.get('companyId')?.trim() ?? ''

    if (status && !(PLACEMENT_OFFER_STATUSES as readonly string[]).includes(status)) {
      throw new ApiError(400, 'Invalid offer status filter')
    }
    if (companyId && scopeIds !== null && !scopeIds.includes(companyId)) {
      throw new ApiError(403, 'Forbidden: company out of scope')
    }

    const where: Prisma.PlacementOfferWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(companyId ? { companyId } : {}),
      ...(status ? { status } : {}),
      ...(referralId ? { referralId } : {}),
    }

    const [total, rows] = await Promise.all([
      db.placementOffer.count({ where }),
      db.placementOffer.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          referral: {
            select: {
              id: true,
              role: true,
              companyName: true,
              status: true,
              student: { select: { id: true, code: true, name: true } },
              externalCandidate: { select: { id: true, code: true, name: true } },
              hiringCompany: { select: { id: true, name: true } },
            },
          },
        },
      }),
    ])

    return Response.json({
      ok: true,
      data: rows.map((offer) =>
        serializePlacementOfferForActor(
          offer as PlacementOfferRecord,
          canViewSalaryForCompany(auth, scopeIds, offer.companyId)
        )
      ),
      page,
      pageSize,
      total,
    })
  })
}

// POST /api/placements/offers - record an offer for a selected referral
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const body = validateBody(offerCreateSchema, await req.json())
    if (body.offerLetterRef) {
      throw new ApiError(400, 'Attach the offer letter after creating the offer')
    }

    const referral = await db.placementReferral.findUnique({
      where: { id: body.referralId },
      select: {
        id: true,
        companyId: true,
        studentId: true,
        externalCandidateId: true,
        status: true,
        offers: { select: { referralId: true, status: true } },
      },
    })
    assertRecordInInstituteScope(referral, scopeIds, 'Placement referral')
    assertPlacementManageAccess(auth, scopeIds, referral.companyId)

    const annualCtcInr = parseOfferCtc(body.annualCtcInr)
    const offerDate = parseOptionalDate(body.offerDate, 'Offer date')
    const joiningDate = parseOptionalDate(body.joiningDate, 'Joining date')

    if (
      referral.status !== 'SELECTED' &&
      referral.status !== 'OFFER_RECEIVED' &&
      referral.status !== 'OFFER_DECLINED'
    ) {
      throw new ApiError(
        409,
        `Offers cannot be recorded while referral status is ${referral.status}`
      )
    }
    if (
      referral.status === 'SELECTED' &&
      !canTransitionPlacement('SELECTED', 'OFFER_RECEIVED')
    ) {
      throw new ApiError(409, 'Referral cannot move to OFFER_RECEIVED')
    }
    if (
      referral.status === 'OFFER_DECLINED' &&
      !canTransitionPlacement('OFFER_DECLINED', 'OFFER_RECEIVED')
    ) {
      throw new ApiError(409, 'Referral cannot move to OFFER_RECEIVED')
    }

    const created = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'placement_offer:' + referral.id}))`
      const current = await tx.placementReferral.findUniqueOrThrow({
        where: { id: referral.id },
        select: {
          id: true,
          companyId: true,
          studentId: true,
          externalCandidateId: true,
          status: true,
          student: { select: { archivedAt: true } },
          externalCandidate: { select: { archivedAt: true } },
          offers: { select: { referralId: true, status: true } },
        },
      })
      if (current.studentId && current.student) {
        assertStudentActive(current.student)
      }
      if (current.externalCandidate?.archivedAt) {
        throw new ApiError(409, 'Archived external candidates cannot receive new offers')
      }
      if (
        !canRecordOffer(current.offers, {
          referralId: current.id,
          status: 'OFFER_RECEIVED',
        })
      ) {
        throw new ApiError(409, 'An active offer already exists for this referral')
      }
      if (
        current.status !== 'SELECTED' &&
        current.status !== 'OFFER_RECEIVED' &&
        current.status !== 'OFFER_DECLINED'
      ) {
        throw new ApiError(409, `Offers cannot be recorded while referral status is ${current.status}`)
      }

      const offer = await tx.placementOffer.create({
        data: {
          companyId: current.companyId,
          referralId: current.id,
          studentId: current.studentId,
          externalCandidateId: current.externalCandidateId,
          annualCtcInr,
          offerDate,
          joiningDate,
          status: 'OFFER_RECEIVED',
          remarks: body.remarks?.trim() || null,
          createdById: auth.userId,
        },
      })

      if (current.status !== 'OFFER_RECEIVED') {
        await tx.placementReferral.update({
          where: { id: current.id },
          data: { status: 'OFFER_RECEIVED' },
        })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_OFFER_CREATE, 'PlacementOffer', offer.id, {
        companyId: current.companyId,
        referralId: current.id,
        status: offer.status,
        hasCtc: annualCtcInr !== null,
      })

      return offer
    })

    return Response.json({
      ok: true,
      data: serializePlacementOfferForActor(
        created,
        canViewSalaryForCompany(auth, scopeIds, created.companyId)
      ),
    })
  })
}
