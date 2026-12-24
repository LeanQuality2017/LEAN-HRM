export type ReferralIdentity = {
    studentId: string
    hiringCompanyId: string
    roleTitle: string
}

export type ExistingReferral = ReferralIdentity & { status: string }

const TERMINAL_REFERRAL_STATUSES: ReadonlySet<string> = new Set(['REJECTED', 'WITHDRAWN'])

export function normalizeReferralRole(roleTitle: string): string {
    return roleTitle.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function getReferralKey(identity: ReferralIdentity): string {
    const studentId = identity.studentId.trim()
    const hiringCompanyId = identity.hiringCompanyId.trim()
    const role = normalizeReferralRole(identity.roleTitle)
    if (!studentId || !hiringCompanyId || !role) {
        throw new Error('Student, hiring company and role are required')
    }
    return `${studentId}::${hiringCompanyId}::${role}`
}

// Duplicate prevention applies only to active referrals. A new referral is allowed
// after the previous one was rejected or withdrawn, and for any other role or company.
export function isDuplicateActiveReferral(existing: ReadonlyArray<ExistingReferral>, candidate: ReferralIdentity): boolean {
    const key = getReferralKey(candidate)
    return existing.some((referral) => !TERMINAL_REFERRAL_STATUSES.has(referral.status) && getReferralKey(referral) === key)
}

export function assertNoDuplicateReferral(existing: ReadonlyArray<ExistingReferral>, candidate: ReferralIdentity): void {
    if (isDuplicateActiveReferral(existing, candidate)) {
        throw new Error('Duplicate active referral for this student, hiring company and role')
    }
}
