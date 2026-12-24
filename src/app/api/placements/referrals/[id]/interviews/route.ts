import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, HR_ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { interviewCreateSchema } from '@/lib/institute/placement-validation'
import { assertStudentActive } from '@/lib/institute/student-policy'
import {
  assertExternalCandidateResumeReady,
  assertPlacementManageAccess,
  assertStudentResumeReady,
  isTrainingCompletedForPlacement,
  isUniqueConstraintError,
  parseRequiredDate,
  requirePlacementScope,
} from '@/lib/institute/placement-service'
import { addInterviewRound, type InterviewRound } from '@/lib/institute/placement-interviews'
import { getPlacementEligibility } from '@/lib/institute/placement-eligibility'
import { canTransitionPlacement } from '@/lib/institute/placement-workflow'

function toDomainInterviewRound(interview: {
  roundNumber: number
  scheduledAt: Date | null
  createdAt: Date
  mode: string | null
  interviewerName: string | null
  status: string
  result: string
  feedback: string | null
}): InterviewRound {
  const mode =
    interview.mode === 'IN_PERSON' || interview.mode === 'VIDEO' || interview.mode === 'PHONE'
      ? interview.mode
      : 'IN_PERSON'
  const status =
    interview.status === 'COMPLETED' || interview.status === 'CANCELLED'
      ? interview.status
      : 'SCHEDULED'
  const result =
    interview.result === 'SELECTED' ||
    interview.result === 'REJECTED' ||
    interview.result === 'ON_HOLD'
      ? interview.result
      : 'PENDING'
  return {
    roundNumber: interview.roundNumber,
    scheduledAt: interview.scheduledAt ?? interview.createdAt,
    mode,
    interviewer: interview.interviewerName ?? 'Unassigned',
    status,
    result,
    feedback: interview.feedback,
  }
}

