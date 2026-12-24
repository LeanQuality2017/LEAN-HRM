import { Prisma } from '@prisma/client'
import { serializeMoney } from '@/lib/shared/money'
import { getFollowUpStatus } from './placement-followups'
import { serializeMoneyOrNull } from './placement-service'

export const PLACEMENT_REFERRAL_INCLUDE = {
  student: {
    select: {
      id: true,
      code: true,
      name: true,
      qualification: true,
      status: true,
      trainingCompletedAt: true,
      earlyInterviewApproved: true,
    },
  },
  externalCandidate: {
    select: {
      id: true,
      code: true,
      name: true,
      email: true,
      phone: true,
      resumeDocumentId: true,
      status: true,
    },
  },
  hiringCompany: {
    select: { id: true, name: true, website: true, location: true },
  },
  recruiter: {
    select: { id: true, name: true, email: true, phone: true },
  },
  referredBy: { select: { id: true, name: true } },
  earlyInterviewApprovedBy: { select: { id: true, name: true } },
  interviews: { orderBy: { roundNumber: 'asc' } },
  offers: { orderBy: { createdAt: 'desc' } },
  followUps: { orderBy: { dueAt: 'asc' } },
} satisfies Prisma.PlacementReferralInclude

export type PlacementReferralWithRelations = Prisma.PlacementReferralGetPayload<{
  include: typeof PLACEMENT_REFERRAL_INCLUDE
}>

export type PlacementOfferRecord = Prisma.PlacementOfferGetPayload<object>

export function serializePlacementOfferForActor(
  offer: PlacementOfferRecord,
  canViewSalary: boolean
) {
  return {
    ...offer,
    annualCtcInr: canViewSalary ? serializeMoneyOrNull(offer.annualCtcInr) : null,
    salaryVisible: canViewSalary,
  }
}

export function serializePlacementReferralForActor(
  referral: PlacementReferralWithRelations,
  canViewSalary: boolean,
  now = new Date()
) {
  const latestOffer = referral.offers[0] ?? null
  const acceptedOffer = referral.offers.find((offer) => offer.status === 'OFFER_ACCEPTED') ?? null
  const displayOffer = acceptedOffer ?? latestOffer
  const annualCtcInr = canViewSalary
    ? serializeMoneyOrNull(displayOffer?.annualCtcInr ?? null)
    : null
  const latestInterview = referral.interviews[referral.interviews.length - 1] ?? null
  return {
    ...referral,
    companyName: referral.hiringCompany?.name ?? referral.companyName,
    offers: referral.offers.map((offer) => serializePlacementOfferForActor(offer, canViewSalary)),
    annualCtcInr,
    salaryVisible: canViewSalary,
    offerStatus: displayOffer?.status ?? null,
    latestInterviewResult: latestInterview?.result ?? null,
    latestInterviewStatus: latestInterview?.status ?? null,
    interviewCount: referral.interviews.length,
    followUpStatus: getFollowUpStatus(referral.nextFollowUpAt, now, 1),
  }
}

export function buildPlacementReferralSearchWhere(q: string): Prisma.PlacementReferralWhereInput {
  return {
    OR: [
      { companyName: { contains: q, mode: 'insensitive' } },
      { role: { contains: q, mode: 'insensitive' } },
      { jobLocation: { contains: q, mode: 'insensitive' } },
      { student: { is: { name: { contains: q, mode: 'insensitive' } } } },
      { student: { is: { code: { contains: q, mode: 'insensitive' } } } },
      { externalCandidate: { is: { name: { contains: q, mode: 'insensitive' } } } },
      { externalCandidate: { is: { code: { contains: q, mode: 'insensitive' } } } },
      { hiringCompany: { is: { name: { contains: q, mode: 'insensitive' } } } },
    ],
  }
}

export function serializePlacementStatsMoney(value: Prisma.Decimal | string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null
  return serializeMoney(value)
}
