export type PlacementAction = 'PROGRESSION' | 'INTERVIEW'
export type PlacementBlockReason = 'RESUME_REQUIRED' | 'EARLY_INTERVIEW_APPROVAL_REQUIRED'
export type PlacementEligibilityInput = { hasResume: boolean; trainingCompleted: boolean; earlyInterviewApproved: boolean; pendingFees: boolean; alreadyPlaced: boolean }

export function getPlacementEligibility(input: PlacementEligibilityInput, action: PlacementAction): PlacementBlockReason[] {
    const reasons: PlacementBlockReason[] = []
    if (action !== 'PROGRESSION' && action !== 'INTERVIEW') throw new Error('Invalid placement action')
    if (input.hasResume !== true) reasons.push('RESUME_REQUIRED')
    if (action === 'INTERVIEW' && input.trainingCompleted !== true && input.earlyInterviewApproved !== true) reasons.push('EARLY_INTERVIEW_APPROVAL_REQUIRED')
    return reasons
}
