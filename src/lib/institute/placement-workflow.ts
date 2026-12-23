import { isConfirmedJoining, type JoiningOutcome } from './placement-outcomes'

// Transitions apply to one referral; new referrals and offers are separate records.
const transitions: Readonly<Record<string, readonly string[]>> = {
    REFERRED: ['SHORTLISTED', 'REJECTED', 'WITHDRAWN'],
    SHORTLISTED: ['INTERVIEWING', 'REJECTED', 'WITHDRAWN'],
    INTERVIEWING: ['SELECTED', 'REJECTED', 'WITHDRAWN'],
    SELECTED: ['OFFER_RECEIVED', 'REJECTED', 'WITHDRAWN'],
    OFFER_RECEIVED: ['OFFER_ACCEPTED', 'OFFER_DECLINED', 'WITHDRAWN'],
    OFFER_ACCEPTED: ['JOINED', 'WITHDRAWN'],
    OFFER_DECLINED: ['OFFER_RECEIVED', 'WITHDRAWN'],
    REJECTED: [],
    WITHDRAWN: [],
    JOINED: [],
}

export type TransitionEvidence = {
    rejectionReason?: string | null
    joining?: JoiningOutcome
    asOf?: Date

}

// Domain validation only; the caller must enforce authorization and persist history.
export function canTransitionPlacement(from: string, to: string, evidence: TransitionEvidence = {}): boolean {
    if (!Object.prototype.hasOwnProperty.call(transitions, from) || !transitions[from].includes(to)) return false
    if (to === 'REJECTED') return Boolean(evidence.rejectionReason?.trim())
    if (to === 'JOINED') return Boolean(evidence.joining && evidence.asOf && isConfirmedJoining(evidence.joining, evidence.asOf))
    return true
}