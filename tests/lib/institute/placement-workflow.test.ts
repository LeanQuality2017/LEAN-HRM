import { describe, expect, it } from 'vitest'
import { canTransitionPlacement } from '../../../src/lib/institute/placement-workflow'

describe('placement workflow', () => {
    it('permits normal progression and a further offer after decline', () => {
        const edges = [
            ['REFERRED', 'SHORTLISTED'], ['SHORTLISTED', 'INTERVIEWING'],
            ['INTERVIEWING', 'SELECTED'], ['SELECTED', 'OFFER_RECEIVED'],
            ['OFFER_RECEIVED', 'OFFER_ACCEPTED'], ['OFFER_RECEIVED', 'OFFER_DECLINED'],
            ['OFFER_DECLINED', 'OFFER_RECEIVED'],
        ]
        for (const [from, to] of edges) expect(canTransitionPlacement(from, to)).toBe(true)
    })
it('rejects invalid, legacy and prototype transitions', () => {
    for (const from of ['JOINED', 'REJECTED', 'WITHDRAWN', 'PLACED', '__proto__', 'UNKNOWN']) {
        expect(canTransitionPlacement(from, 'REFERRED')).toBe(false)
    }
    expect(canTransitionPlacement('REFERRED', 'JOINED')).toBe(false)
    expect(canTransitionPlacement('SHORTLISTED', 'NOT_A_STATUS')).toBe(false)
})
it('requires a reason for rejection', () => {
    expect(canTransitionPlacement('REFERRED', 'REJECTED')).toBe(false)
    expect(canTransitionPlacement('REFERRED', 'REJECTED', { rejectionReason: '   ' })).toBe(false)
    expect(canTransitionPlacement('REFERRED', 'REJECTED', { rejectionReason: 'Not selected' })).toBe(true)
})
it('requires an actual confirmed joining', () => {
    const asOf = new Date('2026-01-01T00:00:00Z')
    const joining = { status: 'JOINED', actualJoiningDate: new Date('2025-12-31T00:00:00Z'), confirmedBy: 'staff' }
    expect(canTransitionPlacement('OFFER_ACCEPTED', 'JOINED')).toBe(false)
    expect(canTransitionPlacement('OFFER_ACCEPTED', 'JOINED', { joining, asOf })).toBe(true)
    expect(canTransitionPlacement('OFFER_ACCEPTED', 'JOINED', { joining })).toBe(false)
    expect(canTransitionPlacement('OFFER_ACCEPTED', 'JOINED', { joining: { ...joining, confirmedBy: '' }, asOf })).toBe(false)
    expect(canTransitionPlacement('OFFER_ACCEPTED', 'JOINED', { joining: { ...joining, status: 'PLACED' }, asOf })).toBe(false)
})
})