import { describe, expect, it } from 'vitest'
import {
    assertNoDuplicateReferral,
    getReferralKey,
    isDuplicateActiveReferral,
    normalizeReferralRole,
    type ExistingReferral,
} from '@/lib/institute/placement-referrals'

const base = { studentId: 's1', hiringCompanyId: 'c1', roleTitle: 'Software Engineer' }

describe('duplicate referral prevention', () => {
    it('normalizes role text for comparison', () => {
        expect(normalizeReferralRole('  Software   Engineer ')).toBe('software engineer')
        expect(getReferralKey({ ...base, roleTitle: ' software engineer ' })).toBe('s1::c1::software engineer')
    })
    it('blocks an active duplicate across whitespace and case differences', () => {
        const existing: ExistingReferral[] = [{ ...base, status: 'INTERVIEWING' }]
        expect(isDuplicateActiveReferral(existing, { ...base, roleTitle: '  SOFTWARE   ENGINEER ' })).toBe(true)
        expect(() => assertNoDuplicateReferral(existing, base)).toThrow('Duplicate active referral for this student, hiring company and role')
    })
    it('allows another role or another hiring company', () => {
        const existing: ExistingReferral[] = [{ ...base, status: 'OFFER_RECEIVED' }]
        expect(isDuplicateActiveReferral(existing, { ...base, roleTitle: 'Data Analyst' })).toBe(false)
        expect(isDuplicateActiveReferral(existing, { ...base, hiringCompanyId: 'c2' })).toBe(false)
    })
    it('allows re-referral after rejection or withdrawal but not after an active decline', () => {
        const rejected: ExistingReferral[] = [{ ...base, status: 'REJECTED' }]
        const withdrawn: ExistingReferral[] = [{ ...base, status: 'WITHDRAWN' }]
        const declined: ExistingReferral[] = [{ ...base, status: 'OFFER_DECLINED' }]
        expect(isDuplicateActiveReferral(rejected, base)).toBe(false)
        expect(isDuplicateActiveReferral(withdrawn, base)).toBe(false)
        expect(isDuplicateActiveReferral(declined, base)).toBe(true)
        expect(() => assertNoDuplicateReferral(rejected, base)).not.toThrow()
    })
    it('rejects incomplete referral identity', () => {
        expect(() => getReferralKey({ ...base, studentId: ' ' })).toThrow('Student, hiring company and role are required')
        expect(() => getReferralKey({ ...base, hiringCompanyId: '' })).toThrow('Student, hiring company and role are required')
        expect(() => getReferralKey({ ...base, roleTitle: '  ' })).toThrow('Student, hiring company and role are required')
    })
})
