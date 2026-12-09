import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import {
  ASSET_ASSIGNMENT_OUTCOME,
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  AUDIT_ACTIONS,
  HR_ROLES,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { parsePaginationParams } from '@/lib/pagination'
import { validateBody } from '@/lib/validation'
import { assetCreateSchema } from '@/lib/assets/validation'

// GET /api/assets - list company-scoped assets (HR_ROLES only)
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)

    const companyId = url.searchParams.get('companyId')?.trim() || null
    const status = url.searchParams.get('status')?.trim() || null
    const category = url.searchParams.get('category')?.trim() || null
    const employeeId = url.searchParams.get('employeeId')?.trim() || null
    const q = url.searchParams.get('q')?.trim() || null

    if (companyId) {
      assertCompanyInScope(companyId, administeredIds)
    }
    if (status && !(ASSET_STATUSES as readonly string[]).includes(status)) {
      throw new ApiError(400, 'Unknown asset status filter')
    }
    if (category && !(ASSET_CATEGORIES as readonly string[]).includes(category)) {
      throw new ApiError(400, 'Unknown asset category filter')
    }

    if (administeredIds !== null && administeredIds.length === 0) {
      return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
    }

    const where: Prisma.AssetWhereInput = {}
    if (companyId) {
      where.companyId = companyId
    } else if (administeredIds !== null) {
      where.companyId = { in: administeredIds }
    }

    if (status) where.status = status
    if (category) where.category = category
    if (employeeId) {
      where.assignments = {
        some: { employeeId, outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
      }
    }
    if (q) {
      where.OR = [
        { assetTag: { contains: q, mode: 'insensitive' } },
        { make: { contains: q, mode: 'insensitive' } },
        { model: { contains: q, mode: 'insensitive' } },
        { serialNumber: { contains: q, mode: 'insensitive' } },
      ]
    }

    const [total, rows] = await Promise.all([
      db.asset.count({ where }),
      db.asset.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ createdAt: 'desc' }, { assetTag: 'asc' }],
        include: {
          company: { select: { id: true, code: true, name: true } },
          assignments: {
            where: { outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
            take: 1,
            select: {
              id: true,
              employeeId: true,
              issuedAt: true,
              issueCondition: true,
              acknowledgementRef: true,
              employee: {
                select: {
                  id: true,
                  employeeCode: true,
                  status: true,
                  user: { select: { name: true } },
                },
              },
            },
          },
        },
      }),
    ])

    return Response.json({ ok: true, data: rows, page, pageSize, total })
  })
}

// POST /api/assets - register a new asset in an administered company (HR_ROLES only)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(assetCreateSchema, raw)

    const administeredIds = await getAdministeredCompanyIds(auth)
    assertCompanyInScope(body.companyId, administeredIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, code: true, isActive: true },
    })
    if (!company || !company.isActive) {
      throw new ApiError(404, 'Active company not found')
    }

    const asset = await db.$transaction(async (tx) => {
      const created = await tx.asset.create({
        data: {
          companyId: body.companyId,
          assetTag: body.assetTag,
          category: body.category,
          make: body.make,
          model: body.model,
          serialNumber: body.serialNumber,
          condition: body.condition,
          notes: body.notes,
        },
        include: {
          company: { select: { id: true, code: true, name: true } },
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.ASSET_CREATED, 'Asset', created.id, {
        companyId: created.companyId,
        assetTag: created.assetTag,
        category: created.category,
        serialNumber: created.serialNumber,
      })

      return created
    })

    return Response.json({ ok: true, data: asset }, { status: 201 })
  })
}
