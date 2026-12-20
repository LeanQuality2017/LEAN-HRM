import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import {
  SalaryStructureValidationError,
  salaryTemplateUpdateSchema,
  validateTemplateComponents,
} from '@/lib/payroll/salary-structure'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'

/**
 * GET /api/salary-structures/templates/[id]
 * Retrieves a single reusable company-specific salary template (metadata only).
 * Permanent DELETE is intentionally not exposed through normal administration;
 * use POST /api/salary-structures/templates/[id]/archive and /restore instead.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const tpl = await db.salaryTemplate.findUnique({
      where: { id },
      include: { archivedBy: { select: { name: true } } },
    })
    if (!tpl) throw new ApiError(404, 'Salary template not found')

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(tpl.companyId, administeredIds)

    return Response.json(
      {
        ok: true,
        data: {
          id: tpl.id,
          companyId: tpl.companyId,
          name: tpl.name,
          description: tpl.description,
          components: JSON.parse(tpl.componentsJson),
          archivedAt: tpl.archivedAt ? tpl.archivedAt.toISOString() : null,
          archivedById: tpl.archivedById,
          archivedByName: tpl.archivedBy?.name ?? null,
          createdAt: tpl.createdAt.toISOString(),
          updatedAt: tpl.updatedAt.toISOString(),
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}

/**
 * PATCH /api/salary-structures/templates/[id]
 * Updates active template metadata only. Archived templates cannot be edited until restored.
 * Never modifies existing salary structures or proposals.
 * Rejects unexpected monetary fields via strict Zod schema.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(salaryTemplateUpdateSchema, raw)
    const existing = await db.salaryTemplate.findUnique({ where: { id } })
    if (!existing) throw new ApiError(404, 'Salary template not found')

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(existing.companyId, administeredIds)

    if (existing.archivedAt !== null) {
      throw new ApiError(409, 'Archived salary templates cannot be edited until restored.')
    }

    let metadataOnly: ReturnType<typeof validateTemplateComponents>
    try {
      metadataOnly = validateTemplateComponents(body.components)
    } catch (err) {
      if (err instanceof SalaryStructureValidationError) {
        throw new ApiError(400, err.message, { code: err.code, field: err.field })
      }
      throw err
    }

    if (body.name !== existing.name) {
      const dup = await db.salaryTemplate.findUnique({
        where: {
          companyId_name: {
            companyId: existing.companyId,
            name: body.name,
          },
        },
        select: { id: true, archivedAt: true },
      })
      if (dup && dup.id !== existing.id) {
        throw new ApiError(
          409,
          dup.archivedAt
            ? `An archived salary template named "${body.name}" already exists for this company. Restore it or choose a different name.`
            : `A salary template named "${body.name}" already exists for this company`
        )
      }
    }

    const updated = await db.$transaction(async (tx) => {
      const tpl = await tx.salaryTemplate.update({
        where: { id: existing.id },
        data: {
          name: body.name,
          description: body.description?.trim() || null,
          componentsJson: JSON.stringify(metadataOnly),
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.SALARY_TEMPLATE_UPDATE, 'SalaryTemplate', tpl.id, {
        companyId: existing.companyId,
        name: tpl.name,
        componentCount: metadataOnly.length,
      })

      return tpl
    })

    return Response.json(
      {
        ok: true,
        data: {
          id: updated.id,
          companyId: updated.companyId,
          name: updated.name,
          description: updated.description,
          components: metadataOnly,
          archivedAt: null,
          archivedById: null,
          archivedByName: null,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
