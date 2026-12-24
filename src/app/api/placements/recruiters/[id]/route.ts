import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { recruiterUpdateSchema } from '@/lib/institute/placement-validation'
import {
  assertPlacementManageAccess,
  normalizeOptionalEmailOrThrow,
  normalizeOptionalPhoneOrThrow,
  requirePlacementScope,
} from '@/lib/institute/placement-service'

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Recruiter id is required')

    const existing = await db.recruiter.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Recruiter')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    const body = validateBody(recruiterUpdateSchema, await req.json())
    const name = body.name !== undefined ? body.name.trim().replace(/\s+/g, ' ') : undefined
    const email =
      body.email !== undefined ? normalizeOptionalEmailOrThrow(body.email, 'Recruiter email') : undefined
    const phone =
      body.phone !== undefined ? normalizeOptionalPhoneOrThrow(body.phone, 'Recruiter phone') : undefined

    const updated = await db.$transaction(async (tx) => {
      const record = await tx.recruiter.update({
        where: { id },
        data: {
          name,
          email,
          phone,
          archivedAt:
            body.archived === true
              ? existing.archivedAt ?? new Date()
              : body.archived === false
                ? null
                : undefined,
        },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_RECRUITER_UPDATE, 'Recruiter', id, {
        companyId: existing.companyId,
        archived: body.archived,
        fields: Object.keys(body),
      })
      return record
    })

    return Response.json({ ok: true, data: updated })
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
    if (!id) throw new ApiError(400, 'Recruiter id is required')

    const existing = await db.recruiter.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Recruiter')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    await db.$transaction(async (tx) => {
      await tx.recruiter.update({
        where: { id },
        data: { archivedAt: existing.archivedAt ?? new Date() },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_RECRUITER_UPDATE, 'Recruiter', id, {
        companyId: existing.companyId,
        archived: true,
      })
    })
    return Response.json({ ok: true })
  })
}
