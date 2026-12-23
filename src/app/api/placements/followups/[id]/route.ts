import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { followUpUpdateSchema } from '@/lib/institute/placement-validation'
import {
  assertPlacementManageAccess,
  parseOptionalDate,
  requirePlacementScope,
  syncReferralFollowUpDate,
} from '@/lib/institute/placement-service'

// PATCH /api/placements/followups/[id] - update, reschedule, or complete a follow-up
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Follow-up id is required')

    const existing = await db.placementFollowUp.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Placement follow-up')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    const body = validateBody(followUpUpdateSchema, await req.json())
    if (body.completed === undefined && body.dueAt === undefined && body.note === undefined) {
      throw new ApiError(400, 'No follow-up update provided')
    }

    let dueAt: Date | undefined
    if (body.dueAt !== undefined) {
      if (body.dueAt === null || body.dueAt.trim() === '') {
        throw new ApiError(400, 'Follow-up date is required')
      }
      const parsed = parseOptionalDate(body.dueAt, 'Follow-up date')
      if (!parsed) throw new ApiError(400, 'Follow-up date is required')
      dueAt = parsed
    }

    const updated = await db.$transaction(async (tx) => {
      const now = new Date()
      const record = await tx.placementFollowUp.update({
        where: { id },
        data: {
          ...(dueAt !== undefined ? { dueAt, remindedAt: null } : {}),
          ...(body.note !== undefined ? { note: body.note?.trim() || null } : {}),
          ...(body.completed === true
            ? { completedAt: existing.completedAt ?? now }
            : body.completed === false
              ? { completedAt: null }
              : {}),
        },
      })
      await syncReferralFollowUpDate(tx, existing.referralId)
      const completing = body.completed === true && !existing.completedAt
      await logAudit(
        tx,
        auth.userId,
        completing
          ? AUDIT_ACTIONS.PLACEMENT_FOLLOWUP_COMPLETE
          : AUDIT_ACTIONS.PLACEMENT_FOLLOWUP_UPDATE,
        'PlacementFollowUp',
        id,
        {
          companyId: existing.companyId,
          referralId: existing.referralId,
          completed: record.completedAt !== null,
          fields: Object.keys(body),
        }
      )
      return record
    })

    return Response.json({ ok: true, data: updated })
  })
}
