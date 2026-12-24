import { normalizeOptionalEmail, normalizeOptionalPhone } from './placement-partners'

export type ExternalCandidateInput = {
    fullName: unknown
    email?: unknown
    phone?: unknown
    source?: unknown
}

export type NormalizedExternalCandidate = {
    fullName: string
    email: string | null
    phone: string | null
    source: string | null
    isStudent: false
    hasLogin: false
}

export function normalizeExternalCandidate(input: ExternalCandidateInput): NormalizedExternalCandidate {
    if (typeof input.fullName !== 'string') throw new Error('Candidate name is required')
    const fullName = input.fullName.trim().replace(/\s+/g, ' ')
    if (!fullName) throw new Error('Candidate name is required')
    if (fullName.length > 120) throw new Error('Candidate name is too long')
    const email = normalizeOptionalEmail(input.email, 'Candidate email')
    const phone = normalizeOptionalPhone(input.phone, 'Candidate phone')
    if (!email && !phone) throw new Error('Candidate email or phone is required')
    let source: string | null = null
    if (input.source != null) {
        if (typeof input.source !== 'string') throw new Error('Candidate source is invalid')
        const trimmed = input.source.trim()
        if (trimmed.length > 60) throw new Error('Candidate source is too long')
        source = trimmed || null
    }
    return { fullName, email, phone, source, isStudent: false, hasLogin: false }
}

export type CandidateContact = {
    id: string
    email: string | null
    phone: string | null
}

// Shared contact details are surfaced for manual review only; candidates are never auto-merged.
export function findCandidateMatchesForReview(
    existing: ReadonlyArray<CandidateContact>,
    candidate: Pick<NormalizedExternalCandidate, 'email' | 'phone'>
): string[] {
    const email = candidate.email?.trim().toLowerCase() ?? null
    const phone = candidate.phone?.trim() ?? null
    if (!email && !phone) return []
    return existing
        .filter((record) => {
            const recordEmail = record.email?.trim().toLowerCase() ?? null
            const recordPhone = record.phone?.trim() ?? null
            return (email !== null && recordEmail === email) || (phone !== null && recordPhone === phone)
        })
        .map((record) => record.id)
}
