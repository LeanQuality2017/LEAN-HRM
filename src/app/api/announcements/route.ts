import { requireAuth, handle, getScopedCompanyIds, parseJsonBody } from '@/lib/api-auth'
import { MANAGEMENT_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  announcementCreateSchema,
  createAnnouncement,
  listAnnouncements,
} from '@/lib/announcements'

// GET /api/announcements - list announcements visible to caller
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')

    const scopedIds = await getScopedCompanyIds(auth)
    const data = await listAnnouncements({ scopedIds, companyId })

    return Response.json({ ok: true, data })
  })
}

// POST /api/announcements - post announcement (optionally company-scoped)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(MANAGEMENT_ROLES)
    const body = validateBody(announcementCreateSchema, await parseJsonBody(req))

    const scopedIds = await getScopedCompanyIds(auth)
    const ann = await createAnnouncement(auth, scopedIds, body)

    return Response.json({ ok: true, data: ann })
  })
}
