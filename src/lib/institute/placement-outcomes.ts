export type JoiningOutcome = {
    status: string
    actualJoiningDate: Date | null
    confirmedBy: string | null
}

export function isConfirmedJoining(outcome: JoiningOutcome, asOf: Date): boolean {
    if (outcome.status !== 'JOINED' || !outcome.confirmedBy?.trim()) return false
    const joined = outcome.actualJoiningDate
     return joined instanceof Date && asOf instanceof Date && Number.isFinite(joined.getTime()) && Number.isFinite(asOf.getTime()) && joined.getTime() <= asOf.getTime()
}