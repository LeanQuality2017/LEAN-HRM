import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ASSET_STATUS, AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { assetUpdateSchema } from '@/lib/assets/validation'

// GET /api/assets/[id] - asset detail + full assignment history (HR_ROLES only)
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params

    const asset = await db.asset.findUnique({
      where: { id },
      include: {
        company: { select: { id: true, code: true, name: true } },
        assignments: {
          orderBy: { issuedAt: 'desc' },
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                status: true,
                user: { select: { name: true } },
              },
            },
            issuedBy: { select: { id: true, name: true } },
            closedBy: { select: { id: true, name: true } },
          },
        },
      },
    })

    if (!asset) {
      throw new ApiError(404, 'Asset not found')
    }
    assertCompanyInScope(asset.companyId, administeredIds)

    return Response.json({ ok: true, data: asset })
  })
}

// PATCH /api/assets/[id] - update asset metadata, condition, or non-custody status (HR_ROLES only)
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(assetUpdateSchema, raw)

    const existing = await db.asset.findUnique({
      where: { id },
      select: { id: true, companyId: true, status: true, assetTag: true },
    })
    if (!existing) {
      throw new ApiError(404, 'Asset not found')
    }
    assertCompanyInScope(existing.companyId, administeredIds)

    if (body.status !== undefined && existing.status === ASSET_STATUS.ISSUED) {
      throw new ApiError(409, 'Cannot change status of an issued asset directly; return or mark lost first')
    }
    if (body.status !== undefined && existing.status === ASSET_STATUS.LOST) {
      throw new ApiError(409, 'Lost asset status cannot be changed via metadata update')
    }

    const updated = await db.$transaction(async (tx) => {
      const row = await tx.asset.update({
        where: { id: existing.id },
        data: {
          ...(body.assetTag !== undefined ? { assetTag: body.assetTag } : {}),
          ...(body.category !== undefined ? { category: body.category } : {}),
          ...(body.make !== undefined ? { make: body.make } : {}),
          ...(body.model !== undefined ? { model: body.model } : {}),
          ...(body.serialNumber !== undefined ? { serialNumber: body.serialNumber } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.condition !== undefined ? { condition: body.condition } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
        },
        include: {
          company: { select: { id: true, code: true, name: true } },
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.ASSET_UPDATED, 'Asset', row.id, {
        companyId: row.companyId,
        assetTag: row.assetTag,
        changes: Object.keys(body),
      })

      return row
    })

    return Response.json({ ok: true, data: updated })
  })
}
