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
  departmentMasterUpdateSchema,
  normalizeMasterName,
} from '@/lib/employees/employment-policy'

// PATCH /api/settings/departments/[id]
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const { id } = await context.params
    const body = validateBody(departmentMasterUpdateSchema, await req.json())
    const administeredIds = await getAdministeredCompanyIds(auth)

    const updated = await db.$transaction(async (tx) => {
      const existing = await tx.department.findUnique({ where: { id } })
      if (!existing) throw new ApiError(404, 'Department not found')
      assertCompanyInScope(existing.companyId, administeredIds)

      let nextNormalized = existing.normalizedName ?? normalizeMasterName(existing.name)
      if (body.name !== undefined) {
        nextNormalized = normalizeMasterName(body.name)
        const siblings = await tx.department.findMany({
          where: { companyId: existing.companyId, id: { not: id } },
          select: { id: true, name: true, normalizedName: true },
        })
        const dup = siblings.find(
          (d) => (d.normalizedName ?? normalizeMasterName(d.name)) === nextNormalized
        )
        if (dup) {
          throw new ApiError(409, `Department "${body.name}" already exists in this company`)
        }
      }

      const row = await tx.department.update({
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
          ? AUDIT_ACTIONS.DEPARTMENT_TOGGLE
          : AUDIT_ACTIONS.DEPARTMENT_UPDATE

      await logAudit(tx, auth.userId, action, 'Department', row.id, {
        companyId: row.companyId,
        name: row.name,
        isActive: row.isActive,
      })

      return row
    })

    return Response.json({ ok: true, data: updated })
  })
}
