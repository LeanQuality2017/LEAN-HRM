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
  normalizeMasterName,
  officeLocationMasterCreateSchema,
} from '@/lib/employees/employment-policy'

// GET /api/settings/office-locations?companyId=&includeInactive=true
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

    const where: Prisma.OfficeLocationWhereInput = {}
    if (companyId) {
      where.companyId = companyId
    } else if (administeredIds !== null) {
      where.companyId = { in: administeredIds }
    }
    if (!includeInactive) {
      where.isActive = true
    }

    const data = await db.officeLocation.findMany({
      where,
      orderBy: [{ name: 'asc' }],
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
        _count: { select: { assignments: true } },
      },
    })

    return Response.json({ ok: true, data })
  })
}

// POST /api/settings/office-locations
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const body = validateBody(officeLocationMasterCreateSchema, await req.json())
    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true },
    })
    if (!company) throw new ApiError(404, 'Company not found')

    const normalizedName = normalizeMasterName(body.name)

    const created = await db.$transaction(async (tx) => {
      const existing = await tx.officeLocation.findUnique({
        where: { companyId_normalizedName: { companyId: body.companyId, normalizedName } },
        select: { id: true },
      })
      if (existing) {
        throw new ApiError(409, `Office location "${body.name}" already exists in this company`)
      }

      const row = await tx.officeLocation.create({
        data: {
          companyId: body.companyId,
          name: body.name,
          normalizedName,
          code: body.code ?? null,
          city: body.city,
          state: body.state,
          country: body.country,
          address: body.address ?? null,
          isActive: true,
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

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.OFFICE_LOCATION_CREATE, 'OfficeLocation', row.id, {
        companyId: row.companyId,
        name: row.name,
        city: row.city,
      })

      return row
    })

    return Response.json({ ok: true, data: created }, { status: 201 })
  })
}
