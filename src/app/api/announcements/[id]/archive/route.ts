import { requireAuth, handle } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { archiveAnnouncement } from '@/lib/announcements'

// POST /api/announcements/[id]/archive - archive an announcement without deleting (SUPER_ADMIN only)
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await params

    const archived = await archiveAnnouncement(auth, id)

    return Response.json({ ok: true, data: archived })
  })
}
