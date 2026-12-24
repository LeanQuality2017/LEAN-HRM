import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { offerUpdateSchema } from '@/lib/institute/placement-validation'
import {
  assertOfferLetterBelongsToOffer,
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
import { parseAnnualCtcInr } from '@/lib/institute/placement-offer'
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

const OFFER_STATUS_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  OFFER_RECEIVED: ['OFFER_ACCEPTED', 'OFFER_DECLINED', 'WITHDRAWN'],
  OFFER_ACCEPTED: ['WITHDRAWN'],
}

// GET /api/placements/offers/[id] - offer detail with salary redaction
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Offer id is required')

    const offer = await db.placementOffer.findUnique({
      where: { id },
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
    })
    assertRecordInInstituteScope(offer, scopeIds, 'Placement offer')
    assertPlacementManageAccess(auth, scopeIds, offer.companyId)

    return Response.json({
      ok: true,
      data: serializePlacementOfferForActor(
        offer as PlacementOfferRecord,
        canViewSalaryForCompany(auth, scopeIds, offer.companyId)
      ),
    })
  })
}

// PATCH /api/placements/offers/[id] - update terms, attach letter, accept/decline/withdraw
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Offer id is required')

    const existing = await db.placementOffer.findUnique({
      where: { id },
      include: {
        referral: {
          select: { id: true, companyId: true, status: true },
        },
      },
    })
    assertRecordInInstituteScope(existing, scopeIds, 'Placement offer')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    const body = validateBody(offerUpdateSchema, await req.json())
    const nextStatus = body.status ?? existing.status
    const statusChanging = body.status !== undefined && body.status !== existing.status
    if (statusChanging) {
      const allowed = OFFER_STATUS_TRANSITIONS[existing.status] ?? []
      if (!allowed.includes(nextStatus)) {
        throw new ApiError(
          409,
          `Invalid offer status transition from ${existing.status} to ${nextStatus}`
        )
      }
    }

    const annualCtcInr =
      body.annualCtcInr !== undefined ? parseOfferCtc(body.annualCtcInr) : undefined
    const offerDate =
      body.offerDate !== undefined ? parseOptionalDate(body.offerDate, 'Offer date') : undefined
    const joiningDate =
      body.joiningDate !== undefined
        ? parseOptionalDate(body.joiningDate, 'Joining date')
        : undefined

    const updated = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'placement_offer:' + existing.referralId}))`
      const current = await tx.placementOffer.findUniqueOrThrow({
        where: { id },
        include: {
          referral: { select: { id: true, companyId: true, status: true } },
        },
      })
      const currentStatus = body.status ?? current.status
      const currentChanging = body.status !== undefined && body.status !== current.status
      if (
        currentChanging &&
        (current.referral.status === 'JOINED' ||
          current.referral.status === 'REJECTED' ||
          current.referral.status === 'WITHDRAWN')
      ) {
        throw new ApiError(
          409,
          `Offer status cannot be changed when referral status is ${current.referral.status}`
        )
      }
      if (currentChanging) {
        const allowed = OFFER_STATUS_TRANSITIONS[current.status] ?? []
        if (!allowed.includes(currentStatus)) {
          throw new ApiError(
            409,
            `Invalid offer status transition from ${current.status} to ${currentStatus}`
          )
        }
      }

      let offerLetterRef: string | null | undefined
      if (body.offerLetterRef !== undefined) {
        offerLetterRef = body.offerLetterRef
        if (offerLetterRef) {
          await assertOfferLetterBelongsToOffer(tx, current.id, offerLetterRef)
        }
      }

      const now = new Date()
      const offerData: Prisma.PlacementOfferUncheckedUpdateInput = {
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(annualCtcInr !== undefined ? { annualCtcInr } : {}),
        ...(offerDate !== undefined ? { offerDate } : {}),
        ...(joiningDate !== undefined ? { joiningDate } : {}),
        ...(body.declineReason !== undefined
          ? { declineReason: body.declineReason?.trim() || null }
          : {}),
        ...(body.remarks !== undefined ? { remarks: body.remarks?.trim() || null } : {}),
        ...(offerLetterRef !== undefined ? { offerLetterRef } : {}),
      }

      if (currentChanging && currentStatus === 'OFFER_ACCEPTED') {
        offerData.acceptedAt = now
        offerData.declinedAt = null
        offerData.declineReason = null
      }
      if (currentChanging && currentStatus === 'OFFER_DECLINED') {
        offerData.declinedAt = now
      }

      const offer = await tx.placementOffer.update({
        where: { id },
        data: offerData,
      })

      let referralStatus = current.referral.status
      if (currentChanging && currentStatus === 'OFFER_ACCEPTED') {
        if (
          referralStatus !== 'OFFER_ACCEPTED' &&
          canTransitionPlacement(referralStatus, 'OFFER_ACCEPTED')
        ) {
          referralStatus = 'OFFER_ACCEPTED'
        } else if (referralStatus !== 'OFFER_ACCEPTED') {
          throw new ApiError(409, `Referral cannot accept an offer from status ${referralStatus}`)
        }
      }
      if (currentChanging && currentStatus === 'OFFER_DECLINED') {
        if (
          referralStatus === 'OFFER_RECEIVED' &&
          canTransitionPlacement(referralStatus, 'OFFER_DECLINED')
        ) {
          referralStatus = 'OFFER_DECLINED'
        }
      }
      if (currentChanging && currentStatus === 'WITHDRAWN') {
        if (
          (referralStatus === 'OFFER_RECEIVED' || referralStatus === 'OFFER_ACCEPTED') &&
          canTransitionPlacement(referralStatus, 'WITHDRAWN')
        ) {
          referralStatus = 'WITHDRAWN'
        }
      }

      if (referralStatus !== current.referral.status) {
        await tx.placementReferral.update({
          where: { id: current.referral.id },
          data: { status: referralStatus },
        })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_OFFER_UPDATE, 'PlacementOffer', id, {
        companyId: current.companyId,
        referralId: current.referralId,
        status: currentStatus,
        fields: Object.keys(body).filter((key) => key !== 'annualCtcInr'),
        hasCtc: annualCtcInr !== undefined ? annualCtcInr !== null : current.annualCtcInr !== null,
        referralStatus,
      })
      if (offerLetterRef !== undefined) {
        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.PLACEMENT_OFFER_LETTER_UPLOAD,
          'PlacementOffer',
          id,
          {
            companyId: current.companyId,
            referralId: current.referralId,
            attached: Boolean(offerLetterRef),
          }
        )
      }

      return offer
    })

    return Response.json({
      ok: true,
      data: serializePlacementOfferForActor(
        updated,
        canViewSalaryForCompany(auth, scopeIds, updated.companyId)
      ),
    })
  })
}
