import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getScopedCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { HR_ROLES, ADMIN_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody, companyWeekOffUpdateSchema } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { normalizeWeeklyOffDays } from '@/lib/calendar/week-off'

const COMPANY_SELECT = {
  id: true,
  code: true,
  name: true,
  type: true,
  timezone: true,
  weeklyOffDays: true,
  updatedAt: true,
} as const

// GET /api/calendar/week-off - week-off policy for scoped companies
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopedIds = await getScopedCompanyIds(auth)
    const companyId = new URL(req.url).searchParams.get('companyId')?.trim() || null

    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
      const company = await db.company.findUnique({
        where: { id: companyId },
        select: COMPANY_SELECT,
      })
      if (!company) {
        throw new ApiError(404, 'Company not found')
      }
      return Response.json({ ok: true, data: [company] })
    }

    const where = scopedIds ? { id: { in: scopedIds } } : {}
    const data = await db.company.findMany({
      where,
      select: COMPANY_SELECT,
      orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
    })
    return Response.json({ ok: true, data })
  })
}

// PATCH /api/calendar/week-off - update a company's weeklyOffDays (SUPER_ADMIN + scoped COMPANY_ADMIN)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(companyWeekOffUpdateSchema, raw)
    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(body.companyId, scopedIds)

    const normalizedDays = normalizeWeeklyOffDays(body.weeklyOffDays)

    const saved = await db.$transaction(async (tx) => {
      const existing = await tx.company.findUnique({
        where: { id: body.companyId },
        select: COMPANY_SELECT,
      })
      if (!existing) {
        throw new ApiError(404, 'Company not found')
      }

      const company = await tx.company.update({
        where: { id: body.companyId },
        data: { weeklyOffDays: normalizedDays },
        select: COMPANY_SELECT,
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.COMPANY_WEEK_OFF_UPDATE, 'Company', company.id, {
        companyCode: company.code,
        oldWeeklyOffDays: existing.weeklyOffDays,
        newWeeklyOffDays: company.weeklyOffDays,
      })

      return company
    })

    return Response.json({ ok: true, data: saved })
  })
}
