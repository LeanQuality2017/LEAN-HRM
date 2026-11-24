import { db } from '@/lib/db'
import { requireAuth, handle, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'

// GET /api/attendance/late-punches?companyId=...&status=...
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId') || undefined
    const status = url.searchParams.get('status') || undefined

    const scopedIds = await getScopedCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }

    const where: any = {}
    if (companyId) {
      where.companyId = companyId
    } else if (scopedIds) {
      where.companyId = { in: scopedIds }
    }
    if (status) {
      where.status = status
    }

    const items = await db.latePunchQueue.findMany({
      where,
      orderBy: { punchTime: 'desc' },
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
    })

    return Response.json({ ok: true, data: items, count: items.length })
  })
}

