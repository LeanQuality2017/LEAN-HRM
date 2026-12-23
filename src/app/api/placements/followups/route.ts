import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { parsePaginationParams } from '@/lib/pagination'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { followUpCreateSchema } from '@/lib/institute/placement-validation'
import {
  assertPlacementManageAccess,
  notifyPlacementStaff,
  parseRequiredDate,
  requirePlacementScope,
  syncReferralFollowUpDate,
} from '@/lib/institute/placement-service'

const TERMINAL_REFERRAL_STATUSES = ['JOINED', 'REJECTED', 'WITHDRAWN']

// GET /api/placements/followups - internal staff follow-up list
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const url = new URL(req.url)
    const { page, pageSize, skip } = parsePaginationParams(url)
    const referralId = url.searchParams.get('referralId')?.trim() ?? ''
    const status = url.searchParams.get('status')?.trim() ?? ''

    if (status && status !== 'open' && status !== 'completed' && status !== 'all') {
      throw new ApiError(400, 'Invalid follow-up status filter')
    }

    const where: Prisma.PlacementFollowUpWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(referralId ? { referralId } : {}),
      ...(status === 'open'
        ? { completedAt: null }
        : status === 'completed'
          ? { completedAt: { not: null } }
          : {}),
    }

    const [total, rows] = await Promise.all([
      db.placementFollowUp.count({ where }),
      db.placementFollowUp.findMany({
        where,
        orderBy: [{ completedAt: 'asc' }, { dueAt: 'asc' }],
        skip,
        take: pageSize,
        include: {
          referral: {
            select: {
              id: true,
              role: true,
              companyName: true,
              status: true,
              student: { select: { id: true, code: true, name: true } },
              externalCandidate: { select: { id: true, code: true, name: true } },
              hiringCompany: { select: { id: true, name: true } },
            },
          },
        },
      }),
    ])

    return Response.json({ ok: true, data: rows, page, pageSize, total })
  })
}

// POST /api/placements/followups - schedule an internal follow-up reminder
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const body = validateBody(followUpCreateSchema, await req.json())
    const dueAt = parseRequiredDate(body.dueAt, 'Follow-up date')

    const referral = await db.placementReferral.findUnique({
      where: { id: body.referralId },
      select: {
        id: true,
        companyId: true,
        role: true,
        companyName: true,
        status: true,
      },
    })
    assertRecordInInstituteScope(referral, scopeIds, 'Placement referral')
    assertPlacementManageAccess(auth, scopeIds, referral.companyId)
    if (TERMINAL_REFERRAL_STATUSES.includes(referral.status)) {
      throw new ApiError(409, `Follow-ups cannot be scheduled for ${referral.status} referrals`)
    }

    const result = await db.$transaction(async (tx) => {
      const followUp = await tx.placementFollowUp.create({
        data: {
          companyId: referral.companyId,
          referralId: referral.id,
          dueAt,
          note: body.note?.trim() || null,
          createdById: auth.userId,
        },
      })
      await syncReferralFollowUpDate(tx, referral.id)
      const notifications = await notifyPlacementStaff(tx, referral.companyId, {
        title: 'Placement follow-up scheduled',
        message: `${referral.role} at ${referral.companyName} — follow up by ${dueAt.toISOString().slice(0, 10)}`,
        link: `/institute/placements?referral=${referral.id}`,
      })
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_FOLLOWUP_CREATE, 'PlacementFollowUp', followUp.id, {
        companyId: referral.companyId,
        referralId: referral.id,
        dueAt: dueAt.toISOString(),
        notifications,
      })
      return { followUp, notifications }
    })

    return Response.json({
      ok: true,
      data: result.followUp,
      notifications: result.notifications,
    })
  })
}
