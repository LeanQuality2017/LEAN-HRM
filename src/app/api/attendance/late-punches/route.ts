import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { parseDiscretePaginationParams } from '@/lib/pagination'

// GET /api/attendance/late-punches?companyId=...&status=...&page=...&pageSize=...
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parseDiscretePaginationParams(url)
    const companyId = url.searchParams.get('companyId') || undefined
    const status = url.searchParams.get('status') || undefined

    const scopedIds = await getScopedCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }

    const where: Prisma.LatePunchQueueWhereInput = {}
    if (companyId) {
      where.companyId = companyId
    } else if (scopedIds) {
      where.companyId = { in: scopedIds }
    }
    if (status) {
      where.status = status
    }

    const [totalCount, items] = await Promise.all([
      typeof db.latePunchQueue?.count === 'function'
        ? db.latePunchQueue.count({ where })
        : Promise.resolve<number | undefined>(undefined),
      db.latePunchQueue.findMany({
        where,
        orderBy: [{ punchTime: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true, email: true } },
            },
          },
          company: { select: { id: true, name: true, code: true } },
        },
      }),
    ])

    const total = typeof totalCount === 'number' ? totalCount : items.length
    return Response.json({ ok: true, data: items, count: items.length, page, pageSize, total })
  })
}

