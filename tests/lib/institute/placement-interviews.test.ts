import { describe, expect, it } from 'vitest'
import {
    addInterviewRound,
    recordInterviewFeedback,
    summarizeInterviewRounds,
    type InterviewRound,
} from '@/lib/institute/placement-interviews'

const scheduledAt = new Date('2026-02-01T10:00:00Z')

describe('interview rounds', () => {
    it('appends unlimited sequential rounds without mutating prior rounds', () => {
        let rounds: InterviewRound[] = []
        for (let index = 1; index <= 25; index += 1) {
            rounds = addInterviewRound(rounds, { scheduledAt, mode: 'VIDEO', interviewer: ` Panel ${index} ` })
        }
        expect(rounds).toHaveLength(25)
        expect(rounds.map((round) => round.roundNumber)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
        expect(rounds[0].interviewer).toBe('Panel 1')
        expect(rounds[0].status).toBe('SCHEDULED')
        expect(rounds[0].result).toBe('PENDING')
        expect(rounds[0].feedback).toBeNull()
    })
    it('validates interview date, mode and interviewer', () => {
        expect(() => addInterviewRound([], { scheduledAt: new Date('invalid'), mode: 'VIDEO', interviewer: 'A' })).toThrow('Interview date is required')
        expect(() => addInterviewRound([], { scheduledAt, mode: 'TELEPATHY', interviewer: 'A' })).toThrow('Invalid interview mode')
        expect(() => addInterviewRound([], { scheduledAt, mode: 'PHONE', interviewer: '   ' })).toThrow('Interviewer is required')
    })
    it('records feedback and result on the selected round', () => {
        const rounds = addInterviewRound(
            addInterviewRound([], { scheduledAt, mode: 'VIDEO', interviewer: 'A' }),
            { scheduledAt, mode: 'IN_PERSON', interviewer: 'B' }
        )
        const updated = recordInterviewFeedback(rounds, 2, { feedback: '  Strong fundamentals  ', result: 'SELECTED' })
        expect(updated[1].status).toBe('COMPLETED')
        expect(updated[1].feedback).toBe('Strong fundamentals')
        expect(updated[1].result).toBe('SELECTED')
        expect(updated[0]).toBe(rounds[0])
        expect(rounds[1].status).toBe('SCHEDULED')
    })
    it('rejects invalid feedback updates', () => {
        const rounds = addInterviewRound([], { scheduledAt, mode: 'PHONE', interviewer: 'A' })
        expect(() => recordInterviewFeedback(rounds, 9, { feedback: 'ok', result: 'SELECTED' })).toThrow('Interview round not found')
        expect(() => recordInterviewFeedback(rounds, 1, { feedback: '   ', result: 'SELECTED' })).toThrow('Interview feedback is required')
        expect(() => recordInterviewFeedback(rounds, 1, { feedback: 'ok', result: 'PENDING' })).toThrow('Invalid interview result')
        expect(() => recordInterviewFeedback(rounds, 1, { feedback: 'ok', result: 'HIRED' })).toThrow('Invalid interview result')
        const cancelled = [{ ...rounds[0], status: 'CANCELLED' as const }]
        expect(() => recordInterviewFeedback(cancelled, 1, { feedback: 'ok', result: 'REJECTED' })).toThrow('Cancelled interview round cannot receive feedback')
    })
    it('summarizes rounds and latest result', () => {
        const rounds = addInterviewRound(
            addInterviewRound([], { scheduledAt, mode: 'VIDEO', interviewer: 'A' }),
            { scheduledAt, mode: 'VIDEO', interviewer: 'B' }
        )
        expect(summarizeInterviewRounds([])).toEqual({ total: 0, completed: 0, scheduled: 0, latestResult: 'PENDING' })
        const withFeedback = recordInterviewFeedback(rounds, 1, { feedback: 'Good', result: 'ON_HOLD' })
        expect(summarizeInterviewRounds(withFeedback)).toEqual({ total: 2, completed: 1, scheduled: 1, latestResult: 'PENDING' })
        const final = recordInterviewFeedback(withFeedback, 2, { feedback: 'Selected', result: 'SELECTED' })
        expect(summarizeInterviewRounds(final)).toEqual({ total: 2, completed: 2, scheduled: 0, latestResult: 'SELECTED' })
    })
})
