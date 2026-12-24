const DAY_MS = 24 * 60 * 60 * 1000

export type FollowUpStatus = 'NOT_SCHEDULED' | 'SCHEDULED' | 'DUE_SOON' | 'OVERDUE'

export type FollowUpItem = {
    referralId: string
    nextFollowUpAt: Date | null
}

export type FollowUpReminder = {
    referralId: string
    dueAt: Date
    status: 'DUE_SOON' | 'OVERDUE'
}

function isValidDate(value: unknown): value is Date {
    return value instanceof Date && Number.isFinite(value.getTime())
}

function normalizeLeadDays(leadDays: number): number {
    if (!Number.isInteger(leadDays) || leadDays < 0 || leadDays > 30) {
        throw new Error('Reminder lead days must be a whole number between 0 and 30')
    }
    return leadDays
}

export function getFollowUpStatus(nextFollowUpAt: Date | null, now: Date, leadDays = 1): FollowUpStatus {
    if (!isValidDate(now)) throw new Error('Invalid current time')
    const lead = normalizeLeadDays(leadDays)
    if (nextFollowUpAt === null) return 'NOT_SCHEDULED'
    if (!isValidDate(nextFollowUpAt)) throw new Error('Invalid follow-up date')
    if (nextFollowUpAt.getTime() < now.getTime()) return 'OVERDUE'
    if (nextFollowUpAt.getTime() - now.getTime() <= lead * DAY_MS) return 'DUE_SOON'
    return 'SCHEDULED'
}

export function scheduleFollowUp(from: Date, days: number): Date {
    if (!isValidDate(from)) throw new Error('Invalid follow-up base date')
    if (!Number.isInteger(days) || days < 1 || days > 365) {
        throw new Error('Follow-up days must be between 1 and 365')
    }
    return new Date(from.getTime() + days * DAY_MS)
}

// Reminders are internal staff follow-ups only; students have no login or notification inbox.
export function getInternalFollowUpReminders(
    items: ReadonlyArray<FollowUpItem>,
    now: Date,
    leadDays = 1
): FollowUpReminder[] {
    if (!isValidDate(now)) throw new Error('Invalid current time')
    const lead = normalizeLeadDays(leadDays)
    const reminders: FollowUpReminder[] = []
    for (const item of items) {
        const due = item.nextFollowUpAt
        if (due === null) continue
        const status = getFollowUpStatus(due, now, lead)
        if (status === 'DUE_SOON' || status === 'OVERDUE') {
            reminders.push({ referralId: item.referralId, dueAt: new Date(due.getTime()), status })
        }
    }
    return reminders.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime() || a.referralId.localeCompare(b.referralId))
}
