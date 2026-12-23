import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { referralUpdateSchema } from '@/lib/institute/placement-validation'
import {
  assertPlacementManageAccess,
  assertRecruiterInHiringCompany,
  buildEarlyInterviewApprovalData,
  canViewSalaryForCompany,
  confirmReferralJoining,
  parseOptionalDate,
  requirePlacementScope,
  syncReferralFollowUpDate,
} from '@/lib/institute/placement-service'
import { canTransitionPlacement } from '@/lib/institute/placement-workflow'
import {
  PLACEMENT_REFERRAL_INCLUDE,
  serializePlacementReferralForActor,
} from '@/lib/institute/placement-query'

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Referral id is required')

    const referral = await db.placementReferral.findUnique({
      where: { id },
      include: PLACEMENT_REFERRAL_INCLUDE,
    })
    assertRecordInInstituteScope(referral, scopeIds, 'Placement referral')
    assertPlacementManageAccess(auth, scopeIds, referral.companyId)

    return Response.json({
      ok: true,
      data: serializePlacementReferralForActor(
        referral,
        canViewSalaryForCompany(auth, scopeIds, referral.companyId)
      ),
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
    if (!id) throw new ApiError(400, 'Referral id is required')

    const existing = await db.placementReferral.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Placement referral')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    const body = validateBody(referralUpdateSchema, await req.json())
    const nextStatus = body.status ?? existing.status
    const statusChanging = body.status !== undefined && body.status !== existing.status
    const rejectionReason =
      body.rejectionReason !== undefined
        ? body.rejectionReason?.trim() || null
        : existing.rejectionReason

    if (existing.status === 'JOINED' && body.actualJoiningDate !== undefined) {
      throw new ApiError(409, 'Joining is already confirmed')
    }
    if (statusChanging) {
      if (nextStatus === 'INTERVIEWING' || nextStatus === 'SELECTED') {
        throw new ApiError(409, 'Use interview scheduling and feedback for this transition')
      }
      if (nextStatus === 'OFFER_RECEIVED' || nextStatus === 'OFFER_ACCEPTED' || nextStatus === 'OFFER_DECLINED') {
        throw new ApiError(
          409,
          'Offer statuses are managed through the placement offer endpoints'
        )
      }
      if (nextStatus === 'REJECTED' && !rejectionReason) {
        throw new ApiError(400, 'Rejection reason is required')
      }
      if (nextStatus !== 'JOINED') {
        const allowed = canTransitionPlacement(existing.status, nextStatus, {
          rejectionReason,
        })
        if (!allowed) {
          throw new ApiError(409, `Invalid referral status transition from ${existing.status} to ${nextStatus}`)
        }
      }
    }
    if (
      body.nextFollowUpAt !== undefined &&
      ['JOINED', 'REJECTED', 'WITHDRAWN'].includes(existing.status)
    ) {
      throw new ApiError(409, 'Follow-ups cannot be scheduled for terminal referrals')
    }

    const updated = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'placement_offer:' + id}))`
      const current = await tx.placementReferral.findUniqueOrThrow({ where: { id } })
      if (current.status !== existing.status || current.updatedAt.getTime() !== existing.updatedAt.getTime()) {
        throw new ApiError(409, 'Referral changed. Refresh before retrying.')
      }
      let joiningData: { actualJoiningDate: Date; confirmedBy: string } | null = null
      if (nextStatus === 'JOINED' && (statusChanging || body.actualJoiningDate !== undefined)) {
        joiningData = await confirmReferralJoining(
          tx,
          auth,
          existing,
          body.actualJoiningDate ?? existing.actualJoiningDate
        )
      }

      if (body.recruiterId !== undefined) {
        if (body.recruiterId === null) {
          // Clearing recruiter is allowed.
        } else {
          if (!existing.hiringCompanyId) {
            throw new ApiError(400, 'Referral has no hiring company for recruiter assignment')
          }
          await assertRecruiterInHiringCompany(
            tx,
            body.recruiterId,
            existing.hiringCompanyId,
            existing.companyId
          )
        }
      }

      let earlyApprovalData:
        | ReturnType<typeof buildEarlyInterviewApprovalData>
        | null = null
      if (body.earlyInterviewApproved !== undefined) {
        earlyApprovalData = buildEarlyInterviewApprovalData(
          body.earlyInterviewApproved,
          body.earlyInterviewReason ?? existing.earlyInterviewReason,
          auth.userId
        )
      }

      const updateData: Prisma.PlacementReferralUpdateInput = {
        ...(body.status !== undefined ? { status: body.status } : {}),
        ...(body.jobLocation !== undefined
          ? { jobLocation: body.jobLocation?.trim() || null }
          : {}),
        ...(body.remarks !== undefined ? { remarks: body.remarks?.trim() || null } : {}),
        ...(body.rejectionReason !== undefined ? { rejectionReason } : {}),
        ...(body.withdrawnReason !== undefined
          ? { withdrawnReason: body.withdrawnReason?.trim() || null }
          : {}),
        ...(body.recruiterId !== undefined ? { recruiterId: body.recruiterId } : {}),
        ...(earlyApprovalData ?? {}),
        ...(joiningData
          ? {
              actualJoiningDate: joiningData.actualJoiningDate,
              confirmedBy: joiningData.confirmedBy,
            }
          : {}),
      }

      const saved = await tx.placementReferral.update({
        where: { id },
        data: updateData,
      })

      if (body.nextFollowUpAt !== undefined) {
        const dueAt = parseOptionalDate(body.nextFollowUpAt, 'Next follow-up date')
        if (dueAt) {
          await tx.placementFollowUp.create({
            data: {
              companyId: existing.companyId,
              referralId: id,
              dueAt,
              note: 'Follow-up scheduled',
              createdById: auth.userId,
            },
          })
        } else {
          await tx.placementFollowUp.updateMany({
            where: { referralId: id, completedAt: null },
            data: { completedAt: new Date() },
          })
        }
        await syncReferralFollowUpDate(tx, id)
      }

      if (joiningData) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_JOINING_CONFIRM, 'PlacementReferral', id, {
          companyId: existing.companyId,
          actualJoiningDate: joiningData.actualJoiningDate.toISOString().slice(0, 10),
        })
      }
      if (earlyApprovalData) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_EARLY_INTERVIEW_APPROVE, 'PlacementReferral', id, {
          companyId: existing.companyId,
          approved: earlyApprovalData.earlyInterviewApproved,
          reason: earlyApprovalData.earlyInterviewReason,
        })
      }
      if (!joiningData || body.status !== undefined || Object.keys(body).some((key) => key !== 'actualJoiningDate')) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_REFERRAL_UPDATE, 'PlacementReferral', id, {
          companyId: existing.companyId,
          status: nextStatus,
          fields: Object.keys(body),
        })
      }

      const full = await tx.placementReferral.findUniqueOrThrow({
        where: { id: saved.id },
        include: PLACEMENT_REFERRAL_INCLUDE,
      })
      return full
    })

    return Response.json({
      ok: true,
      data: serializePlacementReferralForActor(
        updated,
        canViewSalaryForCompany(auth, scopeIds, updated.companyId)
      ),
    })
  })
}
