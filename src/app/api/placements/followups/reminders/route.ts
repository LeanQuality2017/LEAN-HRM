import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { requirePlacementScope, notifyPlacementStaff } from '@/lib/institute/placement-service'
import { getInternalFollowUpReminders } from '@/lib/institute/placement-followups'

const DAY_MS = 24 * 60 * 60 * 1000
const ACTIVE_STATUSES = [
  'REFERRED',
  'SHORTLISTED',
  'INTERVIEWING',
  'SELECTED',
  'OFFER_RECEIVED',
  'OFFER_ACCEPTED',
  'OFFER_DECLINED',
]

// POST /api/placements/followups/reminders - dispatch internal due/overdue reminders
export async function POST() {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const now = new Date()

    const where: Prisma.PlacementReferralWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      status: { in: ACTIVE_STATUSES },
      followUps: { some: { completedAt: null, remindedAt: null, dueAt: { lte: new Date(now.getTime() + DAY_MS) } } },
    }
    const referrals = await db.placementReferral.findMany({
      where,
      select: {
        id: true,
        companyId: true,
        role: true,
        companyName: true,
        nextFollowUpAt: true,
      },
      take: 500,
    })

    const reminders = getInternalFollowUpReminders(
      referrals.map((row) => ({ referralId: row.id, nextFollowUpAt: row.nextFollowUpAt })),
      now,
      1
    )
    if (reminders.length === 0) {
      return Response.json({ ok: true, data: { reminders: 0, notifications: 0 } })
    }

    const byId = new Map(referrals.map((row) => [row.id, row]))
    const byCompany = new Map<string, typeof reminders>()
    for (const reminder of reminders) {
      const referral = byId.get(reminder.referralId)
      if (!referral) continue
      const list = byCompany.get(referral.companyId) ?? []
      list.push(reminder)
      byCompany.set(referral.companyId, list)
    }

    let notifications = 0
    let sent = 0
    await db.$transaction(async (tx) => {
      for (const [companyId, companyReminders] of byCompany) {
        const claimed = await tx.placementFollowUp.updateManyAndReturn({
          where: {
            companyId,
            referralId: { in: companyReminders.map(item => item.referralId) },
            referral: { status: { in: ACTIVE_STATUSES } },
            completedAt: null,
            remindedAt: null,
            dueAt: { lte: new Date(now.getTime() + DAY_MS) },
          },
          data: { remindedAt: now },
          select: { referralId: true },
        })
        const ids = new Set(claimed.map(row => row.referralId))
        const pending = companyReminders.filter(item => ids.has(item.referralId))
        if (!pending.length) continue
        sent += pending.length
        const summary = pending
          .slice(0, 5)
          .map((reminder) => {
            const referral = byId.get(reminder.referralId)
            return referral ? `${referral.role} at ${referral.companyName}` : ''
          })
          .filter(Boolean)
          .join('; ')
        const extra =
          pending.length > 5 ? ` (+${pending.length - 5} more)` : ''
        notifications += await notifyPlacementStaff(tx, companyId, {
          title: `Placement follow-ups due (${pending.length})`,
          message: summary + extra,
          link: '/institute/placements?tab=followups',
        })
      }
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_REMINDERS_DISPATCH, 'PlacementFollowUp', null, {
        reminders: sent,
        notifications,
        overdue: reminders.filter((reminder) => reminder.status === 'OVERDUE').length,
        dueSoon: reminders.filter((reminder) => reminder.status === 'DUE_SOON').length,
      })
    })

    return Response.json({
      ok: true,
      data: { reminders: sent, notifications },
    })
  })
}
