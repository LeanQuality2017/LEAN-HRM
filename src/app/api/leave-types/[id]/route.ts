import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope, parseJsonBody } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { validateBody, leaveTypeUpdateSchema } from '@/lib/validation'
import { logAudit } from '@/lib/audit'

// PATCH /api/leave-types/:id - update annual entitlement / unpaid flag / name
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const existing = await db.leaveType.findUnique({ where: { id } })
    if (!existing) throw new ApiError(404, 'Leave type not found')

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(existing.companyId, scopedIds)

    const body = validateBody(leaveTypeUpdateSchema, await parseJsonBody(req))

    if (
      (body.isCarryForwardEligible !== undefined || body.isEncashable !== undefined) &&
      auth.role !== ROLES.SUPER_ADMIN
    ) {
      throw new ApiError(
        403,
        'Forbidden: only Super Admin can configure carry-forward or encashment eligibility'
      )
    }

    const nextIsUnpaid = body.isUnpaid ?? existing.isUnpaid
    const nextCfEligible = nextIsUnpaid ? false : body.isCarryForwardEligible
    const nextEncashable = nextIsUnpaid ? false : body.isEncashable

    if (body.name && body.name.trim() !== existing.name) {
      const duplicate = await db.leaveType.findUnique({
        where: { companyId_name: { companyId: existing.companyId, name: body.name.trim() } },
      })
      if (duplicate) {
        throw new ApiError(409, 'A leave type with this name already exists for the company')
      }
    }

    const updated = await db.$transaction(async (tx) => {
      const leaveType = await tx.leaveType.update({
        where: { id },
        data: {
          name: body.name?.trim(),
          daysPerYear: body.daysPerYear,
          isUnpaid: body.isUnpaid,
          isActive: body.isActive,
          isCarryForwardEligible: nextCfEligible,
          isEncashable: nextEncashable,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.LEAVE_TYPE_UPDATE, 'LeaveType', id, {
        companyId: existing.companyId,
        oldValues: {
          name: existing.name,
          daysPerYear: existing.daysPerYear,
          isUnpaid: existing.isUnpaid,
          isActive: existing.isActive,
          isCarryForwardEligible: existing.isCarryForwardEligible,
          isEncashable: existing.isEncashable,
        },
        newValues: {
          name: leaveType.name,
          daysPerYear: leaveType.daysPerYear,
          isUnpaid: leaveType.isUnpaid,
          isActive: leaveType.isActive,
          isCarryForwardEligible: leaveType.isCarryForwardEligible,
          isEncashable: leaveType.isEncashable,
        },
      })

      return leaveType
    })

    return Response.json({ ok: true, data: updated })
  })
}
