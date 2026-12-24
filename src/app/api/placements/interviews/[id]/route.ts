import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { interviewUpdateSchema } from '@/lib/institute/placement-validation'
import {
  assertPlacementManageAccess,
  requirePlacementScope,
} from '@/lib/institute/placement-service'
import { canTransitionPlacement } from '@/lib/institute/placement-workflow'

function legacyOutcomeFor(result: string, status: string): string {
  if (status === 'CANCELLED') return 'CANCELLED'
  if (status !== 'COMPLETED') return 'SCHEDULED'
  if (result === 'REJECTED') return 'FAILED'
  if (result === 'SELECTED' || result === 'ON_HOLD') return 'PASSED'
  return 'SCHEDULED'
}

// PATCH /api/placements/interviews/[id] - record feedback, complete, or cancel an interview round
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Interview id is required')

    const existing = await db.placementInterview.findUnique({
      where: { id },
      include: {
        referral: {
          select: { id: true, companyId: true, status: true, role: true, companyName: true },
        },
      },
    })
    assertRecordInInstituteScope(existing, scopeIds, 'Interview')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)
    if (existing.status === 'CANCELLED') {
      throw new ApiError(409, 'Cancelled interviews cannot be updated')
    }
    if (
      existing.referral.status === 'JOINED' ||
      existing.referral.status === 'REJECTED' ||
      existing.referral.status === 'WITHDRAWN'
    ) {
      throw new ApiError(409, `Interview cannot be updated when referral status is ${existing.referral.status}`)
    }

    const body = validateBody(interviewUpdateSchema, await req.json())
    const effectiveStatus =
      body.status ?? (body.feedback !== undefined || body.result !== undefined ? 'COMPLETED' : existing.status)

    let feedback: string | null = existing.feedback
    let result = existing.result
    if (effectiveStatus === 'CANCELLED') {
      feedback = body.feedback !== undefined ? body.feedback.trim() || null : existing.feedback
      result = 'PENDING'
    } else if (effectiveStatus === 'COMPLETED') {
      const nextFeedback =
        body.feedback !== undefined ? body.feedback.trim() : (existing.feedback ?? '').trim()
      const nextResult =
        body.result ?? (existing.result !== 'PENDING' ? existing.result : undefined)
      if (!nextFeedback || !nextResult) {
        throw new ApiError(400, 'Feedback and result are required to complete an interview')
      }
      if (nextResult !== 'SELECTED' && nextResult !== 'REJECTED' && nextResult !== 'ON_HOLD') {
        throw new ApiError(400, 'Invalid interview result')
      }
      feedback = nextFeedback
      result = nextResult
    }

    const updated = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'placement_offer:' + existing.referralId}))`
      const current = await tx.placementInterview.findUniqueOrThrow({
        where: { id }, include: { referral: { select: { status: true } } },
      })
      if (current.updatedAt.getTime() !== existing.updatedAt.getTime() || current.referral.status !== existing.referral.status) {
        throw new ApiError(409, 'Interview changed. Refresh before retrying.')
      }
      const interview = await tx.placementInterview.update({
        where: { id },
        data: {
          status: effectiveStatus,
          result,
          feedback,
          outcome: legacyOutcomeFor(result, effectiveStatus),
        },
      })

      let referralStatus = existing.referral.status
      if (result === 'SELECTED' && effectiveStatus === 'COMPLETED') {
        if (referralStatus === 'SHORTLISTED') {
          if (
            canTransitionPlacement('SHORTLISTED', 'INTERVIEWING') &&
            canTransitionPlacement('INTERVIEWING', 'SELECTED')
          ) {
            referralStatus = 'SELECTED'
          }
        } else if (referralStatus === 'INTERVIEWING' && canTransitionPlacement('INTERVIEWING', 'SELECTED')) {
          referralStatus = 'SELECTED'
        }
      }

      if (referralStatus !== existing.referral.status) {
        const referralData: Prisma.PlacementReferralUpdateInput = { status: referralStatus }
        await tx.placementReferral.update({
          where: { id: existing.referral.id },
          data: referralData,
        })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_INTERVIEW_FEEDBACK, 'PlacementInterview', id, {
        companyId: existing.companyId,
        referralId: existing.referralId,
        roundNumber: existing.roundNumber,
        status: effectiveStatus,
        result,
        feedbackRecorded: Boolean(feedback?.trim()),
        referralStatus,
      })

      return interview
    })

    return Response.json({ ok: true, data: updated })
  })
}
