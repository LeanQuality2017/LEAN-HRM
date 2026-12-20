import { z } from 'zod'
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
import { copyComponentStructureOnly } from '@/lib/payroll/salary-structure'
import {
  getCompanyBusinessDate,
  loadActiveApprovedStructure,
  PRIVATE_NO_STORE_HEADERS,
} from '@/lib/payroll/salary-structure-api'

const copyStructureSchema = z
  .object({
    companyId: z.string().trim().min(1, 'companyId is required'),
    sourceEmployeeId: z.string().trim().min(1, 'sourceEmployeeId is required'),
  })
  .strict()

/**
 * GET /api/salary-structures/copy-structure?companyId=<id>
 * Lists employees who have a currently ACTIVE approved company-owned salary structure
 * effective on the company's current business date. Excludes future scheduled,
 * superseded, draft, rejected, pending, and ambiguous legacy (companyId = null) records.
 * Returns IDENTITY ONLY — zero salary amounts, zero rates.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')?.trim() || ''
    if (!companyId) throw new ApiError(400, 'companyId query parameter is required')

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(companyId, administeredIds)

    const { businessDate } = await getCompanyBusinessDate(db, companyId)

    const structures = await db.salaryStructure.findMany({
      where: {
        companyId,
        effectiveFrom: { lte: businessDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: businessDate } }],
      },
      distinct: ['employeeId'],
      orderBy: [{ employeeId: 'asc' }, { effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
      select: {
        employeeId: true,
        employee: {
          select: {
            id: true,
            employeeCode: true,
            designation: true,
            user: { select: { name: true } },
          },
        },
      },
    })

    const data = structures
      .map((s) => ({
        employeeId: s.employee.id,
        employeeCode: s.employee.employeeCode,
        employeeName: s.employee.user.name,
        designation: s.employee.designation,
      }))
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName))

    return Response.json({ ok: true, data }, { headers: PRIVATE_NO_STORE_HEADERS })
  })
}

/**
 * POST /api/salary-structures/copy-structure
 * Copies ONLY component identifiers, display names, earning/deduction
 * classifications, and calculation types from the employee's currently ACTIVE
 * approved structure in the same company on the current business date.
 * Never selects future scheduled, superseded, unapproved, or ambiguous legacy structures.
 * Strips ALL amounts, percentage rates, bases, employee info, and history.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(copyStructureSchema, raw)
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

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
        `No currently active approved salary structure found for this employee as of ${businessDateKey}. Future scheduled, superseded, draft, pending, rejected, and ambiguous legacy structures cannot be used as a copy source.`
      )
    }

    const metadataOnly = copyComponentStructureOnly(sourceStructure.components)
    return Response.json(
      {
        ok: true,
        data: {
          components: metadataOnly,
          sourceEffectiveFrom: sourceStructure.effectiveFrom.toISOString().slice(0, 10),
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
