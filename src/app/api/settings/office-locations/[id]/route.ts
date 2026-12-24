import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import {
  normalizeMasterName,
  officeLocationMasterUpdateSchema,
} from '@/lib/employees/employment-policy'

// PATCH /api/settings/office-locations/[id]
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(officeLocationMasterUpdateSchema, await req.json())
    const administeredIds = await getAdministeredCompanyIds(auth)

    const updated = await db.$transaction(async (tx) => {
      const existing = await tx.officeLocation.findUnique({ where: { id } })
      if (!existing) throw new ApiError(404, 'Office location not found')
      assertCompanyInScope(existing.companyId, administeredIds)

      let nextNormalized = existing.normalizedName
      if (body.name !== undefined) {
        nextNormalized = normalizeMasterName(body.name)
        const dup = await tx.officeLocation.findFirst({
          where: {
            companyId: existing.companyId,
            normalizedName: nextNormalized,
            id: { not: id },
          },
          select: { id: true },
        })
        if (dup) {
          throw new ApiError(409, `Office location "${body.name}" already exists in this company`)
        }
      }

      const row = await tx.officeLocation.update({
        where: { id },
        data: {
          name: body.name ?? undefined,
          normalizedName: nextNormalized,
          code: body.code !== undefined ? body.code : undefined,
          city: body.city ?? undefined,
          state: body.state ?? undefined,
          country: body.country ?? undefined,
          address: body.address !== undefined ? body.address : undefined,
          isActive: body.isActive !== undefined ? body.isActive : undefined,
        },
        select: {
          id: true,
          companyId: true,
          name: true,
          code: true,
          city: true,
          state: true,
          country: true,
          address: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      })

      const action =
        body.isActive !== undefined && body.isActive !== existing.isActive
          ? AUDIT_ACTIONS.OFFICE_LOCATION_TOGGLE
          : AUDIT_ACTIONS.OFFICE_LOCATION_UPDATE

      await logAudit(tx, auth.userId, action, 'OfficeLocation', row.id, {
        companyId: row.companyId,
        name: row.name,
        isActive: row.isActive,
      })

      return row
    })

    return Response.json({ ok: true, data: updated })
  })
}
