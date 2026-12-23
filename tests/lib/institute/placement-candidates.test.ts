import { describe, expect, it } from 'vitest'
import {
    findCandidateMatchesForReview,
    normalizeExternalCandidate,
} from '@/lib/institute/placement-candidates'

describe('external candidate validation', () => {
    it('normalizes a candidate with email or phone and marks no student login', () => {
        expect(normalizeExternalCandidate({
            fullName: '  Ravi   Kumar ',
            email: ' Ravi@Example.COM ',
            phone: ' +91 90000 00000 ',
            source: ' Referral ',
        })).toEqual({
            fullName: 'Ravi Kumar',
            email: 'ravi@example.com',
            phone: '+91 90000 00000',
            source: 'Referral',
            isStudent: false,
            hasLogin: false,
        })
        expect(normalizeExternalCandidate({ fullName: 'Ravi', phone: '9876543210' })).toEqual({
            fullName: 'Ravi',
            email: null,
            phone: '9876543210',
            source: null,
            isStudent: false,
            hasLogin: false,
        })
        expect(normalizeExternalCandidate({ fullName: 'Ravi', email: 'ravi@example.com', source: '  ' }).source).toBeNull()
    })
    it('requires a name and at least one contact channel', () => {
        expect(() => normalizeExternalCandidate({ fullName: '   ', email: 'a@b.co' })).toThrow('Candidate name is required')
        expect(() => normalizeExternalCandidate({ fullName: 'x'.repeat(121), email: 'a@b.co' })).toThrow('Candidate name is too long')
        expect(() => normalizeExternalCandidate({ fullName: 'Ravi' })).toThrow('Candidate email or phone is required')
        expect(() => normalizeExternalCandidate({ fullName: 'Ravi', email: ' ', phone: '' })).toThrow('Candidate email or phone is required')
    })
    it('rejects invalid contact and source values', () => {
        expect(() => normalizeExternalCandidate({ fullName: 'Ravi', email: 'bad' })).toThrow('Candidate email is invalid')
        expect(() => normalizeExternalCandidate({ fullName: 'Ravi', phone: 'abc' })).toThrow('Candidate phone is invalid')
        expect(() => normalizeExternalCandidate({ fullName: 'Ravi', phone: '9876543210', source: 'x'.repeat(61) })).toThrow('Candidate source is too long')
        expect(() => normalizeExternalCandidate({ fullName: 'Ravi', phone: '9876543210', source: 7 })).toThrow('Candidate source is invalid')
    })
    it('returns potential matches for manual review without merging', () => {
        const existing = [
            { id: 'cand-1', email: 'ravi@example.com', phone: null },
            { id: 'cand-2', email: null, phone: '9876543210' },
            { id: 'cand-3', email: 'other@example.com', phone: '9000000000' },
        ]
        const snapshot = JSON.stringify(existing)
        expect(findCandidateMatchesForReview(existing, { email: 'RAVI@example.com', phone: null })).toEqual(['cand-1'])
        expect(findCandidateMatchesForReview(existing, { email: null, phone: '9876543210' })).toEqual(['cand-2'])
        expect(findCandidateMatchesForReview(existing, { email: 'ravi@example.com', phone: '9876543210' })).toEqual(['cand-1', 'cand-2'])
        expect(findCandidateMatchesForReview(existing, { email: 'new@example.com', phone: '9111111111' })).toEqual([])
        expect(findCandidateMatchesForReview(existing, { email: null, phone: null })).toEqual([])
        expect(JSON.stringify(existing)).toBe(snapshot)
    })
})
