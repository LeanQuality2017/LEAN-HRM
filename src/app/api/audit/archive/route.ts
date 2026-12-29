import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { parseAuditDateBoundary } from '@/lib/shared/audit-outcome'
import { DEFAULT_TIMEZONE } from '@/lib/shared/timezone'

const archiveAuditSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(200).optional(),
    beforeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD').optional(),
    companyId: z.string().min(1).optional().nullable(),
    reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(300),
  })
  .refine((v) => (v.ids && v.ids.length > 0) || Boolean(v.beforeDate), {
    message: 'Provide either ids or beforeDate to archive audit logs',
  })

// POST /api/audit/archive - non-destructive archival of audit logs (SUPER_ADMIN only)
// Never permanently deletes records or modifies immutable event fields.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const rawBody = await req.json().catch(() => null)
    if (!rawBody || typeof rawBody !== 'object') {
      throw new ApiError(400, 'Invalid JSON body')
    }
    const body = validateBody(archiveAuditSchema, rawBody)

    const where: Prisma.AuditLogWhereInput = { archivedAt: null }
    let resolvedCompanyId: string | null = null
    let archiveTimeZone = 'UTC'

    if (body.companyId && body.companyId !== 'all') {
      if (body.companyId === 'legacy') {
        where.companyId = null
      } else {
        const company = await db.company.findUnique({
          where: { id: body.companyId },
          select: { id: true, timezone: true },
        })
        if (!company) throw new ApiError(404, 'Company not found')
        where.companyId = company.id
        resolvedCompanyId = company.id
        archiveTimeZone = company.timezone?.trim() || DEFAULT_TIMEZONE
      }
    }

    if (body.ids && body.ids.length > 0) {
      where.id = { in: body.ids }
    } else if (body.beforeDate) {
      const cutoff = parseAuditDateBoundary(body.beforeDate, 'end', archiveTimeZone)
      if (!cutoff) throw new ApiError(400, 'Invalid beforeDate')
      if (cutoff.getTime() > Date.now()) {
        throw new ApiError(400, 'beforeDate cannot be in the future')
      }
      where.createdAt = { lte: cutoff }
    }

    const now = new Date()

    const archivedCount = await db.$transaction(async (tx) => {
      const result = await tx.auditLog.updateMany({
        where,
        data: {
          archivedAt: now,
          archivedById: auth.userId,
          archiveReason: body.reason,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.AUDIT_LOG_ARCHIVE,
        'AuditLog',
        resolvedCompanyId,
        {
          archivedCount: result.count,
          reason: body.reason,
          beforeDate: body.beforeDate ?? null,
          idCount: body.ids?.length ?? 0,
        },
        {
          companyId: resolvedCompanyId,
          outcome: 'SUCCESS',
        }
      )

      return result.count
    })

    return Response.json(
      { ok: true, data: { archivedCount, archivedAt: now.toISOString() } },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  })
}
