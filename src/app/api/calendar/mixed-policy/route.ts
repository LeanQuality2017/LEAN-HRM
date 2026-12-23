import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { validateBody, mixedLeavePolicySchema } from '@/lib/validation'
import { logAudit } from '@/lib/audit'

// PATCH /api/calendar/mixed-policy (SUPER_ADMIN only)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(mixedLeavePolicySchema, await req.json())

    const existing = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, mixedLeaveSandwichPolicy: true },
    })
    if (!existing) throw new ApiError(404, 'Company not found')

    const updated = await db.$transaction(async (tx) => {
      const company = await tx.company.update({
        where: { id: body.companyId },
        data: { mixedLeaveSandwichPolicy: body.mixedLeaveSandwichPolicy },
        select: { id: true, code: true, name: true, mixedLeaveSandwichPolicy: true },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.LEAVE_MIXED_POLICY_UPDATE,
        'Company',
        body.companyId,
        {
          oldPolicy: existing.mixedLeaveSandwichPolicy,
          newPolicy: company.mixedLeaveSandwichPolicy,
        }
      )

      return company
    })

    return Response.json({ ok: true, data: updated })
  })
}
