import { z } from 'zod'
import { TRAINING_CATEGORIES, TRAINING_STATUS, TRAINING_STATUSES } from '@/lib/constants'

const categoryEnum = z.enum(TRAINING_CATEGORIES as [string, ...string[]])
const statusEnum = z.enum(TRAINING_STATUSES as [string, ...string[]])

function optionalTrimmed(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
}

function optionalDateField() {
  return z
    .union([z.string().trim(), z.date(), z.null()])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined
      if (v === null || v === '') return null
      const d = v instanceof Date ? v : new Date(v)
      if (Number.isNaN(d.getTime())) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid date' })
        return z.NEVER
      }
      return d
    })
}

export const trainingCreateSchema = z
  .object({
    companyId: z.string().trim().min(1, 'companyId is required'),
    employeeId: z.string().trim().min(1, 'employeeId is required'),
    courseName: z.string().trim().min(1, 'courseName is required').max(160),
    category: categoryEnum,
    isMandatory: z.boolean().optional().default(false),
    status: statusEnum.optional().default(TRAINING_STATUS.ASSIGNED),
    dueDate: optionalDateField(),
    completedAt: optionalDateField(),
    expiresAt: optionalDateField(),
    provider: optionalTrimmed(120),
    certificateRef: optionalTrimmed(120),
  })
  .superRefine((val, ctx) => {
    if (
      val.completedAt &&
      val.expiresAt &&
      val.expiresAt.getTime() < val.completedAt.getTime()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiresAt'],
        message: 'expiresAt must be on or after completedAt',
      })
    }
  })

export const trainingUpdateSchema = z
  .object({
    courseName: z.string().trim().min(1).max(160).optional(),
    category: categoryEnum.optional(),
    isMandatory: z.boolean().optional(),
    status: statusEnum.optional(),
    dueDate: optionalDateField(),
    completedAt: optionalDateField(),
    expiresAt: optionalDateField(),
    provider: optionalTrimmed(120),
    certificateRef: optionalTrimmed(120),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' })
  .superRefine((val, ctx) => {
    if (
      val.completedAt &&
      val.expiresAt &&
      val.expiresAt.getTime() < val.completedAt.getTime()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiresAt'],
        message: 'expiresAt must be on or after completedAt',
      })
    }
  })
