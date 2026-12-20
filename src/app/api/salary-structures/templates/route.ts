import { Prisma } from '@prisma/client'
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
  copyComponentStructureOnly,
  salaryTemplateCreateSchema,
  SalaryStructureValidationError,
  validateTemplateComponents,
} from '@/lib/payroll/salary-structure'
import {
  getCompanyBusinessDate,
  loadActiveApprovedStructure,
  PRIVATE_NO_STORE_HEADERS,
} from '@/lib/payroll/salary-structure-api'

/**
 * GET /api/salary-structures/templates?companyId=<id>&status=active|archived|all
 * Lists reusable company-specific salary templates (component metadata ONLY — no amounts or rates).
 * Defaults to status=active so normal selectors exclude archived templates.
 * Strictly SUPER_ADMIN and scoped COMPANY_ADMIN only.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')?.trim() || null
    const rawStatus = (url.searchParams.get('status') || 'active').trim().toLowerCase()
    if (rawStatus !== 'active' && rawStatus !== 'archived' && rawStatus !== 'all') {
      throw new ApiError(400, 'Invalid status query parameter; expected active, archived, or all')
    }

    const administeredIds = await getAdministeredCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    } else if (administeredIds !== null && administeredIds.length === 0) {
      return Response.json({ ok: true, data: [] }, { headers: PRIVATE_NO_STORE_HEADERS })
    }

    const where: Prisma.SalaryTemplateWhereInput = {
      ...(companyId
        ? { companyId }
        : administeredIds !== null
          ? { companyId: { in: administeredIds } }
          : {}),
      ...(rawStatus === 'active'
        ? { archivedAt: null }
        : rawStatus === 'archived'
          ? { archivedAt: { not: null } }
          : {}),
    }

    const templates = await db.salaryTemplate.findMany({
      where,
      include: { archivedBy: { select: { name: true } } },
      orderBy: [{ name: 'asc' }],
    })

    const data = templates.map((t) => ({
      id: t.id,
      companyId: t.companyId,
      name: t.name,
      description: t.description,
      components: JSON.parse(t.componentsJson),
      archivedAt: t.archivedAt ? t.archivedAt.toISOString() : null,
      archivedById: t.archivedById,
      archivedByName: t.archivedBy?.name ?? null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    }))

    return Response.json({ ok: true, data }, { headers: PRIVATE_NO_STORE_HEADERS })
  })
}

/**
 * POST /api/salary-structures/templates
 * Creates a reusable company-specific salary template.
 * Supports copying component names & classifications ONLY from another employee's
 * currently ACTIVE approved structure in the same company (strips amounts, percentage rates, PII, history).
 */
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(salaryTemplateCreateSchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    let metadataOnly: ReturnType<typeof validateTemplateComponents>
    if (body.sourceEmployeeId) {
      const { businessDate, businessDateKey } = await getCompanyBusinessDate(db, body.companyId)
      const sourceStructure = await loadActiveApprovedStructure(
        db,
        body.companyId,
        body.sourceEmployeeId,
        businessDate
      )
      if (!sourceStructure) {
        throw new ApiError(
          404,
          `No currently active approved salary structure found for source employee in this company as of ${businessDateKey}`
        )
      }
      metadataOnly = copyComponentStructureOnly(sourceStructure.components)
    } else if (body.components && body.components.length > 0) {
      try {
        metadataOnly = validateTemplateComponents(body.components)
      } catch (err) {
        if (err instanceof SalaryStructureValidationError) {
          throw new ApiError(400, err.message, { code: err.code, field: err.field })
        }
        throw err
      }
    } else {
      throw new ApiError(400, 'Provide either sourceEmployeeId or components list')
    }

    if (metadataOnly.length === 0) {
      throw new ApiError(400, 'No valid non-reserved salary components found to store in template')
    }

    const existing = await db.salaryTemplate.findUnique({
      where: {
        companyId_name: {
          companyId: body.companyId,
          name: body.name,
        },
      },
      select: { id: true, archivedAt: true },
    })
    if (existing) {
      if (existing.archivedAt) {
        throw new ApiError(
          409,
          `An archived salary template named "${body.name}" already exists for this company. Restore it from the Archived tab or choose a different name.`
        )
      }
      throw new ApiError(409, `A salary template named "${body.name}" already exists for this company`)
    }

    const created = await db.$transaction(async (tx) => {
      const tpl = await tx.salaryTemplate.create({
        data: {
          companyId: body.companyId,
          name: body.name,
          description: body.description?.trim() || null,
          componentsJson: JSON.stringify(metadataOnly),
          createdById: auth.userId,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.SALARY_TEMPLATE_CREATE, 'SalaryTemplate', tpl.id, {
        companyId: body.companyId,
        name: tpl.name,
        componentCount: metadataOnly.length,
        copiedFromEmployee: Boolean(body.sourceEmployeeId),
      })

      return tpl
    })

    return Response.json(
      {
        ok: true,
        data: {
          id: created.id,
          companyId: created.companyId,
          name: created.name,
          description: created.description,
          components: metadataOnly,
          archivedAt: null,
          archivedById: null,
          archivedByName: null,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      },
      { status: 201, headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