// POST /api/placements/referrals/[id]/interviews - schedule the next interview round
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const scopeIds = await requirePlacementScope(auth)
    const { id } = await context.params
    if (!id) throw new ApiError(400, 'Referral id is required')

    const referral = await db.placementReferral.findUnique({
      where: { id },
      include: {
        student: {
          select: {
            id: true,
            status: true,
            trainingCompletedAt: true,
            earlyInterviewApproved: true,
          },
        },
        externalCandidate: {
          select: {
            id: true,
            companyId: true,
            resumeDocumentId: true,
          },
        },
        interviews: {
          orderBy: { roundNumber: 'asc' },
          select: {
            roundNumber: true,
            scheduledAt: true,
            createdAt: true,
            mode: true,
            interviewerName: true,
            status: true,
            result: true,
            feedback: true,
          },
        },
      },
    })
    assertRecordInInstituteScope(referral, scopeIds, 'Placement referral')
    assertPlacementManageAccess(auth, scopeIds, referral.companyId)

    const body = validateBody(interviewCreateSchema, await req.json())
    const scheduledAt = parseRequiredDate(body.scheduledAt, 'Interview date')

    if (
      referral.status !== 'REFERRED' &&
      referral.status !== 'SHORTLISTED' &&
      referral.status !== 'INTERVIEWING'
    ) {
      throw new ApiError(
        409,
        `Interviews cannot be scheduled while referral status is ${referral.status}`
      )
    }

    let created
    try {
      created = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'placement_offer:' + referral.id}))`
        const current = await tx.placementReferral.findUniqueOrThrow({
          where: { id: referral.id },
          select: {
            id: true,
            companyId: true,
            studentId: true,
            externalCandidateId: true,
            status: true,
            earlyInterviewApproved: true,
            student: {
              select: {
                id: true,
                status: true,
                archivedAt: true,
                trainingCompletedAt: true,
                earlyInterviewApproved: true,
              },
            },
            externalCandidate: {
              select: {
                id: true,
                companyId: true,
                archivedAt: true,
                resumeDocumentId: true,
              },
            },
            interviews: {
              orderBy: { roundNumber: 'asc' },
              select: {
                roundNumber: true,
                scheduledAt: true,
                createdAt: true,
                mode: true,
                interviewerName: true,
                status: true,
                result: true,
                feedback: true,
              },
            },
          },
        })

        let currentNextStatus = current.status
        if (current.status === 'REFERRED') {
          if (
            !canTransitionPlacement('REFERRED', 'SHORTLISTED') ||
            !canTransitionPlacement('SHORTLISTED', 'INTERVIEWING')
          ) {
            throw new ApiError(409, 'Referral cannot move to interviewing')
          }
          currentNextStatus = 'INTERVIEWING'
        } else if (current.status === 'SHORTLISTED') {
          if (!canTransitionPlacement('SHORTLISTED', 'INTERVIEWING')) {
            throw new ApiError(409, 'Referral cannot move to interviewing')
          }
          currentNextStatus = 'INTERVIEWING'
        } else if (current.status !== 'INTERVIEWING') {
          throw new ApiError(
            409,
            `Interviews cannot be scheduled while referral status is ${current.status}`
          )
        }

        if (current.studentId) {
          if (!current.student) throw new ApiError(404, 'Student not found')
          assertStudentActive(current.student)
          await assertStudentResumeReady(current.studentId, tx)
          const trainingCompleted = current.student
            ? isTrainingCompletedForPlacement(current.student)
            : false
          const earlyInterviewApproved = Boolean(
            current.earlyInterviewApproved || current.student?.earlyInterviewApproved
          )
          const reasons = getPlacementEligibility(
            {
              hasResume: true,
              trainingCompleted,
              earlyInterviewApproved,
              pendingFees: false,
              alreadyPlaced: false,
            },
            'INTERVIEW'
          )
          if (reasons.includes('EARLY_INTERVIEW_APPROVAL_REQUIRED')) {
            throw new ApiError(
              409,
              'Early interview approval by authorized staff is required before scheduling this interview',
              { field: 'earlyInterviewApproved', code: 'EARLY_INTERVIEW_APPROVAL_REQUIRED' }
            )
          }
        } else if (current.externalCandidate) {
          if (current.externalCandidate.archivedAt) {
            throw new ApiError(409, 'Archived external candidates cannot be scheduled for interviews')
          }
          await assertExternalCandidateResumeReady(tx, {
            id: current.externalCandidate.id,
            companyId: current.externalCandidate.companyId,
            resumeDocumentId: current.externalCandidate.resumeDocumentId,
          })
        } else {
          throw new ApiError(409, 'Referral has no candidate')
        }

        let nextRounds: InterviewRound[]
        try {
          nextRounds = addInterviewRound(current.interviews.map(toDomainInterviewRound), {
            scheduledAt,
            mode: body.mode,
            interviewer: body.interviewer,
          })
        } catch (err) {
          throw new ApiError(400, err instanceof Error ? err.message : 'Invalid interview details')
        }
        const nextRound = nextRounds[nextRounds.length - 1]
        if (!nextRound) throw new ApiError(500, 'Failed to allocate interview round')

        const interview = await tx.placementInterview.create({
          data: {
            companyId: current.companyId,
            referralId: current.id,
            studentId: current.studentId,
            externalCandidateId: current.externalCandidateId,
            roundNumber: nextRound.roundNumber,
            roundName: body.roundName?.trim() || `Round ${nextRound.roundNumber}`,
            scheduledAt,
            mode: body.mode,
            interviewerName: nextRound.interviewer,
            status: 'SCHEDULED',
            result: 'PENDING',
            outcome: 'SCHEDULED',
            recordedById: auth.userId,
          },
        })

        if (currentNextStatus !== current.status) {
          await tx.placementReferral.update({
            where: { id: current.id },
            data: { status: currentNextStatus },
          })
        }

        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PLACEMENT_INTERVIEW_CREATE, 'PlacementInterview', interview.id, {
          companyId: current.companyId,
          referralId: current.id,
          roundNumber: interview.roundNumber,
          mode: interview.mode,
          scheduledAt: scheduledAt.toISOString(),
          referralStatus: currentNextStatus,
        })

        return interview
      })
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError(409, 'Interview round conflict; please retry')
      }
      throw err
    }

    return Response.json({ ok: true, data: created })
  })
}
