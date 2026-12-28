import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import {
  canViewSalaryForCompany,
  requirePlacementScope,
} from '@/lib/institute/placement-service'
import { div, serializeMoney, toDecimal, ZERO } from '@/lib/shared/money'
import { getFollowUpStatus } from '@/lib/institute/placement-followups'

const DAY_MS = 24 * 60 * 60 * 1000
const ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  'REFERRED',
  'SHORTLISTED',
  'INTERVIEWING',
  'SELECTED',
  'OFFER_RECEIVED',
  'OFFER_ACCEPTED',
  'OFFER_DECLINED',
])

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
    const dueCutoff = new Date(now.getTime() + DAY_MS)
    const referralWhere: Prisma.PlacementReferralWhereInput = {
      ...(scopeIds === null ? {} : { companyId: { in: scopeIds } }),
      ...(companyId ? { companyId } : {}),
    }

    const [
      statusGroups,
      confirmedJoined,
      ctcCandidates,
      dueReferrals,
      hiringCompanies,
      recruiters,
      externalCandidates,
    ] = await Promise.all([
      db.placementReferral.groupBy({
        by: ['status'],
        where: referralWhere,
        _count: { _all: true },
      }),
      db.placementReferral.count({
        where: {
          ...referralWhere,
          status: 'JOINED',
          actualJoiningDate: { lte: now },
          confirmedBy: { not: null },
        },
      }),
      db.placementReferral.findMany({
        where: {
          ...referralWhere,
          status: { not: 'WITHDRAWN' },
          offers: { some: { annualCtcInr: { not: null } } },
        },
        select: {
          companyId: true,
          offers: {
            orderBy: { createdAt: 'desc' },
            select: { status: true, annualCtcInr: true },
          },
        },
      }),
      db.placementReferral.findMany({
        where: {
          ...referralWhere,
          nextFollowUpAt: { lte: dueCutoff },
        },
        orderBy: [{ nextFollowUpAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          role: true,
          companyName: true,
          status: true,
          nextFollowUpAt: true,
          student: { select: { name: true } },
          externalCandidate: { select: { name: true } },
          hiringCompany: { select: { name: true } },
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

    const statusCounts: Record<string, number> = {}
    let totalReferrals = 0
    let activeReferrals = 0
    let withdrawn = 0
    let rejected = 0

    for (const g of statusGroups) {
      const count = g._count._all
      statusCounts[g.status] = count
      totalReferrals += count
      if (ACTIVE_STATUSES.has(g.status)) activeReferrals += count
      if (g.status === 'WITHDRAWN') withdrawn += count
      if (g.status === 'REJECTED') rejected += count
    }

    let ctcTotal = ZERO
    let ctcCount = 0
    for (const row of ctcCandidates) {
      if (!canViewSalaryForCompany(auth, scopeIds, row.companyId)) continue
      const acceptedOffer = row.offers.find((offer) => offer.status === 'OFFER_ACCEPTED')
      const displayOffer = acceptedOffer ?? row.offers[0] ?? null
      if (displayOffer?.annualCtcInr !== null && displayOffer?.annualCtcInr !== undefined) {
        const amount = toDecimal(displayOffer.annualCtcInr)
        if (amount.isFinite() && amount.greaterThanOrEqualTo(0)) {
          ctcTotal = ctcTotal.add(amount)
          ctcCount += 1
        }
      }
    }

    const stats = {
      totalReferrals,
      confirmedJoined,
      activeReferrals,
      withdrawn,
      rejected,
      averageAnnualCtcInr:
        ctcCount > 0 ? serializeMoney(div(ctcTotal, new Prisma.Decimal(ctcCount))) : null,
      placementRatePercent:
        totalReferrals > 0 ? Math.round((confirmedJoined / totalReferrals) * 10000) / 100 : null,
    }

    const dueReminders = dueReferrals
      .filter((row) => row.nextFollowUpAt !== null)
      .map((row) => {
        const status = getFollowUpStatus(row.nextFollowUpAt, now, 1)
        return {
          referralId: row.id,
          dueAt: row.nextFollowUpAt!,
          status: status === 'OVERDUE' ? ('OVERDUE' as const) : ('DUE_SOON' as const),
          role: row.role ?? null,
          companyName: row.hiringCompany?.name ?? row.companyName ?? null,
          candidateName: row.student?.name ?? row.externalCandidate?.name ?? null,
          referralStatus: row.status ?? null,
        }
      })

    return Response.json({
      ok: true,
      data: {
        stats,
        counts: {
          totalReferrals,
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
