export const INTERVIEW_MODES = ['IN_PERSON', 'VIDEO', 'PHONE'] as const
export type InterviewMode = (typeof INTERVIEW_MODES)[number]

export const INTERVIEW_STATUSES = ['SCHEDULED', 'COMPLETED', 'CANCELLED'] as const
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number]

export const INTERVIEW_RESULTS = ['PENDING', 'SELECTED', 'REJECTED', 'ON_HOLD'] as const
export type InterviewResult = (typeof INTERVIEW_RESULTS)[number]

export type InterviewRound = {
    roundNumber: number
    scheduledAt: Date
    mode: InterviewMode
    interviewer: string
    status: InterviewStatus
    result: InterviewResult
    feedback: string | null
}

export type InterviewRoundInput = {
    scheduledAt: Date
    mode: string
    interviewer: string
}

export type InterviewFeedbackInput = {
    feedback: string
    result: string
}

function isInterviewMode(value: string): value is InterviewMode {
    return (INTERVIEW_MODES as readonly string[]).includes(value)
}

function isFeedbackResult(value: string): value is Exclude<InterviewResult, 'PENDING'> {
    return value === 'SELECTED' || value === 'REJECTED' || value === 'ON_HOLD'
}

// Interview rounds are unlimited; each new round is appended with the next sequence number.
export function addInterviewRound(rounds: ReadonlyArray<InterviewRound>, input: InterviewRoundInput): InterviewRound[] {
    if (!(input.scheduledAt instanceof Date) || !Number.isFinite(input.scheduledAt.getTime())) {
        throw new Error('Interview date is required')
    }
    if (!isInterviewMode(input.mode)) throw new Error('Invalid interview mode')
    const interviewer = input.interviewer.trim()
    if (!interviewer) throw new Error('Interviewer is required')
    const nextRoundNumber = rounds.reduce((max, round) => Math.max(max, round.roundNumber), 0) + 1
    return [
        ...rounds,
        {
            roundNumber: nextRoundNumber,
            scheduledAt: new Date(input.scheduledAt.getTime()),
            mode: input.mode,
            interviewer,
            status: 'SCHEDULED',
            result: 'PENDING',
            feedback: null,
        },
    ]
}

export function recordInterviewFeedback(
    rounds: ReadonlyArray<InterviewRound>,
    roundNumber: number,
    input: InterviewFeedbackInput
): InterviewRound[] {
    const index = rounds.findIndex((round) => round.roundNumber === roundNumber)
    if (index < 0) throw new Error('Interview round not found')
    const current = rounds[index]
    if (current.status === 'CANCELLED') throw new Error('Cancelled interview round cannot receive feedback')
    const feedback = input.feedback.trim()
    if (!feedback) throw new Error('Interview feedback is required')
    if (!isFeedbackResult(input.result)) throw new Error('Invalid interview result')
    const updated: InterviewRound = {
        ...current,
        status: 'COMPLETED',
        feedback,
        result: input.result,
    }
    return rounds.map((round, i) => (i === index ? updated : round))
}

export function summarizeInterviewRounds(rounds: ReadonlyArray<InterviewRound>): {
    total: number
    completed: number
    scheduled: number
    latestResult: InterviewResult
} {
    let completed = 0
    let scheduled = 0
    let latest: InterviewRound | null = null
    for (const round of rounds) {
        if (round.status === 'COMPLETED') completed += 1
        if (round.status === 'SCHEDULED') scheduled += 1
        if (!latest || round.roundNumber > latest.roundNumber) latest = round
    }
    return {
        total: rounds.length,
        completed,
        scheduled,
        latestResult: latest?.result ?? 'PENDING',
    }
}
