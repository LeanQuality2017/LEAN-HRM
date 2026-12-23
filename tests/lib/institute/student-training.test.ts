import { describe, expect, it } from 'vitest'
import {
  batchAttendanceMarkSchema,
  enrollmentActionSchema,
  enrollmentCreateSchema,
  shouldMarkStudentTrainedAfterCompletion,
  studentStatusUpdateSchema,
  validateTrainingStatusTransition,
} from '@/lib/institute/student-training'

describe('student-training domain rules', () => {
  it('blocks direct transition to PLACED and preserves existing PLACED status', () => {
    expect(() =>
      validateTrainingStatusTransition({
        currentStatus: 'TRAINED',
        nextStatus: 'PLACED',
      })
    ).toThrow(/Placement workflow/i)

    for (const nextStatus of ['ENQUIRY', 'ENROLLED', 'IN_TRAINING', 'TRAINED', 'DROPPED']) {
      expect(() =>
        validateTrainingStatusTransition({
          currentStatus: 'PLACED',
          nextStatus,
          reason: 'Should never overwrite',
        })
      ).toThrow(/Placed status is preserved/i)
    }
  })

  it('requires a reason of at least 3 chars for DROPPED', () => {
    expect(() =>
      validateTrainingStatusTransition({
        currentStatus: 'IN_TRAINING',
        nextStatus: 'DROPPED',
        reason: 'no',
      })
    ).toThrow(/at least 3 characters/i)

    const valid = validateTrainingStatusTransition({
      currentStatus: 'IN_TRAINING',
      nextStatus: 'DROPPED',
      reason: 'Personal relocation',
    })
    expect(valid.isDropout).toBe(true)
    expect(valid.isRejoin).toBe(false)
    expect(valid.normalizedReason).toBe('Personal relocation')
  })

  it('detects rejoin when transitioning from DROPPED to ENROLLED or IN_TRAINING', () => {
    const rejoin = validateTrainingStatusTransition({
      currentStatus: 'DROPPED',
      nextStatus: 'ENROLLED',
      reason: 'Resuming training',
    })
    expect(rejoin.isRejoin).toBe(true)
    expect(rejoin.isDropout).toBe(false)
  })

  it('detects training completion when transitioning to TRAINED', () => {
    const trained = validateTrainingStatusTransition({
      currentStatus: 'IN_TRAINING',
      nextStatus: 'TRAINED',
    })
    expect(trained.isTrainingCompleted).toBe(true)
  })

  it('only marks student TRAINED when no other active enrollments remain and student is not PLACED', () => {
    expect(shouldMarkStudentTrainedAfterCompletion(1, 'IN_TRAINING')).toBe(false)
    expect(shouldMarkStudentTrainedAfterCompletion(0, 'PLACED')).toBe(false)
    expect(shouldMarkStudentTrainedAfterCompletion(0, 'IN_TRAINING')).toBe(true)
    expect(shouldMarkStudentTrainedAfterCompletion(0, 'ENROLLED')).toBe(true)
  })

  it('validates enrollment, status, and batch attendance schemas', () => {
    expect(enrollmentCreateSchema.safeParse({ batchId: 'b1' }).success).toBe(true)
    expect(
      enrollmentActionSchema.safeParse({
        enrollmentId: 'e1',
        action: 'TRANSFER',
        targetBatchId: 'b2',
      }).success
    ).toBe(true)
    expect(
      studentStatusUpdateSchema.safeParse({
        status: 'TRAINED',
      }).success
    ).toBe(true)
    expect(
      batchAttendanceMarkSchema.safeParse({
        date: '2026-12-22',
        records: [{ studentId: 's1', status: 'PRESENT' }],
      }).success
    ).toBe(true)
    expect(
      batchAttendanceMarkSchema.safeParse({
        date: '22-12-2026',
        records: [{ studentId: 's1', status: 'PRESENT' }],
      }).success
    ).toBe(false)
  })
})
