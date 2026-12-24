import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { queryFeeDashboard } from '@/lib/institute/fee-dashboard'
import { getInstituteScope } from '@/lib/institute/scope'

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) return fallback
  return Math.min(n, max)
}

// GET /api/fees/dashboard - reconciled institute fee metrics, summaries, upcoming dues & paginated transactions
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const sp = new URL(req.url).searchParams

    const dateFrom = sp.get('dateFrom') || undefined
    const dateTo = sp.get('dateTo') || undefined
    if (dateFrom && !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      throw new ApiError(400, 'dateFrom must be YYYY-MM-DD')
    }
    if (dateTo && !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      throw new ApiError(400, 'dateTo must be YYYY-MM-DD')
    }

    const data = await queryFeeDashboard(scopeIds, {
      dateFrom,
      dateTo,
      courseId: sp.get('courseId') || undefined,
      batchId: sp.get('batchId') || undefined,
      studentId: sp.get('studentId') || undefined,
      method: sp.get('method') || undefined,
      status: sp.get('status') || undefined,
      category: sp.get('category') || undefined,
      search: sp.get('search') || undefined,
      page: parsePositiveInt(sp.get('page'), 1, 10000),
      pageSize: parsePositiveInt(sp.get('pageSize'), 25, 100),
    })

    return Response.json(
      { ok: true, data, page: data.page, pageSize: data.pageSize, total: data.total },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  })
}
