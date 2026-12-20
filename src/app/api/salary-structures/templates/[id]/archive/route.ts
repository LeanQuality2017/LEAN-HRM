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
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'

/**
 * POST /api/salary-structures/templates/[id]/archive
 * Non-destructively archives a reusable salary template.
 * Preserves previously created salary structures and proposals.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const existing = await db.salaryTemplate.findUnique({ where: { id } })
    if (!existing) throw new ApiError(404, 'Salary template not found')

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(existing.companyId, administeredIds)

    if (existing.archivedAt !== null) {
      throw new ApiError(409, 'Salary template is already archived.')
    }

    const archived = await db.$transaction(async (tx) => {
      const result = await tx.salaryTemplate.updateMany({
        where: { id: existing.id, archivedAt: null },
        data: { archivedAt: new Date(), archivedById: auth.userId },
      })
      if (result.count !== 1) {
        throw new ApiError(409, 'Salary template is already archived.')
      }

      const tpl = await tx.salaryTemplate.findUniqueOrThrow({
        where: { id: existing.id },
        include: { archivedBy: { select: { name: true } } },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.SALARY_TEMPLATE_ARCHIVE, 'SalaryTemplate', tpl.id, {
        companyId: existing.companyId,
        name: tpl.name,
      })

      return tpl
    })

    return Response.json(
      {
        ok: true,
        data: {
          id: archived.id,
          companyId: archived.companyId,
          name: archived.name,
          archivedAt: archived.archivedAt ? archived.archivedAt.toISOString() : null,
          archivedById: archived.archivedById,
          archivedByName: archived.archivedBy?.name ?? null,
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
