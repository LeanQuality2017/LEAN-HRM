import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { parsePaginationParams } from '@/lib/pagination'
import { recruiterCreateSchema } from '@/lib/institute/placement-validation'
import {
  assertHiringCompanyAccessible,
  assertPlacementManageAccess,
  normalizeOptionalEmailOrThrow,
  normalizeOptionalPhoneOrThrow,
  requirePlacementScope,
} from '@/lib/institute/placement-service'

// GET /api/placements/recruiters - list recruiters for authorized institute hiring partners
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)
    const q = url.searchParams.get('q')?.trim() ?? ''
    const hiringCompanyId = url.searchParams.get('hiringCompanyId')?.trim() ?? ''
    const includeArchived = url.searchParams.get('includeArchived') === 'true'

    const where: Prisma.RecruiterWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(includeArchived ? {} : { archivedAt: null }),
      ...(hiringCompanyId ? { hiringCompanyId } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const [total, rows] = await Promise.all([
      db.recruiter.count({ where }),
      db.recruiter.findMany({
        where,
        orderBy: { name: 'asc' },
        skip,
        take: pageSize,
        include: {
          hiringCompany: { select: { id: true, name: true, archivedAt: true } },
        },
      }),
    ])

    return Response.json({ ok: true, data: rows, page, pageSize, total })
  })
}

// POST /api/placements/recruiters - add a recruiter to an institute-scoped hiring partner
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const body = validateBody(recruiterCreateSchema, await req.json())

    const hiringCompany = await assertHiringCompanyAccessible(db, scopeIds, body.hiringCompanyId)
    assertPlacementManageAccess(auth, scopeIds, hiringCompany.companyId)
    if (body.companyId && body.companyId !== hiringCompany.companyId) {
      throw new ApiError(400, 'Hiring company must belong to the selected institute company')
    }

    const name = body.name.trim().replace(/\s+/g, ' ')
    const email = normalizeOptionalEmailOrThrow(body.email, 'Recruiter email')
    const phone = normalizeOptionalPhoneOrThrow(body.phone, 'Recruiter phone')

    const created = await db.$transaction(async (tx) => {
      const record = await tx.recruiter.create({
        data: {
          companyId: hiringCompany.companyId,
          hiringCompanyId: hiringCompany.id,
          name,
          email,
          phone,
          createdById: auth.userId,
        },
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_RECRUITER_CREATE, 'Recruiter', record.id, {
        companyId: hiringCompany.companyId,
        hiringCompanyId: hiringCompany.id,
      })
      return record
    })

    return Response.json({ ok: true, data: created })
  })
}
