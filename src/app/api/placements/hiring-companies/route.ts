import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { resolveCreateCompanyId } from '@/lib/institute/scope'
import { parsePaginationParams } from '@/lib/pagination'
import {
  hiringCompanyCreateSchema,
} from '@/lib/institute/placement-validation'
import {
  assertPlacementManageAccess,
  isUniqueConstraintError,
  normalizeHiringCompanyOrThrow,
  normalizeNameForUniqueness,
  requirePlacementScope,
} from '@/lib/institute/placement-service'

// GET /api/placements/hiring-companies - paginated, searchable institute hiring partners
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)
    const q = url.searchParams.get('q')?.trim() ?? ''
    const includeArchived = url.searchParams.get('includeArchived') === 'true'

    const where: Prisma.HiringCompanyWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(includeArchived ? {} : { archivedAt: null }),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { location: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const [total, rows] = await Promise.all([
      db.hiringCompany.count({ where }),
      db.hiringCompany.findMany({
        where,
        orderBy: { name: 'asc' },
        skip,
        take: pageSize,
        include: {
          _count: { select: { recruiters: true, referrals: true } },
          recruiters: {
            where: { archivedAt: null },
            orderBy: { name: 'asc' },
            select: { id: true, name: true, email: true, phone: true, archivedAt: true },
          },
        },
      }),
    ])

    return Response.json({ ok: true, data: rows, page, pageSize, total })
  })
}

// POST /api/placements/hiring-companies - create a hiring partner in an authorized institute
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const body = validateBody(hiringCompanyCreateSchema, await req.json())
    const normalized = normalizeHiringCompanyOrThrow({
      name: body.name,
      website: body.website,
      location: body.location,
    })
    const companyId = await resolveCreateCompanyId(scopeIds, {
      requestedCompanyId: body.companyId,
    })
    assertPlacementManageAccess(auth, scopeIds, companyId)

    try {
      const created = await db.$transaction(async (tx) => {
        const record = await tx.hiringCompany.create({
          data: {
            companyId,
            name: normalized.name,
            normalizedName: normalizeNameForUniqueness(normalized.name),
            website: normalized.website,
            location: normalized.location,
            createdById: auth.userId,
            updatedById: auth.userId,
          },
        })
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_HIRING_COMPANY_CREATE, 'HiringCompany', record.id, {
          companyId,
          name: record.name,
        })
        return record
      })
      return Response.json({ ok: true, data: created })
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError(409, 'A hiring company with this name already exists for the institute')
      }
      throw err
    }
  })
}
