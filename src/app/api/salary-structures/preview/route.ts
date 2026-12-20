import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { serializeMoney } from '@/lib/payroll/money'
import {
  calculateSalaryStructure,
  compareSalaryStructures,
  salaryStructurePreviewSchema,
  SalaryStructureValidationError,
} from '@/lib/payroll/salary-structure'
import {
  PRIVATE_NO_STORE_HEADERS,
  toComparableComponents,
} from '@/lib/payroll/salary-structure-api'

/**
 * POST /api/salary-structures/preview
 * Pure server-side live calculation preview using the exact same authoritative
 * calculation function used on save and approval. Optionally compares against
 * the employee's current approved structure in the specified company.
 * Does not persist any data.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(salaryStructurePreviewSchema, raw)

    let calculated: ReturnType<typeof calculateSalaryStructure>
    try {
      calculated = calculateSalaryStructure(body.components)
    } catch (err) {
      if (err instanceof SalaryStructureValidationError) {
        throw new ApiError(400, err.message, { code: err.code, field: err.field })
      }
      throw err
    }

    let comparison: ReturnType<typeof compareSalaryStructures> | null = null

    if (body.companyId && body.employeeId) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      assertCompanyInScope(body.companyId, administeredIds)

      const now = new Date()
      const current = await db.salaryStructure.findFirst({
        where: {
          companyId: body.companyId,
          employeeId: body.employeeId,
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
        },
        include: { components: true },
        orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
      })

      comparison = compareSalaryStructures(
        current ? toComparableComponents(current.components) : null,
        toComparableComponents(calculated.components)
      )
    }

    return Response.json(
      {
        ok: true,
        data: {
          components: calculated.components.map((c) => ({
            code: c.code,
            displayName: c.displayName,
            type: c.type,
            calculationType: c.calculationType,
            fixedAmount: c.fixedAmount ? serializeMoney(c.fixedAmount) : null,
            percentageValue: c.percentageValue ? c.percentageValue.toFixed(4) : null,
            percentageBasis: c.percentageBasis,
            resolvedAmount: serializeMoney(c.resolvedAmount),
            isTaxable: c.isTaxable,
            isStatutory: c.isStatutory,
            sortOrder: c.sortOrder,
          })),
          summary: calculated.serializedSummary,
          comparison,
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
