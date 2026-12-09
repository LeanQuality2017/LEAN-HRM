import { z } from 'zod'
import {
  ASSET_CATEGORIES,
  ASSET_CONDITIONS,
  ASSET_STATUS,
  ASSET_ASSIGNMENT_OUTCOME,
} from '@/lib/constants'

const categoryEnum = z.enum(ASSET_CATEGORIES as [string, ...string[]])
const conditionEnum = z.enum(ASSET_CONDITIONS as [string, ...string[]])
const updatableStatusEnum = z.enum([
  ASSET_STATUS.AVAILABLE,
  ASSET_STATUS.UNDER_REPAIR,
  ASSET_STATUS.RETIRED,
])

function optionalTrimmed(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
}

export const assetCreateSchema = z.object({
  companyId: z.string().trim().min(1, 'companyId is required'),
  assetTag: z.string().trim().min(1, 'assetTag is required').max(64),
  category: categoryEnum,
  make: optionalTrimmed(80),
  model: z.string().trim().min(1, 'model is required').max(120),
  serialNumber: optionalTrimmed(120),
  condition: conditionEnum.optional().default('GOOD'),
  notes: optionalTrimmed(500),
})

export const assetUpdateSchema = z
  .object({
    assetTag: z.string().trim().min(1).max(64).optional(),
    category: categoryEnum.optional(),
    make: optionalTrimmed(80),
    model: z.string().trim().min(1).max(120).optional(),
    serialNumber: optionalTrimmed(120),
    status: updatableStatusEnum.optional(),
    condition: conditionEnum.optional(),
    notes: optionalTrimmed(500),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' })

export const assetIssueSchema = z.object({
  employeeId: z.string().trim().min(1, 'employeeId is required'),
  issueCondition: conditionEnum.optional(),
  issueNotes: optionalTrimmed(500),
  acknowledgementRef: optionalTrimmed(200),
})

export const assetReturnSchema = z
  .object({
    outcome: z.enum([ASSET_ASSIGNMENT_OUTCOME.RETURNED, ASSET_ASSIGNMENT_OUTCOME.LOST]),
    returnCondition: conditionEnum.optional().nullable(),
    nextAssetStatus: z
      .enum([ASSET_STATUS.AVAILABLE, ASSET_STATUS.UNDER_REPAIR])
      .optional(),
    closeNotes: optionalTrimmed(500),
  })
  .superRefine((val, ctx) => {
    if (val.outcome === ASSET_ASSIGNMENT_OUTCOME.RETURNED && !val.returnCondition) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['returnCondition'],
        message: 'returnCondition is required when outcome is RETURNED',
      })
    }
    if (val.outcome === ASSET_ASSIGNMENT_OUTCOME.LOST && val.returnCondition) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['returnCondition'],
        message: 'returnCondition must not be set when outcome is LOST',
      })
    }
  })
