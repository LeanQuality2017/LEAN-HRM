import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { validateBody, announcementUpdateSchema } from '@/lib/validation'

// PATCH /api/announcements/[id] - edit an active announcement (SUPER_ADMIN only)
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await params
    const body = validateBody(announcementUpdateSchema, await req.json())

    const existing = await db.announcement.findUnique({ where: { id } })
    if (!existing) {
      throw new ApiError(404, 'Announcement not found')
    }
    if (existing.archivedAt) {
      throw new ApiError(400, 'Archived announcements cannot be edited')
    }

    const nextCompanyId = body.companyId || null
    if (nextCompanyId) {
      const company = await db.company.findUnique({
        where: { id: nextCompanyId },
        select: { id: true },
      })
      if (!company) {
        throw new ApiError(404, 'Company not found')
      }
    }

    const updated = await db.$transaction(async (tx) => {
      const record = await tx.announcement.update({
        where: { id },
        data: {
          title: body.title,
          content: body.content,
          companyId: nextCompanyId,
        },
        include: {
          company: { select: { name: true, code: true } },
          createdBy: { select: { name: true } },
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.ANNOUNCEMENT_UPDATE, 'Announcement', id, {
        previousTitle: existing.title,
        newTitle: record.title,
        previousCompanyId: existing.companyId,
        newCompanyId: record.companyId,
      })

      return record
    })

    return Response.json({ ok: true, data: updated })
  })
}
