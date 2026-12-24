import { describe, expect, it } from 'vitest'
import { isConfirmedJoining } from '@/lib/institute/placement-outcomes'

const asOf = new Date('2026-01-02T00:00:00Z')
const joined = { status: 'JOINED', actualJoiningDate: new Date('2026-01-01T00:00:00Z'), confirmedBy: 'staff' }

describe('confirmed joining', () => {
    it('counts an actual confirmed joining', () => expect(isConfirmedJoining(joined, asOf)).toBe(true))
    it('does not infer joining from legacy or offers', () => {
        expect(isConfirmedJoining({ ...joined, status: 'PLACED' }, asOf)).toBe(false)
        expect(isConfirmedJoining({ ...joined, status: 'OFFER_ACCEPTED' }, asOf)).toBe(false)
    })
    it('requires a date and confirming actor', () => {
        expect(isConfirmedJoining({ ...joined, actualJoiningDate: null }, asOf)).toBe(false)
        expect(isConfirmedJoining({ ...joined, confirmedBy: null }, asOf)).toBe(false)
        expect(isConfirmedJoining({ ...joined, confirmedBy: '  ' }, asOf)).toBe(false)
    })
    it('rejects future or invalid dates', () => {
        expect(isConfirmedJoining(joined, new Date('2025-12-31T00:00:00Z'))).toBe(false)
        expect(isConfirmedJoining({ ...joined, actualJoiningDate: new Date('invalid') }, asOf)).toBe(false)
        expect(isConfirmedJoining(joined, new Date('invalid'))).toBe(false)
    })
})