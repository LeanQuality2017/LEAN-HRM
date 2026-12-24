import { describe, expect, it } from 'vitest'
import {
    canRecordOffer,
    hasAcceptedOffer,
    isPlacementOfferStatus,
    normalizeOfferLetterReference,
    parseAnnualCtcInr,
    summarizeOffers,
} from '@/lib/institute/placement-offer'

describe('placement offer terms', () => {
    it('parses annual CTC text as a fixed-2 Decimal', () => {
        expect(parseAnnualCtcInr('350000.5').toFixed(2)).toBe('350000.50')
        expect(parseAnnualCtcInr('0').toFixed(2)).toBe('0.00')
    })
    it('rejects non-string or invalid annual CTC values', () => {
        for (const invalid of [350000, null, undefined, '', '  ', '-1', '100.999', 'abc', '10000000000']) {
            expect(() => parseAnnualCtcInr(invalid)).toThrow()
        }
    })
    it('normalizes offer letter references', () => {
        expect(normalizeOfferLetterReference(null)).toBeNull()
        expect(normalizeOfferLetterReference(undefined)).toBeNull()
        expect(normalizeOfferLetterReference('  doc-1.pdf ')).toBe('doc-1.pdf')
    })
    it('rejects empty or non-string offer letter references', () => {
        for (const invalid of ['', '   ', 42, {}]) {
            expect(() => normalizeOfferLetterReference(invalid)).toThrow('Invalid offer letter reference')
        }
    })
})

describe('multiple offers', () => {
    it('allows offers for different referrals and companies', () => {
        const existing = [{ referralId: 'r1', status: 'OFFER_RECEIVED' }]
        expect(canRecordOffer(existing, { referralId: 'r2', status: 'OFFER_RECEIVED' })).toBe(true)
    })
    it('blocks a second active offer on the same referral', () => {
        const existing = [{ referralId: 'r1', status: 'OFFER_RECEIVED' }]
        expect(canRecordOffer(existing, { referralId: ' r1 ', status: 'OFFER_RECEIVED' })).toBe(false)
        expect(canRecordOffer([{ referralId: 'r1', status: 'OFFER_ACCEPTED' }], { referralId: 'r1', status: 'OFFER_RECEIVED' })).toBe(false)
    })
    it('allows a fresh offer on the same referral after decline or withdrawal', () => {
        expect(canRecordOffer([{ referralId: 'r1', status: 'OFFER_DECLINED' }], { referralId: 'r1', status: 'OFFER_RECEIVED' })).toBe(true)
        expect(canRecordOffer([{ referralId: 'r1', status: 'WITHDRAWN' }], { referralId: 'r1', status: 'OFFER_RECEIVED' })).toBe(true)
    })
    it('rejects invalid offer candidates and statuses', () => {
        expect(canRecordOffer([], { referralId: '', status: 'OFFER_RECEIVED' })).toBe(false)
        expect(canRecordOffer([], { referralId: 'r1', status: 'PLACED' })).toBe(false)
        expect(isPlacementOfferStatus('OFFER_ACCEPTED')).toBe(true)
        expect(isPlacementOfferStatus('HIRED')).toBe(false)
        expect(isPlacementOfferStatus(null)).toBe(false)
    })
    it('tracks accepted offers without closing others', () => {
        const offers = [
            { referralId: 'r1', status: 'OFFER_DECLINED' },
            { referralId: 'r2', status: 'OFFER_ACCEPTED' },
            { referralId: 'r3', status: 'OFFER_RECEIVED' },
            { referralId: 'r4', status: 'UNKNOWN' },
        ]
        expect(hasAcceptedOffer(offers)).toBe(true)
        expect(hasAcceptedOffer([{ referralId: 'r1', status: 'OFFER_RECEIVED' }])).toBe(false)
        expect(summarizeOffers(offers)).toEqual({
            OFFER_RECEIVED: 1,
            OFFER_ACCEPTED: 1,
            OFFER_DECLINED: 1,
            WITHDRAWN: 0,
        })
    })
})
