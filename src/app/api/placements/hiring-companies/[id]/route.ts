import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { hiringCompanyUpdateSchema } from '@/lib/institute/placement-validation'
import {
  assertPlacementManageAccess,
  isUniqueConstraintError,
  normalizeHiringCompanyOrThrow,
  normalizeNameForUniqueness,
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
    if (!id) throw new ApiError(400, 'Hiring company id is required')

    const existing = await db.hiringCompany.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Hiring company')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    const body = validateBody(hiringCompanyUpdateSchema, await req.json())
    const normalized = normalizeHiringCompanyOrThrow({
      name: body.name ?? existing.name,
      website: body.website !== undefined ? body.website : existing.website,
      location: body.location !== undefined ? body.location : existing.location,
    })
    const name = normalized.name
    const normalizedName = normalizeNameForUniqueness(normalized.name)

    try {
      const updated = await db.$transaction(async (tx) => {
        const record = await tx.hiringCompany.update({
          where: { id },
          data: {
            name,
            normalizedName,
            website: normalized.website,
            location: normalized.location,
            archivedAt:
              body.archived === true
                ? existing.archivedAt ?? new Date()
                : body.archived === false
                  ? null
                  : undefined,
            updatedById: auth.userId,
          },
        })
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_HIRING_COMPANY_UPDATE, 'HiringCompany', id, {
          companyId: existing.companyId,
          archived: body.archived,
          fields: Object.keys(body),
        })
        return record
      })
      return Response.json({ ok: true, data: updated })
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError(409, 'A hiring company with this name already exists for the institute')
      }
      throw err
    }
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
    if (!id) throw new ApiError(400, 'Hiring company id is required')

    const existing = await db.hiringCompany.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'Hiring company')
    assertPlacementManageAccess(auth, scopeIds, existing.companyId)

    await db.$transaction(async (tx) => {
      await tx.hiringCompany.update({
        where: { id },
        data: { archivedAt: existing.archivedAt ?? new Date(), updatedById: auth.userId },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_HIRING_COMPANY_UPDATE, 'HiringCompany', id, {
        companyId: existing.companyId,
        archived: true,
      })
    })
    return Response.json({ ok: true })
  })
}
