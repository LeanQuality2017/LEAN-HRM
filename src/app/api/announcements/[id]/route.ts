import { requireAuth, handle } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import {
  announcementUpdateSchema,
  updateAnnouncement,
} from '@/lib/announcements'

// PATCH /api/announcements/[id] - edit an active announcement (SUPER_ADMIN only)
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await params
    const body = validateBody(announcementUpdateSchema, await req.json())

    const updated = await updateAnnouncement(auth, id, body)

    return Response.json({ ok: true, data: updated })
  })
}
