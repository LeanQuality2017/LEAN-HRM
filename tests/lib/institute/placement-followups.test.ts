import { describe, expect, it } from 'vitest'
import {
    getFollowUpStatus,
    getInternalFollowUpReminders,
    scheduleFollowUp,
} from '@/lib/institute/placement-followups'

const now = new Date('2026-03-10T09:00:00Z')
const DAY = 24 * 60 * 60 * 1000

describe('internal follow-up calculations', () => {
    it('classifies follow-up states', () => {
        expect(getFollowUpStatus(null, now)).toBe('NOT_SCHEDULED')
        expect(getFollowUpStatus(new Date(now.getTime() + 5 * DAY), now)).toBe('SCHEDULED')
        expect(getFollowUpStatus(new Date(now.getTime() + DAY), now)).toBe('DUE_SOON')
        expect(getFollowUpStatus(new Date(now.getTime() + DAY + 1), now)).toBe('SCHEDULED')
        expect(getFollowUpStatus(new Date(now.getTime() - 1), now)).toBe('OVERDUE')
        expect(getFollowUpStatus(new Date(now.getTime()), now)).toBe('DUE_SOON')
        expect(getFollowUpStatus(new Date(now.getTime() + 2 * DAY), now, 0)).toBe('SCHEDULED')
    })
    it('validates dates and lead days', () => {
        expect(() => getFollowUpStatus(null, new Date('invalid'))).toThrow('Invalid current time')
        expect(() => getFollowUpStatus(new Date('invalid'), now)).toThrow('Invalid follow-up date')
        expect(() => getFollowUpStatus(null, now, -1)).toThrow('Reminder lead days')
        expect(() => getFollowUpStatus(null, now, 1.5)).toThrow('Reminder lead days')
        expect(() => getFollowUpStatus(null, now, 31)).toThrow('Reminder lead days')
    })
    it('schedules a follow-up a whole number of days ahead', () => {
        expect(scheduleFollowUp(now, 3).toISOString()).toBe('2026-03-13T09:00:00.000Z')
        expect(scheduleFollowUp(now, 1).getTime() - now.getTime()).toBe(DAY)
        expect(() => scheduleFollowUp(new Date('invalid'), 1)).toThrow('Invalid follow-up base date')
        expect(() => scheduleFollowUp(now, 0)).toThrow('Follow-up days must be between 1 and 365')
        expect(() => scheduleFollowUp(now, 366)).toThrow('Follow-up days must be between 1 and 365')
    })
    it('returns only due and overdue internal reminders sorted by due date', () => {
        const reminders = getInternalFollowUpReminders([
            { referralId: 'later', nextFollowUpAt: new Date(now.getTime() + 5 * DAY) },
            { referralId: 'unscheduled', nextFollowUpAt: null },
            { referralId: 'overdue', nextFollowUpAt: new Date(now.getTime() - 2 * DAY) },
            { referralId: 'soon-b', nextFollowUpAt: new Date(now.getTime() + DAY) },
            { referralId: 'soon-a', nextFollowUpAt: new Date(now.getTime() + DAY) },
        ], now)
        expect(reminders.map((reminder) => [reminder.referralId, reminder.status])).toEqual([
            ['overdue', 'OVERDUE'],
            ['soon-a', 'DUE_SOON'],
            ['soon-b', 'DUE_SOON'],
        ])
        expect(reminders[0].dueAt).not.toBe(now)
        expect(() => getInternalFollowUpReminders([], new Date('invalid'))).toThrow('Invalid current time')
    })
})
