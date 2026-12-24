import { z } from 'zod'
import {
  EXIT_TYPES,
  HR_RECOMMENDATIONS,
  LIFECYCLE_REASON_MIN,
  PROBATION_ACTION_TYPES,
} from '@/lib/constants'
import { cleanOptionalText, parseIsoDateStrict } from '@/lib/employees/employment-policy'

// ============ PURE VALIDATION & LIFECYCLE HELPERS (NO DB IMPORT) ============

const isoDateStr = (label: string) =>
  z
    .string()
    .trim()
    .refine((v) => parseIsoDateStrict(v) !== null, `${label} must be a valid date (YYYY-MM-DD)`)

const optionalIsoDateStr = (label: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => {
      if (v === undefined) return undefined
      if (v === null || v.trim() === '') return null
      return v.trim()
    })
    .refine(
      (v) => v === undefined || v === null || parseIsoDateStrict(v) !== null,
      `${label} must be a valid date (YYYY-MM-DD)`
    )

const reasonStr = (label = 'Reason') =>
  z
    .string()
    .trim()
    .min(LIFECYCLE_REASON_MIN, `${label} must be at least ${LIFECYCLE_REASON_MIN} characters`)
    .max(500, `${label} cannot exceed 500 characters`)

const optionalNotesStr = z
  .string()
  .max(500, 'Notes cannot exceed 500 characters')
  .optional()
  .nullable()
  .transform((v) => (v === undefined ? undefined : cleanOptionalText(v)))

// 1. Probation recommendation & approval schemas
export const probationRecommendationSchema = z
  .object({
    requestType: z.enum(PROBATION_ACTION_TYPES),
    proposedEndDate: optionalIsoDateStr('Proposed end date'),
    proposedConfirmedAt: optionalIsoDateStr('Proposed confirmation date'),
    effectiveDate: isoDateStr('Effective date'),
    reason: reasonStr('Reason'),
    notes: optionalNotesStr,
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.requestType === 'EXTENSION' && !val.proposedEndDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['proposedEndDate'],
        message: 'Revised probation end date is required for an extension',
      })
    }
    if (val.requestType === 'CONFIRMATION' && !val.proposedConfirmedAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['proposedConfirmedAt'],
        message: 'Confirmation date is required for a confirmation recommendation',
      })
    }
  })

export const probationDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    decisionReason: z
      .string()
      .max(500, 'Decision reason cannot exceed 500 characters')
      .optional()
      .nullable()
      .transform((v) => cleanOptionalText(v)),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      val.decision === 'REJECT' &&
      (!val.decisionReason || val.decisionReason.length < LIFECYCLE_REASON_MIN)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['decisionReason'],
        message: `Rejection reason must be at least ${LIFECYCLE_REASON_MIN} characters`,
      })
    }
  })

// 2. Resignation schemas
export const resignationSubmitSchema = z
  .object({
    companyIds: z
      .array(z.string().min(1))
      .min(1, 'Select at least one active company')
      .transform((arr) => Array.from(new Set(arr))),
    resignationDate: isoDateStr('Resignation date'),
    reason: reasonStr('Resignation reason'),
    proposedLastWorkingDate: isoDateStr('Proposed last working date'),
    noticePeriodDays: z
      .number({ message: 'Notice period must be a number of days' })
      .int('Notice period must be a whole number of days')
      .min(0, 'Notice period cannot be negative')
      .max(365, 'Notice period cannot exceed 365 days'),
    isDuringProbation: z.boolean().default(false),
    remarks: optionalNotesStr,
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.proposedLastWorkingDate < val.resignationDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['proposedLastWorkingDate'],
        message: 'Proposed last working date cannot be earlier than resignation date',
      })
    }
  })

export const resignationActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('HR_REVIEW'),
      recommendation: z.enum(HR_RECOMMENDATIONS),
      comments: reasonStr('Review comments'),
    })
    .strict(),
  z
    .object({
      action: z.literal('SA_APPROVE'),
      approvedLastWorkingDate: isoDateStr('Approved last working date'),
      decisionReason: optionalNotesStr,
      noticeShortfallDays: z
        .number()
        .int()
        .min(0, 'Shortfall days cannot be negative')
        .max(365, 'Shortfall days cannot exceed 365')
        .optional()
        .nullable(),
      noticeBuyoutRequested: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      action: z.literal('SA_REJECT'),
      decisionReason: reasonStr('Rejection reason'),
    })
    .strict(),
  z
    .object({
      action: z.literal('REQUEST_WITHDRAWAL'),
      withdrawalReason: reasonStr('Withdrawal reason'),
    })
    .strict(),
  z
    .object({
      action: z.literal('DECIDE_WITHDRAWAL'),
      decision: z.enum(['APPROVE', 'REJECT']),
      decisionReason: reasonStr('Decision reason'),
    })
    .strict(),
  z
    .object({
      action: z.literal('RECORD_ACTUAL_LWD'),
      actualLastWorkingDate: isoDateStr('Actual last working date'),
      remarks: optionalNotesStr,
    })
    .strict(),
])

