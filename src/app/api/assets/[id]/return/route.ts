import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ASSET_ASSIGNMENT_OUTCOME, ASSET_STATUS, AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { assetReturnSchema } from '@/lib/assets/validation'

// POST /api/assets/[id]/return - atomically close an ACTIVE assignment as RETURNED or LOST
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    const { id } = await context.params
    const raw = await req.json().catch(() => {
      throw new ApiError(400, 'Invalid JSON body')
    })
    const body = validateBody(assetReturnSchema, raw)

    const asset = await db.asset.findUnique({
      where: { id },
      select: { id: true, companyId: true, assetTag: true, status: true },
    })
    if (!asset) {
      throw new ApiError(404, 'Asset not found')
    }
    assertCompanyInScope(asset.companyId, administeredIds)

    if (asset.status !== ASSET_STATUS.ISSUED) {
      throw new ApiError(409, 'Asset is not currently issued')
    }

    const now = new Date()
    const isLost = body.outcome === ASSET_ASSIGNMENT_OUTCOME.LOST
    const nextStatus = isLost
      ? ASSET_STATUS.LOST
      : (body.nextAssetStatus ?? ASSET_STATUS.AVAILABLE)

    const updatedAssignment = await db.$transaction(async (tx) => {
      const active = await tx.assetAssignment.findFirst({
        where: { assetId: asset.id, outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
        select: { id: true, employeeId: true },
      })
      if (!active) {
        throw new ApiError(409, 'No active assignment found for this asset')
      }

      const closed = await tx.assetAssignment.updateMany({
        where: { id: active.id, outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE },
        data: isLost
          ? {
              outcome: ASSET_ASSIGNMENT_OUTCOME.LOST,
              returnedAt: null,
              lostAt: now,
              closedById: auth.userId,
              returnCondition: null,
              closeNotes: body.closeNotes ?? null,
            }
          : {
              outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
              returnedAt: now,
              lostAt: null,
              closedById: auth.userId,
              returnCondition: body.returnCondition ?? null,
              closeNotes: body.closeNotes ?? null,
            },
      })
      if (closed.count === 0) {
        throw new ApiError(409, 'Asset assignment was already closed concurrently')
      }

      await tx.asset.update({
        where: { id: asset.id },
        data: isLost
          ? { status: ASSET_STATUS.LOST }
          : {
              status: nextStatus,
              ...(body.returnCondition ? { condition: body.returnCondition } : {}),
            },
      })

      const assignmentRow = await tx.assetAssignment.findUnique({
        where: { id: active.id },
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true } },
            },
          },
        },
      })

      await logAudit(
        tx,
        auth.userId,
        isLost ? AUDIT_ACTIONS.ASSET_MARKED_LOST : AUDIT_ACTIONS.ASSET_RETURNED,
        'Asset',
        asset.id,
        {
          companyId: asset.companyId,
          assetTag: asset.assetTag,
          assignmentId: active.id,
          employeeId: active.employeeId,
          outcome: body.outcome,
          nextAssetStatus: nextStatus,
          ...(isLost ? {} : { returnCondition: body.returnCondition }),
          closeNotes: body.closeNotes ?? null,
        }
      )

      return assignmentRow
    })

    return Response.json({ ok: true, data: updatedAssignment })
  })
}
