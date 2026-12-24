import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import {
  canViewSalaryForCompany,
  requirePlacementScope,
} from '@/lib/institute/placement-service'
import { computePlacementStats } from '@/lib/institute/placement-statistics'
import { getInternalFollowUpReminders } from '@/lib/institute/placement-followups'

// GET /api/placements/dashboard - scoped placement statistics and internal reminders
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')?.trim() ?? ''
    if (companyId && scopeIds !== null && !scopeIds.includes(companyId)) {
      throw new ApiError(403, 'Forbidden: company out of scope')
    }

    const now = new Date()
    const referralWhere: Prisma.PlacementReferralWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(companyId ? { companyId } : {}),
    }

    const [referrals, hiringCompanies, recruiters, externalCandidates] = await Promise.all([
      db.placementReferral.findMany({
        where: referralWhere,
        select: {
          id: true,
          companyId: true,
          status: true,
          role: true,
          companyName: true,
          actualJoiningDate: true,
          confirmedBy: true,
          nextFollowUpAt: true,
          offers: {
            orderBy: { createdAt: 'desc' },
            select: { status: true, annualCtcInr: true, createdAt: true },
          },
          student: { select: { id: true, code: true, name: true } },
          externalCandidate: { select: { id: true, code: true, name: true } },
          hiringCompany: { select: { id: true, name: true } },
        },
      }),
      db.hiringCompany.count({
        where: {
          ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
          ...(companyId ? { companyId } : {}),
          archivedAt: null,
        },
      }),
      db.recruiter.count({
        where: {
          ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
          ...(companyId ? { companyId } : {}),
          archivedAt: null,
        },
      }),
      db.externalCandidate.count({
        where: {
          ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
          ...(companyId ? { companyId } : {}),
          archivedAt: null,
        },
      }),
    ])

    const statRows = referrals.map((referral) => {
      const acceptedOffer = referral.offers.find((offer) => offer.status === 'OFFER_ACCEPTED')
      const displayOffer = acceptedOffer ?? referral.offers[0] ?? null
      const canViewSalary = canViewSalaryForCompany(auth, scopeIds, referral.companyId)
      return {
        status: referral.status,
        annualCtcInr: canViewSalary ? (displayOffer?.annualCtcInr ?? null) : null,
        actualJoiningDate: referral.actualJoiningDate,
        confirmedBy: referral.confirmedBy,
      }
    })
    const stats = computePlacementStats(statRows, now)

    const statusCounts: Record<string, number> = {}
    for (const referral of referrals) {
      statusCounts[referral.status] = (statusCounts[referral.status] ?? 0) + 1
    }

    const reminders = getInternalFollowUpReminders(
      referrals.map((row) => ({ referralId: row.id, nextFollowUpAt: row.nextFollowUpAt })),
      now,
      1
    )
    const referralById = new Map(referrals.map((row) => [row.id, row]))
    const dueReminders = reminders.map((reminder) => {
      const referral = referralById.get(reminder.referralId)
      return {
        referralId: reminder.referralId,
        dueAt: reminder.dueAt,
        status: reminder.status,
        role: referral?.role ?? null,
        companyName: referral?.hiringCompany?.name ?? referral?.companyName ?? null,
        candidateName:
          referral?.student?.name ?? referral?.externalCandidate?.name ?? null,
        referralStatus: referral?.status ?? null,
      }
    })

    return Response.json({
      ok: true,
      data: {
        stats,
        counts: {
          totalReferrals: referrals.length,
          hiringCompanies,
          recruiters,
          externalCandidates,
        },
        statusCounts,
        dueReminders,
      },
    })
  })
}
