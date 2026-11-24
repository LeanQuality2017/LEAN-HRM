import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { ROLES, STAFF_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { normalizeDateKey, dateKeyToUtcDate } from '@/lib/calendar'

const calendarOverrideSchema = z.object({
  companyId: z.string().min(1, 'companyId is required'),
  date: z.string().min(1, 'date is required'),
  type: z.enum(['HOLIDAY', 'WEEK_OFF', 'WORKING_DAY']),
  description: z.string().optional(),
})

// GET /api/calendar/overrides?companyId=...
export async function GET(req: Request) {
  return handle(async () => {
    await requireAuth(STAFF_ROLES)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')
    if (!companyId) {
      throw new ApiError(400, 'companyId query parameter is required')
    }

    const data = await db.calendarOverride.findMany({
      where: { companyId },
      orderBy: { date: 'asc' },
    })

    return Response.json({ ok: true, data })
  })
}

// POST /api/calendar/overrides (SUPER_ADMIN only)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(calendarOverrideSchema, await req.json())

    const company = await db.company.findUnique({
      where: { id: body.companyId },
    })
    if (!company) {
      throw new ApiError(404, 'Company not found')
    }

    const dateKey = normalizeDateKey(body.date, company.timezone || 'Asia/Kolkata')
    const normalizedDate = dateKeyToUtcDate(dateKey)

    const override = await db.calendarOverride.upsert({
      where: {
        companyId_date: {
          companyId: body.companyId,
          date: normalizedDate,
        },
      },
      update: {
        type: body.type,
        description: body.description ?? null,
      },
      create: {
        companyId: body.companyId,
        date: normalizedDate,
        type: body.type,
        description: body.description ?? null,
      },
    })

    return Response.json({ ok: true, data: override }, { status: 201 })
  })
}

