import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'

// POST /api/announcements/[id]/archive - archive an announcement without deleting (SUPER_ADMIN only)
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await params

    const existing = await db.announcement.findUnique({ where: { id } })
    if (!existing) {
      throw new ApiError(404, 'Announcement not found')
    }
    if (existing.archivedAt) {
      throw new ApiError(400, 'Announcement is already archived')
    }

    const archived = await db.$transaction(async (tx) => {
      const record = await tx.announcement.update({
        where: { id },
        data: {
          archivedAt: new Date(),
          archivedById: auth.userId,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.ANNOUNCEMENT_ARCHIVE, 'Announcement', id, {
        title: existing.title,
        companyId: existing.companyId,
      })

      return record
    })

    return Response.json({ ok: true, data: archived })
  })
}
