import { z } from 'zod'
import { ApiError } from '@/lib/api-auth'

export * from '@/lib/institute/student-schemas'

export interface ValidationIssueItem {
  field: string
  message: string
}

/**
 * Parses input with a Zod schema and throws ApiError(400) with structured field-level issues on failure.
 */
export function validateStudentBody<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issues: ValidationIssueItem[] = result.error.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }))
    const first = issues[0]
    const prefix = first && first.field !== 'body' ? `${first.field}: ` : ''
    throw new ApiError(400, `${prefix}${first?.message || 'Invalid input'}`, {
      field: first?.field ?? 'body',
      issues,
    })
  }
  return result.data
}
