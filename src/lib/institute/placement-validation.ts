import { z } from 'zod'
import {
  PLACEMENT_CANDIDATE_STATUSES,
  PLACEMENT_EXPERIENCE_TYPES,
  PLACEMENT_INTERVIEW_MODES,
  PLACEMENT_INTERVIEW_RESULTS,
  PLACEMENT_OFFER_STATUSES,
  PLACEMENT_REFERRAL_STATUSES,
} from '@/lib/constants'

const optionalTrimmed = (max: number) => z.string().trim().max(max).nullish()
const requiredTrimmed = (max: number, label = 'Value') =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`)

export const hiringCompanyCreateSchema = z.object({
  companyId: requiredTrimmed(64, 'companyId').optional(),
  name: requiredTrimmed(120, 'Hiring company name'),
  website: optionalTrimmed(200),
  location: optionalTrimmed(120),
})

export const hiringCompanyUpdateSchema = z.object({
  name: requiredTrimmed(120, 'Hiring company name').optional(),
  website: optionalTrimmed(200),
  location: optionalTrimmed(120),
  archived: z.boolean().optional(),
})

export const recruiterCreateSchema = z.object({
  companyId: requiredTrimmed(64, 'companyId').optional(),
  hiringCompanyId: requiredTrimmed(64, 'Hiring company'),
  name: requiredTrimmed(120, 'Recruiter name'),
  email: optionalTrimmed(254),
  phone: optionalTrimmed(24),
})

export const recruiterUpdateSchema = z.object({
  name: requiredTrimmed(120, 'Recruiter name').optional(),
  email: optionalTrimmed(254),
  phone: optionalTrimmed(24),
  archived: z.boolean().optional(),
})

export const externalCandidateCreateSchema = z.object({
  companyId: requiredTrimmed(64, 'companyId').optional(),
  name: requiredTrimmed(120, 'Candidate name'),
  email: optionalTrimmed(254),
  phone: optionalTrimmed(24),
  qualification: optionalTrimmed(120),
  experienceType: z.enum(PLACEMENT_EXPERIENCE_TYPES).optional(),
  totalExperienceYears: z.union([z.string(), z.number()]).nullish(),
  skillsSummary: optionalTrimmed(2000),
  source: optionalTrimmed(60),
})

export const externalCandidateUpdateSchema = z.object({
  name: requiredTrimmed(120, 'Candidate name').optional(),
  email: optionalTrimmed(254),
  phone: optionalTrimmed(24),
  qualification: optionalTrimmed(120),
  experienceType: z.enum(PLACEMENT_EXPERIENCE_TYPES).optional(),
  totalExperienceYears: z.union([z.string(), z.number()]).nullish(),
  skillsSummary: optionalTrimmed(2000),
  source: optionalTrimmed(60),
  status: z.enum(PLACEMENT_CANDIDATE_STATUSES).optional(),
  archived: z.boolean().optional(),
  resumeDocumentId: requiredTrimmed(64, 'Resume document').nullish(),
})

export const referralCreateSchema = z.object({
  companyId: requiredTrimmed(64, 'companyId').optional(),
  studentId: requiredTrimmed(64, 'studentId').nullish(),
  externalCandidateId: requiredTrimmed(64, 'externalCandidateId').nullish(),
  hiringCompanyId: requiredTrimmed(64, 'Hiring company'),
  recruiterId: requiredTrimmed(64, 'Recruiter').nullish(),
  role: requiredTrimmed(120, 'Role'),
  jobLocation: optionalTrimmed(120),
  referredAt: z.string().trim().nullish(),
  earlyInterviewApproved: z.boolean().optional(),
  earlyInterviewReason: optionalTrimmed(500),
  remarks: optionalTrimmed(2000),
})

export const referralUpdateSchema = z.object({
  status: z.enum(PLACEMENT_REFERRAL_STATUSES).optional(),
  rejectionReason: optionalTrimmed(500),
  withdrawnReason: optionalTrimmed(500),
  remarks: optionalTrimmed(2000),
  jobLocation: optionalTrimmed(120),
  recruiterId: requiredTrimmed(64, 'Recruiter').nullish(),
  nextFollowUpAt: z.string().trim().nullish(),
  earlyInterviewApproved: z.boolean().optional(),
  earlyInterviewReason: optionalTrimmed(500),
  actualJoiningDate: z.string().trim().nullish(),
})

export const interviewCreateSchema = z.object({
  scheduledAt: z.string().trim().min(1, 'Interview date is required'),
  mode: z.enum(PLACEMENT_INTERVIEW_MODES),
  interviewer: requiredTrimmed(120, 'Interviewer'),
  roundName: optionalTrimmed(120),
})

export const interviewFeedbackSchema = z.object({
  feedback: z.string().trim().min(1, 'Interview feedback is required').max(2000),
  result: z.enum(['SELECTED', 'REJECTED', 'ON_HOLD']),
})

export const interviewUpdateSchema = z
  .object({
    status: z.enum(['COMPLETED', 'CANCELLED']).optional(),
    feedback: z.string().trim().max(2000).optional(),
    result: z.enum(['SELECTED', 'REJECTED', 'ON_HOLD']).optional(),
  })
  .refine((value) => value.status !== undefined || value.feedback !== undefined || value.result !== undefined, {
    message: 'No interview update provided',
  })
  .refine((value) => value.status !== 'COMPLETED' || (Boolean(value.feedback?.trim()) && Boolean(value.result)), {
    message: 'Feedback and result are required to complete an interview',
  })

export const offerCreateSchema = z.object({
  referralId: requiredTrimmed(64, 'referralId'),
  annualCtcInr: z.union([z.string(), z.number(), z.null()]).optional(),
  offerDate: z.string().trim().nullish(),
  joiningDate: z.string().trim().nullish(),
  remarks: optionalTrimmed(2000),
  offerLetterRef: requiredTrimmed(64, 'Offer letter reference').nullish(),
})

export const offerUpdateSchema = z.object({
  status: z.enum(PLACEMENT_OFFER_STATUSES).optional(),
  annualCtcInr: z.union([z.string(), z.number(), z.null()]).optional(),
  offerDate: z.string().trim().nullish(),
  joiningDate: z.string().trim().nullish(),
  declineReason: optionalTrimmed(500),
  remarks: optionalTrimmed(2000),
  offerLetterRef: requiredTrimmed(64, 'Offer letter reference').nullish(),
})

export const followUpCreateSchema = z.object({
  referralId: requiredTrimmed(64, 'referralId'),
  dueAt: z.string().trim().min(1, 'Follow-up date is required'),
  note: optionalTrimmed(500),
})

export const joiningConfirmSchema = z.object({
  actualJoiningDate: z.string().trim().min(1, 'Actual joining date is required'),
})

export const followUpUpdateSchema = z.object({
  completed: z.boolean().optional(),
  dueAt: z.string().trim().nullish(),
  note: optionalTrimmed(500),
})

export const earlyInterviewApprovalSchema = z.object({
  approved: z.boolean(),
  reason: optionalTrimmed(500),
})

export const legacyPlacementUpdateSchema = z.object({
  companyName: requiredTrimmed(120, 'Company name').optional(),
  role: requiredTrimmed(120, 'Role').optional(),
  salary: z.union([z.string(), z.number(), z.null()]).optional(),
  placedAt: z.string().trim().nullish(),
  status: z.enum(['PLACED', 'JOINED', 'WITHDRAWN']).optional(),
  actualJoiningDate: z.string().trim().nullish(),
  confirmedBy: optionalTrimmed(120),
})

export const placementListQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(PLACEMENT_REFERRAL_STATUSES).optional(),
  hiringCompanyId: requiredTrimmed(64).optional(),
  companyId: requiredTrimmed(64).optional(),
  candidateType: z.enum(['STUDENT', 'EXTERNAL']).optional(),
  followUp: z.enum(['DUE_SOON', 'OVERDUE', 'ANY']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export const interviewResultLabel = PLACEMENT_INTERVIEW_RESULTS
