import { parseNonNegativeMoney } from './money'

export const PLACEMENT_OFFER_STATUSES = ['OFFER_RECEIVED', 'OFFER_ACCEPTED', 'OFFER_DECLINED', 'WITHDRAWN'] as const
export type PlacementOfferStatus = (typeof PLACEMENT_OFFER_STATUSES)[number]

export type PlacementOfferSummary = {
    referralId: string
    status: string
}

export type PlacementOfferCandidate = {
    referralId: string
    status: string
}

export function isPlacementOfferStatus(status: unknown): status is PlacementOfferStatus {
    return typeof status === 'string' && (PLACEMENT_OFFER_STATUSES as readonly string[]).includes(status)
}

// Accept text at the boundary to avoid binary floating-point rounding before validation.
export function parseAnnualCtcInr(input: unknown) {
    if (typeof input !== 'string') throw new Error('Annual CTC must be a decimal string')
    return parseNonNegativeMoney(input, 'Annual CTC (INR)')
}

// The caller must verify any attachment reference belongs to this offer and tenant.
export function normalizeOfferLetterReference(input: unknown): string | null {
    if (input == null) return null
    if (typeof input !== 'string' || !input.trim()) throw new Error('Invalid offer letter reference')
    return input.trim()
}

// Multiple offers are allowed for a student across referrals and companies.
// A further offer is blocked only while the same referral already has an active offer.
export function canRecordOffer(
    existingOffers: ReadonlyArray<PlacementOfferSummary>,
    candidate: PlacementOfferCandidate
): boolean {
    const referralId = candidate.referralId.trim()
    if (!referralId || !isPlacementOfferStatus(candidate.status)) return false
    return !existingOffers.some((offer) =>
        offer.referralId.trim() === referralId &&
        (offer.status === 'OFFER_RECEIVED' || offer.status === 'OFFER_ACCEPTED')
    )
}

// Accepting or declining one offer must not close other offers or referrals.
export function hasAcceptedOffer(offers: ReadonlyArray<PlacementOfferSummary>): boolean {
    return offers.some((offer) => offer.status === 'OFFER_ACCEPTED')
}

export function summarizeOffers(offers: ReadonlyArray<PlacementOfferSummary>): Record<PlacementOfferStatus, number> {
    const counts: Record<PlacementOfferStatus, number> = {
        OFFER_RECEIVED: 0,
        OFFER_ACCEPTED: 0,
        OFFER_DECLINED: 0,
        WITHDRAWN: 0,
    }
    for (const offer of offers) {
        if (isPlacementOfferStatus(offer.status)) counts[offer.status] += 1
    }
    return counts
}
