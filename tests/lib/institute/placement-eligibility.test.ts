import { expect, it } from 'vitest'
import { getPlacementEligibility } from '@/lib/institute/placement-eligibility'

const ready = { hasResume: true, trainingCompleted: true, earlyInterviewApproved: false, pendingFees: false, alreadyPlaced: false }
it('requires a resume for progression', () => expect(getPlacementEligibility({ ...ready, hasResume: false }, 'PROGRESSION')).toEqual(['RESUME_REQUIRED']))
it('allows progression with a resume', () => expect(getPlacementEligibility(ready, 'PROGRESSION')).toEqual([]))
it('requires approval for early interviews', () => expect(getPlacementEligibility({ ...ready, trainingCompleted: false }, 'INTERVIEW')).toEqual(['EARLY_INTERVIEW_APPROVAL_REQUIRED']))
it('allows approved early interviews', () => expect(getPlacementEligibility({ ...ready, trainingCompleted: false, earlyInterviewApproved: true }, 'INTERVIEW')).toEqual([]))
it('does not let fees or a prior placement block interviews', () => expect(getPlacementEligibility({ ...ready, pendingFees: true, alreadyPlaced: true }, 'INTERVIEW')).toEqual([]))
it('reports both interview blockers', () => expect(getPlacementEligibility({ ...ready, hasResume: false, trainingCompleted: false }, 'INTERVIEW')).toEqual(['RESUME_REQUIRED', 'EARLY_INTERVIEW_APPROVAL_REQUIRED']))
it('rejects unknown actions', () => expect(() => getPlacementEligibility(ready, 'UNKNOWN' as never)).toThrow('Invalid placement action'))
it('allows already placed students to pursue new progression opportunities while preserving history', () => {
  expect(getPlacementEligibility({ ...ready, alreadyPlaced: true }, 'PROGRESSION')).toEqual([])
})
it('still requires a resume for an already placed student pursuing progression', () => {
  expect(getPlacementEligibility({ ...ready, hasResume: false, alreadyPlaced: true }, 'PROGRESSION')).toEqual(['RESUME_REQUIRED'])
})
it('keeps interviews open for an already placed student with a resume', () => expect(getPlacementEligibility({ ...ready, alreadyPlaced: true }, 'INTERVIEW')).toEqual([]))
