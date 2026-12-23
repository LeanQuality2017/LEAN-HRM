import { Prisma } from '@prisma/client'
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
  departmentMasterCreateSchema,
  normalizeMasterName,
} from '@/lib/employees/employment-policy'

// GET /api/settings/departments?companyId=&includeInactive=true
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')
    const includeInactive = url.searchParams.get('includeInactive') === 'true'

    const administeredIds = await getAdministeredCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    }

    const where: Prisma.DepartmentWhereInput = {}
    if (companyId) {
      where.companyId = companyId
    } else if (administeredIds !== null) {
      where.companyId = { in: administeredIds }
    }
    if (!includeInactive) {
      where.isActive = true
    }

    const data = await db.department.findMany({
      where,
      orderBy: [{ name: 'asc' }],
      select: {
        id: true,
        companyId: true,
        name: true,
        code: true,
        description: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { assignments: true } },
      },
    })

    return Response.json({ ok: true, data })
  })
}

// POST /api/settings/departments
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const body = validateBody(departmentMasterCreateSchema, await req.json())
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, isActive: true },
    })
    if (!company) throw new ApiError(404, 'Company not found')

    const normalizedName = normalizeMasterName(body.name)

    const created = await db.$transaction(async (tx) => {
      const existing = await tx.department.findMany({
        where: { companyId: body.companyId },
        select: { id: true, name: true, normalizedName: true },
      })
      const dup = existing.find(
        (d) => (d.normalizedName ?? normalizeMasterName(d.name)) === normalizedName
      )
      if (dup) {
        throw new ApiError(409, `Department "${body.name}" already exists in this company`)
      }

      const row = await tx.department.create({
        data: {
          companyId: body.companyId,
          name: body.name,
          normalizedName,
          code: body.code ?? null,
          description: body.description ?? null,
          isActive: true,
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

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.DEPARTMENT_CREATE, 'Department', row.id, {
        companyId: row.companyId,
        name: row.name,
        code: row.code,
      })

      return row
    })

    return Response.json({ ok: true, data: created }, { status: 201 })
  })
}
