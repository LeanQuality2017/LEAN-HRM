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
  designationMasterUpdateSchema,
  normalizeMasterName,
} from '@/lib/employees/employment-policy'

// PATCH /api/settings/designations/[id]
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(designationMasterUpdateSchema, await req.json())
    const administeredIds = await getAdministeredCompanyIds(auth)

    const updated = await db.$transaction(async (tx) => {
      const existing = await tx.designation.findUnique({ where: { id } })
      if (!existing) throw new ApiError(404, 'Designation not found')
      assertCompanyInScope(existing.companyId, administeredIds)

      let nextNormalized = existing.normalizedName
      if (body.name !== undefined) {
        nextNormalized = normalizeMasterName(body.name)
        const dup = await tx.designation.findFirst({
          where: {
            companyId: existing.companyId,
            normalizedName: nextNormalized,
            id: { not: id },
          },
          select: { id: true },
        })
        if (dup) {
          throw new ApiError(409, `Designation "${body.name}" already exists in this company`)
        }
      }

      const row = await tx.designation.update({
        where: { id },
        data: {
          name: body.name ?? undefined,
          normalizedName: nextNormalized,
          code: body.code !== undefined ? body.code : undefined,
          description: body.description !== undefined ? body.description : undefined,
          isActive: body.isActive !== undefined ? body.isActive : undefined,
        },
        select: {
          id: true,
          companyId: true,
          name: true,
          code: true,
          description: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      })

      const action =
        body.isActive !== undefined && body.isActive !== existing.isActive
          ? AUDIT_ACTIONS.DESIGNATION_TOGGLE
          : AUDIT_ACTIONS.DESIGNATION_UPDATE

      await logAudit(tx, auth.userId, action, 'Designation', row.id, {
        companyId: row.companyId,
        name: row.name,
        isActive: row.isActive,
      })

      return row
    })

    return Response.json({ ok: true, data: updated })
  })
}
