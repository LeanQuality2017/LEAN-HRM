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

  return db.$transaction(async (tx) => {
    const ann = await tx.announcement.create({
      data: {
        title: body.title,
        content: body.content,
        companyId: body.companyId || null,
        createdById: auth.userId,
      },
    })

    const timeoutRows = await tx.$queryRaw<Array<{ lockTimeout: string }>>`
      SELECT current_setting('lock_timeout') AS "lockTimeout"
    `
    if (timeoutRows[0]?.lockTimeout === '0') {
      await tx.$executeRaw`SELECT set_config('lock_timeout', '5000ms', true)`
    }

    // Lock eligible active recipients FOR KEY SHARE in deterministic id order:
    // waits for concurrent DELETEs (excluding committed deletions, preserving rolled-back ones)
    // without blocking ordinary non-key updates.
    const staffRoles = [...STAFF_ROLES]
    const users = body.companyId
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT u."id"
          FROM "User" u
          WHERE u."isActive" = true
            AND u."role" = ANY(${staffRoles}::text[])
            AND (
              u."role" = ${ROLES.SUPER_ADMIN}
              OR EXISTS (
                SELECT 1
                FROM "Employee" e
                INNER JOIN "EmployeeCompanyAssignment" a ON a."employeeId" = e."id"
                WHERE e."userId" = u."id"
                  AND a."companyId" = ${body.companyId}
                  AND a."isActive" = true
              )
            )
          ORDER BY u."id" ASC
          FOR KEY SHARE OF u
        `
      : await tx.$queryRaw<Array<{ id: string }>>`
          SELECT u."id"
          FROM "User" u
          WHERE u."isActive" = true
            AND u."role" = ANY(${staffRoles}::text[])
          ORDER BY u."id" ASC
          FOR KEY SHARE OF u
        `

    const recipientIds = Array.from(new Set(users.map((u) => u.id)))
    if (recipientIds.length > 0) {
      await tx.notification.createMany({
        data: recipientIds.map((userId) => ({
          userId,
          title: `📢 ${body.title}`,
          message: body.content.slice(0, 120),
          link: '/announcements',
        })),
      })
    }

    return ann
  })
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
