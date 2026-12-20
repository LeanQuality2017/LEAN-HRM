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
import { salaryTemplateRestoreSchema } from '@/lib/payroll/salary-structure'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'

/**
 * POST /api/salary-structures/templates/[id]/restore
 * Restores an archived salary template back to active status.
 * Accepts optional { name } to resolve duplicate template names within the company.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const text = await req.text()
    let parsedRaw: Record<string, unknown> = {}
    if (text.trim().length > 0) {
      try {
        const json = JSON.parse(text) as unknown
        if (!json || typeof json !== 'object' || Array.isArray(json)) {
          throw new ApiError(400, 'Invalid JSON body')
        }
        parsedRaw = json as Record<string, unknown>
      } catch (err) {
        if (err instanceof ApiError) throw err
        throw new ApiError(400, 'Invalid JSON body')
      }
    }

    const body = validateBody(salaryTemplateRestoreSchema, parsedRaw)
    const existing = await db.salaryTemplate.findUnique({ where: { id } })
    if (!existing) throw new ApiError(404, 'Salary template not found')

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(existing.companyId, administeredIds)

    if (existing.archivedAt === null) {
      throw new ApiError(409, 'Salary template is already active.')
    }

    const targetName = body.name ? body.name.trim() : existing.name
    if (targetName !== existing.name) {
      const dup = await db.salaryTemplate.findUnique({
        where: {
          companyId_name: {
            companyId: existing.companyId,
            name: targetName,
          },
        },
        select: { id: true },
      })
      if (dup && dup.id !== existing.id) {
        throw new ApiError(
          409,
          `A salary template named "${targetName}" already exists for this company. Choose a different name to restore.`
        )
      }
    }

    const restored = await db.$transaction(async (tx) => {
      const result = await tx.salaryTemplate.updateMany({
        where: { id: existing.id, archivedAt: { not: null } },
        data: {
          name: targetName,
          archivedAt: null,
          archivedById: null,
        },
      })
      if (result.count !== 1) {
        throw new ApiError(409, 'Salary template is already active.')
      }

      const tpl = await tx.salaryTemplate.findUniqueOrThrow({
        where: { id: existing.id },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.SALARY_TEMPLATE_RESTORE, 'SalaryTemplate', tpl.id, {
        companyId: existing.companyId,
        previousName: existing.name,
        restoredName: tpl.name,
        renamed: targetName !== existing.name,
      })

      return tpl
    })

    return Response.json(
      {
        ok: true,
        data: {
          id: restored.id,
          companyId: restored.companyId,
          name: restored.name,
          archivedAt: null,
          archivedById: null,
          archivedByName: null,
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
