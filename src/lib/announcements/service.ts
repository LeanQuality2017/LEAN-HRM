import type { Announcement } from '@prisma/client'
import { db } from '@/lib/db'
import {
  ApiError,
  assertCompanyInScope,
  type AuthContext,
} from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { AUDIT_ACTIONS, ROLES, STAFF_ROLES } from '@/lib/constants'
import {
  ANNOUNCEMENT_LIST_INCLUDE,
  type AnnouncementListItemDTO,
} from '@/lib/announcements/queries'
import type {
  AnnouncementCreateInput,
  AnnouncementUpdateInput,
} from '@/lib/announcements/validation'

/**
 * Creates a company-scoped or group-wide announcement and dispatches
 * in-app notifications to matching active users.
 */
export async function createAnnouncement(
  auth: AuthContext,
  scopedIds: string[] | null,
  body: AnnouncementCreateInput
): Promise<Announcement> {
  if (body.companyId) {
    assertCompanyInScope(body.companyId, scopedIds)
  } else if (auth.role !== 'SUPER_ADMIN') {
    throw new ApiError(403, 'Forbidden: companyId required for company administrators')
  }

  const ann = await db.announcement.create({
    data: {
      title: body.title,
      content: body.content,
      companyId: body.companyId || null,
      createdById: auth.userId,
    },
  })

  // notify relevant active staff users + global SUPER_ADMIN owners (exclude exited assignments and STUDENT accounts)
  const users = body.companyId
    ? await db.user.findMany({
        where: {
          isActive: true,
          role: { in: [...STAFF_ROLES] },
          OR: [
            { role: ROLES.SUPER_ADMIN },
            { employee: { assignments: { some: { companyId: body.companyId, isActive: true } } } },
          ],
        },
        select: { id: true },
      })
    : await db.user.findMany({
        where: { isActive: true, role: { in: [...STAFF_ROLES] } },
        select: { id: true },
      })
  if (users.length) {
    await db.notification.createMany({
      data: users.map((u) => ({
        userId: u.id,
        title: `📢 ${body.title}`,
        message: body.content.slice(0, 120),
        link: '/announcements',
      })),
    })
  }

  return ann
}

/**
 * Updates an active announcement and records ANNOUNCEMENT_UPDATE in a transaction.
 */
export async function updateAnnouncement(
  auth: AuthContext,
  id: string,
  body: AnnouncementUpdateInput
): Promise<AnnouncementListItemDTO> {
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

  return db.$transaction(async (tx) => {
    const record = await tx.announcement.update({
      where: { id },
      data: {
        title: body.title,
        content: body.content,
        companyId: nextCompanyId,
      },
      include: ANNOUNCEMENT_LIST_INCLUDE,
    })

    await logAudit(tx, auth.userId, AUDIT_ACTIONS.ANNOUNCEMENT_UPDATE, 'Announcement', id, {
      previousTitle: existing.title,
      newTitle: record.title,
      previousCompanyId: existing.companyId,
      newCompanyId: record.companyId,
    })

    return record
  })
}

/**
 * Soft-archives an active announcement and records ANNOUNCEMENT_ARCHIVE in a transaction.
 */
export async function archiveAnnouncement(
  auth: AuthContext,
  id: string
): Promise<Announcement> {
  const existing = await db.announcement.findUnique({ where: { id } })
  if (!existing) {
    throw new ApiError(404, 'Announcement not found')
  }
  if (existing.archivedAt) {
    throw new ApiError(400, 'Announcement is already archived')
  }

  return db.$transaction(async (tx) => {
    const claimed = await tx.announcement.updateMany({
      where: { id, archivedAt: null },
      data: {
        archivedAt: new Date(),
        archivedById: auth.userId,
      },
    })
    if (claimed.count === 0) {
      throw new ApiError(400, 'Announcement is already archived')
    }
    const record = await tx.announcement.findUniqueOrThrow({ where: { id } })

    await logAudit(tx, auth.userId, AUDIT_ACTIONS.ANNOUNCEMENT_ARCHIVE, 'Announcement', id, {
      title: existing.title,
      companyId: existing.companyId,
    })

    return record
  })
}
