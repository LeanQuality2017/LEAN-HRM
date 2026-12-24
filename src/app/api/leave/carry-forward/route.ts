import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getScopedCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { validateBody, leaveCarryForwardRunSchema } from '@/lib/validation'
import { runMonthlyCarryForward } from '@/lib/leave/carry-forward-runner'
import { toZonedParts } from '@/lib/shared/timezone'

// POST /api/leave/carry-forward - Manual, idempotent monthly carry-forward trigger (max 1/mo, 6/yr)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'Invalid JSON body')
    }

    const body = validateBody(leaveCarryForwardRunSchema, raw)
    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(body.companyId, scopedIds)

    const company = await db.company.findUnique({
      where: { id: body.companyId },
      select: { id: true, isActive: true, timezone: true },
    })
    if (!company || !company.isActive) {
      throw new ApiError(404, 'Company not found')
    }

    const tz = company.timezone || 'Asia/Kolkata'
    const nowZoned = toZonedParts(new Date().toISOString(), tz)
    if (
      body.year > nowZoned.year ||
      (body.year === nowZoned.year && body.month > nowZoned.month)
    ) {
      throw new ApiError(400, 'Cannot run carry forward for a future period')
    }

    const result = await runMonthlyCarryForward({
      companyId: body.companyId,
      year: body.year,
      month: body.month,
      dryRun: body.dryRun === true,
      actorUserId: auth.userId,
    })

    return Response.json({ ok: true, data: result })
  })
}