// 3. Exit management schemas
export const exitCreateSchema = z
  .object({
    exitType: z.enum(EXIT_TYPES),
    companyIds: z
      .array(z.string().min(1))
      .min(1, 'Select at least one active company')
      .transform((arr) => Array.from(new Set(arr))),
    effectiveDate: isoDateStr('Effective date'),
    actualLastWorkingDate: optionalIsoDateStr('Actual last working date'),
    reason: reasonStr('Exit reason'),
    remarks: optionalNotesStr,
  })
  .strict()

export const exitActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('UPDATE_CLEARANCE'),
      workHandoverDone: z.boolean().optional(),
      assetReturnDone: z.boolean().optional(),
      hrClearanceDone: z.boolean().optional(),
      accountsClearanceDone: z.boolean().optional(),
      itClearanceDone: z.boolean().optional(),
      exitInterviewDone: z.boolean().optional(),
      exitInterviewNotes: optionalNotesStr,
      clearanceRemarks: optionalNotesStr,
    })
    .strict(),
  z
    .object({
      action: z.literal('ISSUE_RELIEVING_LETTER'),
      issuedAt: optionalIsoDateStr('Issue date'),
      overrideReason: z
        .string()
        .max(500)
        .optional()
        .nullable()
        .transform((v) => cleanOptionalText(v)),
    })
    .strict(),
  z
    .object({
      action: z.literal('ISSUE_EXPERIENCE_LETTER'),
      issuedAt: optionalIsoDateStr('Issue date'),
    })
    .strict(),
  z
    .object({
      action: z.literal('COMPLETE_EXIT'),
      actualLastWorkingDate: optionalIsoDateStr('Actual last working date'),
      remarks: optionalNotesStr,
    })
    .strict(),
])

// 4. Manual login disable schema (Super Admin only)
export const manualLoginDisableSchema = z
  .object({
    reason: reasonStr('Disable reason'),
  })
  .strict()

// 5. Rejoining schema (Super Admin only, new Employee ID + new unique account email)
export const rejoinEmployeeSchema = z
  .object({
    newEmployeeCode: z
      .string()
      .trim()
      .min(2, 'New Employee ID is required')
      .max(40, 'Employee ID cannot exceed 40 characters')
      .transform((v) => v.toUpperCase()),
    companyId: z.string().min(1, 'Company is required'),
    designation: z.string().trim().min(1, 'Designation is required').max(120),
    joinedAt: isoDateStr('Joining date'),
    name: z.string().trim().min(2, 'Full name is required').max(120),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('A valid unique email is required for the rejoined account'),
    phone: z
      .string()
      .optional()
      .nullable()
      .transform((v) => cleanOptionalText(v)),
    reason: reasonStr('Rejoining reason'),
  })
  .strict()

// ============ PURE HELPERS ============

export interface ClearanceState {
  workHandoverDone: boolean
  assetReturnDone: boolean
  hrClearanceDone: boolean
  accountsClearanceDone: boolean
  itClearanceDone: boolean
}

/**
 * Returns true when all 5 mandatory clearance items are complete.
 * Exit interview is explicitly optional and does not block clearance.
 */
export function isExitClearanceComplete(state: ClearanceState): boolean {
  return Boolean(
    state.workHandoverDone &&
      state.assetReturnDone &&
      state.hrClearanceDone &&
      state.accountsClearanceDone &&
      state.itClearanceDone
  )
}

export function extractCompanyIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

export function hasOverlappingCompanyIds(
  requestedCompanyIds: ReadonlyArray<string>,
  activeRequests: ReadonlyArray<{ companyIds: unknown }>
): string[] {
  const requested = new Set(requestedCompanyIds)
  const overlaps = new Set<string>()
  for (const req of activeRequests) {
    for (const cid of extractCompanyIds(req.companyIds)) {
      if (requested.has(cid)) overlaps.add(cid)
    }
  }
  return Array.from(overlaps)
}

export function isFutureExitDate(effectiveDateIso: string, todayIso: string): boolean {
  return effectiveDateIso.slice(0, 10) > todayIso.slice(0, 10)
}
