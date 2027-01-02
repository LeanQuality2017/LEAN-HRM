import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import {
  parseCourseCreateFee,
  parseCourseUpdateFee,
  parsePlacementSalary,
} from '@/lib/institute/money'
import {

  ROLES,

  ATTENDANCE_STATUSES,

  ATTENDANCE_SOURCES,

  LEAVE_STATUSES,
  MIXED_LEAVE_SANDWICH_POLICIES,

  PAYROLL_STATUS,
  PAYROLL_STATUSES,
  PAYROLL_PAYMENT_MODES,

  FULL_AND_FINAL_STATUSES,
  FULL_AND_FINAL_LINE_TYPES,
  FULL_AND_FINAL_LINE_CATEGORIES,
  FULL_AND_FINAL_REASON_MIN,

  REPORT_STATUSES,

  JOB_STATUSES,

  APP_STATUSES,

  REVIEW_STATUSES,

  STUDENT_STATUSES,

  BATCH_STATUSES,

  PAYMENT_METHODS,
  FEE_PAYMENT_METHODS,
  FEE_CATEGORIES,
  FEE_DISCOUNT_TYPES,
  FEE_GST_MODES,
  FEE_OPTIONAL_CATEGORIES,
  FEE_PAYMENT_PLANS,
  FEE_REMINDER_CHANNELS,
  FEE_REMINDER_STATUSES,
  FEE_REASON_MIN,

  PLACEMENT_STATUSES,

  COMPANY_TYPES,

} from '@/lib/constants'



// Generic helper to parse data or throw 400 ApiError

export function validateBody<T>(schema: z.ZodType<T>, data: unknown): T {

  const result = schema.safeParse(data)

  if (!result.success) {

    const issue = result.error.issues[0]

    const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''

    throw new ApiError(400, `${path}${issue?.message || 'Invalid input'}`)

  }

  return result.data

}



// Common primitive schemas

export const shortString = z.string().trim().max(120, 'Maximum 120 characters allowed')

export const nameSchema = z.string().trim().min(1, 'Name is required').max(120, 'Name cannot exceed 120 characters')

export const emailSchema = z.string().trim().email('Enter a valid email address.').max(120, 'Email cannot exceed 120 characters')

export const passwordSchema = z

  .string()

  .min(8, 'Password must be 8+ characters with at least one letter and one digit.')

  .max(256, 'Password cannot exceed 256 characters')

  .regex(/^(?=.*[a-zA-Z])(?=.*\d)/, 'Password must be 8+ characters with at least one letter and one digit.')

export const textField = z.string().trim().max(2000, 'Text field cannot exceed 2000 characters')

export const longTextField = z.string().trim().max(5000, 'Notes/description cannot exceed 5000 characters')

export const nonNegativeAmount = z.coerce.number().min(0, 'Amount cannot be negative')

export const salarySchema = z.coerce.number().min(0, 'Salary cannot be negative').max(9999999999.99, 'Salary cannot exceed 9,999,999,999.99')

export const positiveAmount = z.coerce.number().positive('Amount must be greater than 0')
export const ratingSchema = z.coerce.number().min(0, 'Rating must be at least 0').max(5, 'Rating cannot exceed 5')

const instituteMoneyInput = z.union([z.string(), z.number(), z.instanceof(Prisma.Decimal)])

function addMoneyValidationIssue(error: unknown, ctx: z.RefinementCtx): void {
  ctx.addIssue({
    code: 'custom',
    message: error instanceof Error ? error.message : 'Invalid monetary amount',
  })
}

const courseCreateFeeSchema = instituteMoneyInput
  .optional()
  .superRefine((input, ctx) => {
    try {
      parseCourseCreateFee(input)
    } catch (error) {
      addMoneyValidationIssue(error, ctx)
    }
  })
  .transform(parseCourseCreateFee)

const courseUpdateFeeSchema = instituteMoneyInput
  .optional()
  .superRefine((input, ctx) => {
    try {
      parseCourseUpdateFee(input)
    } catch (error) {
      addMoneyValidationIssue(error, ctx)
    }
  })
  .transform(parseCourseUpdateFee)

const placementSalarySchema = instituteMoneyInput
  .nullish()
  .superRefine((input, ctx) => {
    try {
      parsePlacementSalary(input)
    } catch (error) {
      addMoneyValidationIssue(error, ctx)
    }
  })
  .transform(parsePlacementSalary)


// Enums

export const roleEnum = z.enum([
  ROLES.SUPER_ADMIN,
  ROLES.COMPANY_ADMIN,
  ROLES.HR,
  ROLES.EMPLOYEE,
])



export const attendanceStatusEnum = z.enum(ATTENDANCE_STATUSES)

export const attendanceSourceEnum = z.enum(ATTENDANCE_SOURCES)

export const leaveStatusEnum = z.enum(LEAVE_STATUSES)

export const payrollStatusEnum = z.enum(PAYROLL_STATUSES)

export const reportStatusEnum = z.enum(REPORT_STATUSES)

export const jobStatusEnum = z.enum(JOB_STATUSES)

export const appStatusEnum = z.enum(APP_STATUSES)

export const reviewStatusEnum = z.enum(REVIEW_STATUSES)

export const studentStatusEnum = z.enum(STUDENT_STATUSES)

export const batchStatusEnum = z.enum(BATCH_STATUSES)

export const paymentMethodEnum = z.enum(PAYMENT_METHODS)
export const feePaymentMethodEnum = z.enum(FEE_PAYMENT_METHODS)

export const placementStatusEnum = z.enum(PLACEMENT_STATUSES)

export const companyTypeEnum = z.enum(COMPANY_TYPES)



// 1. Announcements

export {
  announcementCreateSchema,
  announcementUpdateSchema,
} from '@/lib/announcements/validation'



// 2. Applications

export const applicationCreateSchema = z.object({

  jobOpeningId: shortString.min(1, 'jobOpeningId required'),

  name: nameSchema,

  email: emailSchema,

  phone: shortString.nullish(),

  experience: z.coerce.number().min(0, 'Experience cannot be negative').nullish(),

  resumeNote: textField.nullish(),

  notes: textField.nullish(),

})



export const applicationUpdateSchema = z.object({

  status: appStatusEnum.optional(),

  notes: textField.nullish(),

})



// 3. Assessments

export const assessmentResultItemSchema = z.object({

  studentId: shortString.min(1, 'studentId required'),

  score: z.coerce.number().min(0, 'Score cannot be negative'),

  remarks: textField.nullish(),

})



export const assessmentCreateSchema = z.object({

  companyId: shortString.optional(),
  batchId: shortString.min(1, 'batchId required'),

  title: nameSchema,

  date: z.string().min(1, 'Date is required'),

  maxScore: z.coerce.number().positive('maxScore must be greater than 0').default(100),

  passingScore: z.coerce.number().min(0, 'passingScore must be non-negative').nullish(),

  results: z.array(assessmentResultItemSchema).optional(),

})



export const assessmentPatchSchema = z.object({

  results: z.array(assessmentResultItemSchema).min(1, 'results array required'),

})



// 4. Assignments

export const assignmentCreateSchema = z.object({

  employeeId: shortString.min(1, 'employeeId required'),

  companyId: shortString.min(1, 'companyId required'),

  isPrimary: z.boolean().optional(),

  designation: shortString.optional(),

})



export const assignmentUpdateSchema = z.object({

  id: shortString.optional(),

  employeeId: shortString.optional(),

  companyId: shortString.optional(),

  isPrimary: z.boolean().optional(),

  designation: shortString.optional(),

})



// 5. Attendance

export const attendancePatchSchema = z.object({

  status: attendanceStatusEnum.optional(),

  source: attendanceSourceEnum.optional(),

  checkIn: z.string().nullish(),

  checkOut: z.string().nullish(),

  note: textField.nullish(),

})



// 6. Auth change-password

export const changePasswordSchema = z.object({

  currentPassword: z.string().min(1, 'currentPassword required').max(256),

  newPassword: passwordSchema,

})



// 7. Batches

export const batchCreateSchema = z.object({

  companyId: shortString.optional(),
  courseId: shortString.min(1, 'courseId required'),

  name: nameSchema,

  startDate: z.string().min(1, 'startDate required'),

  endDate: z.string().nullish(),

  capacity: z.coerce.number().int().positive('Capacity must be positive').default(30),

  status: batchStatusEnum.optional(),

})



export const batchUpdateSchema = z.object({

  name: shortString.optional(),

  startDate: z.string().optional(),

  endDate: z.string().nullish(),

  capacity: z.coerce.number().int().positive('Capacity must be positive').optional(),

  status: batchStatusEnum.optional(),

})



// 8. Companies

export const companyDeleteSchema = z.object({

  email: emailSchema,

  password: z.string().min(1, 'Password is required'),

  confirmName: z.string().min(1, 'Confirmation company name is required'),

})



// 9. Courses

export const courseCreateSchema = z.object({

  companyId: shortString.optional(),
  name: nameSchema,

  code: shortString.min(1, 'code required'),

  description: textField.nullish(),

  durationWeeks: z.coerce.number().int().positive('durationWeeks must be at least 1').default(8),

  fee: courseCreateFeeSchema,
})



export const courseUpdateSchema = z.object({

  name: shortString.optional(),

  code: shortString.optional(),

  description: textField.nullish(),

  durationWeeks: z.coerce.number().int().positive('durationWeeks must be at least 1').optional(),

  fee: courseUpdateFeeSchema,
})



// 10. Employees

export const employeeCreateSchema = z.object({

  name: nameSchema,

  email: emailSchema,

  companyId: shortString.min(1, 'companyId required'),

  employeeCode: shortString.min(1, 'employeeCode required'),

  role: roleEnum.optional(),

  phone: shortString.nullish(),

  designation: shortString.min(1, 'Designation is required.'),

  baseSalary: salarySchema.optional(),

  joinedAt: z.string().nullish(),

  managerId: shortString.nullish(),

  companyIds: z.array(shortString).optional(),

  administeredCompanyIds: z.array(shortString).optional(),

})



export const employeeUpdateSchema = z.object({

  name: nameSchema.optional(),

  phone: shortString.nullish(),

  designation: shortString.min(1, 'Designation is required.').optional(),

  baseSalary: salarySchema.optional(),

  managerId: shortString.nullish(),

  isActive: z.boolean().optional(),

  status: shortString.optional(),

  password: z.never({ message: 'Password cannot be modified via employee update. Use the dedicated password reset endpoint.' }).optional(),

  role: roleEnum.optional(),

  companyIds: z.array(shortString).optional(),

  administeredCompanyIds: z.array(shortString).optional(),

  effectiveDate: z.string().trim().optional(),

  reason: z.string().trim().optional(),

})



// 11. Enroll

export const enrollCreateSchema = z.object({

  studentId: shortString.min(1, 'studentId required'),

  batchId: shortString.min(1, 'batchId required'),

})



// 12. Fees
const feeAmountInput = z.union([z.string(), z.number()])

export const feeCreateSchema = z.object({
  companyId: shortString.optional(),
  studentId: shortString.min(1, 'studentId required'),
  courseId: shortString.min(1, 'courseId required'),
  feeAccountId: shortString.optional(),
  category: z.enum(FEE_CATEGORIES).default('COURSE'),
  amount: feeAmountInput,
  method: feePaymentMethodEnum.default('CASH'),
  note: textField.nullish(),
  reference: shortString.nullish(),
  chequeNo: shortString.nullish(),
  chequeBank: shortString.nullish(),
  chequeDate: z.string().trim().min(1).nullish(),
  paidAt: z.string().trim().min(1).nullish(),
  idempotencyKey: z.string().trim().uuid().optional(),
})

export const feeAccountConfigureSchema = z.object({
  courseId: shortString.min(1, 'courseId required'),
  baseFee: feeAmountInput,
  discountType: z.enum(FEE_DISCOUNT_TYPES).nullish(),
  discountValue: feeAmountInput.optional(),
  discountReason: z.string().trim().max(500).nullish(),
  gstMode: z.enum(FEE_GST_MODES).default('NONE'),
  gstRate: feeAmountInput.optional(),
  paymentPlan: z.enum(FEE_PAYMENT_PLANS).default('FULL'),
  remarks: z.string().trim().max(1000).nullish(),
})

export const feeChargeCreateSchema = z.object({
  category: z.enum(FEE_OPTIONAL_CATEGORIES),
  label: z.string().trim().min(1, 'Charge label is required').max(120),
  amount: feeAmountInput,
  gstMode: z.enum(FEE_GST_MODES).default('NONE'),
  gstRate: feeAmountInput.optional(),
  note: z.string().trim().max(500).nullish(),
})

export const feeChargeVoidSchema = z.object({
  chargeId: shortString.min(1, 'chargeId required'),
  reason: z.string().trim().min(FEE_REASON_MIN, `Reason must be at least ${FEE_REASON_MIN} characters`).max(1000),
})

export const feeInstallmentItemSchema = z.object({
  label: z.string().trim().max(120).nullish(),
  amount: feeAmountInput,
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dueDate must be YYYY-MM-DD'),
  note: z.string().trim().max(500).nullish(),
})

export const feeInstallmentsSetSchema = z.object({
  installments: z.array(feeInstallmentItemSchema).min(1, 'At least one installment is required').max(60),
})

export const feeInstallmentRescheduleSchema = z.object({
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dueDate must be YYYY-MM-DD'),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters').max(500),
})

export const feeAccountSettleSchema = z.object({
  reason: z.string().trim().min(FEE_REASON_MIN, `Reason must be at least ${FEE_REASON_MIN} characters`).max(2000),
  remarks: z.string().trim().max(1000).nullish(),
})

export const feeReminderCreateSchema = z.object({
  feeAccountId: shortString.nullish(),
  installmentId: shortString.nullish(),
  channel: z.enum(FEE_REMINDER_CHANNELS).default('INTERNAL'),
  followUpDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'followUpDate must be YYYY-MM-DD'),
  message: z.string().trim().min(3, 'Message is required').max(2000),
})

export const feeReminderUpdateSchema = z.object({
  status: z.enum(FEE_REMINDER_STATUSES),
  followUpDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  message: z.string().trim().min(3).max(2000).optional(),
})

export const feeUpdateSchema = z
  .object({
    note: textField.nullish(),
  })
  .strict()

export const feeRefundSchema = z.object({
  companyId: shortString.optional(),
  paymentId: shortString.min(1, 'paymentId required'),
  amount: feeAmountInput,
  method: feePaymentMethodEnum.default('CASH'),
  note: textField.nullish(),
  reference: shortString.nullish(),
  chequeNo: shortString.nullish(),
  chequeBank: shortString.nullish(),
  chequeDate: z.string().trim().min(1).nullish(),
  paidAt: z.string().trim().min(1).nullish(),
  reason: z.string().trim().min(FEE_REASON_MIN, `Reason must be at least ${FEE_REASON_MIN} characters`).max(2000),
  idempotencyKey: z.string().trim().uuid().optional(),
})

export const feeVoidSchema = z.object({
  reason: z.string().trim().min(FEE_REASON_MIN, `Reason must be at least ${FEE_REASON_MIN} characters`).max(2000),
})

export const feeChequeActionSchema = z.object({
  action: z.enum(['CLEAR', 'BOUNCE']),
  reason: z.string().trim().max(2000).optional(),
})



// 13. Jobs

export const jobCreateSchema = z.object({

  companyId: shortString.min(1, 'companyId required'),

  title: nameSchema,

  department: shortString.nullish(),

  description: longTextField.nullish(),

  openings: z.coerce.number().int().positive('openings must be positive').default(1),

  status: jobStatusEnum.optional(),

})



export const jobUpdateSchema = z.object({

  title: shortString.optional(),

  department: shortString.nullish(),

  description: longTextField.nullish(),

  openings: z.coerce.number().int().positive('openings must be positive').optional(),

  status: jobStatusEnum.optional(),

})



// 14. KPIs

export const kpiCreateSchema = z.object({

  employeeId: shortString.min(1, 'employeeId required'),

  title: nameSchema,

  target: nonNegativeAmount,

  achieved: nonNegativeAmount.optional(),

  unit: shortString.optional(),

  period: shortString.min(1, 'period required'),

})



export const kpiUpdateSchema = z.object({

  achieved: nonNegativeAmount.optional(),

  target: nonNegativeAmount.optional(),

  title: shortString.optional(),

  period: shortString.optional(),

})



// 15. Leaves

export const leaveCreateSchema = z.object({

  leaveTypeId: shortString.min(1, 'leaveTypeId required'),

  startDate: z.string().min(1, 'startDate required'),

  endDate: z.string().min(1, 'endDate required'),

  reason: z.string().trim().min(1, 'reason required').max(2000, 'reason cannot exceed 2000 characters'),

  employeeId: shortString.optional(),

  comment: textField.nullish(),

})



export const leavePatchSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED', 'CANCELLED']),
  comment: textField.nullish(),
  reason: textField.nullish(),
  confirmRevisedDeduction: z.boolean().optional(),
  expectedBreakdownHash: z.string().trim().max(64).optional(),
})

// 16. Notifications

export const notificationPatchSchema = z.object({

  id: shortString.optional(),

  all: z.boolean().optional(),

})



// 17. Payroll

export const payrollCreateSchema = z.object({

  companyId: shortString.optional(),

  month: z.coerce.number().int().min(1, 'month must be between 1 and 12').max(12, 'month must be between 1 and 12'),

  year: z.coerce.number().int().min(2000, 'year must be >= 2000').max(2100, 'year must be <= 2100'),
})

export const payrollAdjustmentCreateSchema = z
  .object({
    companyId: z.string().trim().min(1, 'companyId is required'),
    employeeId: z.string().trim().min(1, 'employeeId is required'),
    type: z.enum(['ADDITION', 'DEDUCTION'], { message: 'type must be ADDITION or DEDUCTION' }),
    amount: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).trim())
      .refine((v) => /^\d+(\.\d{1,2})?$/.test(v), 'Amount must be a positive number with up to 2 decimal places')
      .superRefine((v, ctx) => {
        if (!/^\d+(?:\.\d{1,2})?$/.test(v)) return
        const amount = new Prisma.Decimal(v)
        if (!amount.gt(0)) ctx.addIssue({ code: 'custom', message: 'Amount must be greater than 0' })
        if (amount.gt('9999999999.99')) ctx.addIssue({ code: 'custom', message: 'Amount cannot exceed 9999999999.99' })
      }),
    reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(500, 'Reason cannot exceed 500 characters'),
  })
  .strict()



export const payrollUpdateSchema = z
  .object({

    status: payrollStatusEnum.optional(),

    basic: nonNegativeAmount.optional(),

    allowances: nonNegativeAmount.optional(),

    deductions: nonNegativeAmount.optional(),

    gross: nonNegativeAmount.optional(),

    net: nonNegativeAmount.optional(),

    email: emailSchema.optional(),

    paymentMode: z.enum(PAYROLL_PAYMENT_MODES).optional(),

    paymentReference: z.string().trim().min(1).max(120).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.status === PAYROLL_STATUS.PAID) {
      if (!data.paymentMode) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['paymentMode'],
          message: 'Payment mode is required when marking payroll as PAID',
        })
      }
      if (!data.paymentReference) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['paymentReference'],
          message: 'Payment reference (UTR / cheque / voucher) is required when marking payroll as PAID',
        })
      }
    }
  })

// Full & final settlement (manual components are SUPER_ADMIN-only and always
// carry an explicit direction plus a mandatory reason).
const fullAndFinalMoneyInput = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine(
    (v) => /^\d+(\.\d{1,2})?$/.test(v),
    'Amount must be a positive number with up to 2 decimal places'
  )
  .refine((v) => {
    try {
      return new Prisma.Decimal(v).gt(0)
    } catch {
      return false
    }
  }, 'Amount must be greater than 0')
  .refine((v) => {
    try {
      return new Prisma.Decimal(v).lte(new Prisma.Decimal('999999999999.99'))
    } catch {
      return false
    }
  }, 'Amount cannot exceed 999,999,999,999.99')
  .transform((v) => new Prisma.Decimal(v))

const fullAndFinalExitDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'exitDate must be in YYYY-MM-DD format')
  .refine((v) => {
    const [year, month, day] = v.split('-').map(Number)
    const parsed = new Date(Date.UTC(year, month - 1, day))
    return (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    )
  }, 'exitDate is not a valid calendar date')

export const fullAndFinalCaseCreateSchema = z
  .object({
    employeeId: z.string().trim().min(1, 'employeeId is required'),
    companyId: z.string().trim().min(1).optional(),
    exitDate: fullAndFinalExitDate,
  })
  .strict()

export const fullAndFinalLineItemCreateSchema = z
  .object({
    type: z.enum([...FULL_AND_FINAL_LINE_TYPES], {
      message: 'type must be ADDITION or DEDUCTION',
    }),
    category: z.enum([...FULL_AND_FINAL_LINE_CATEGORIES], {
      message: 'category is not a valid settlement component',
    }),
    label: z
      .string()
      .trim()
      .min(3, 'label must be at least 3 characters')
      .max(120, 'label cannot exceed 120 characters'),
    amount: fullAndFinalMoneyInput,
    reason: z
      .string()
      .trim()
      .min(
        FULL_AND_FINAL_REASON_MIN,
        `Reason must be at least ${FULL_AND_FINAL_REASON_MIN} characters`
      )
      .max(1000, 'Reason cannot exceed 1000 characters'),
  })
  .strict()

export const fullAndFinalOverlapReviewSchema = z
  .object({
    note: z
      .string()
      .trim()
      .min(
        FULL_AND_FINAL_REASON_MIN,
        `Review note must be at least ${FULL_AND_FINAL_REASON_MIN} characters`
      )
      .max(1000, 'Review note cannot exceed 1000 characters'),
  })
  .strict()

export const fullAndFinalStatusUpdateSchema = z
  .object({
    status: z.enum([...FULL_AND_FINAL_STATUSES], {
      message: 'status is not a valid settlement status',
    }),
    email: z.string().trim().optional(),
    password: z.string().optional(),
    paymentNote: z.string().trim().max(1000, 'Payment note cannot exceed 1000 characters').optional(),
  })
  .strict()

// 18. Placements

export const placementCreateSchema = z.object({

  companyId: shortString.optional(),
  studentId: shortString.min(1, 'studentId required'),

  companyName: nameSchema,

  role: shortString.min(1, 'role required'),

  salary: placementSalarySchema.transform((salary) => salary ?? null),
  placedAt: z.string().nullish(),

  status: placementStatusEnum.optional(),
  actualJoiningDate: z.string().nullish(),
  confirmedBy: shortString.nullish(),

})



export const placementUpdateSchema = z.object({

  companyName: shortString.optional(),

  role: shortString.optional(),

  salary: placementSalarySchema,
  placedAt: z.string().nullish(),

  status: placementStatusEnum.optional(),
  actualJoiningDate: z.string().nullish(),
  confirmedBy: shortString.nullish(),

})



// 19. Profile

export const profileUpdateSchema = z
  .object({
    name: shortString.optional(),
    phone: shortString.nullish(),
  })
  .strict()



// 20. Reviews

export const reviewsGetQuerySchema = z.object({

  employeeId: shortString.optional(),

})



export const reviewCreateSchema = z.object({

  employeeId: shortString.min(1, 'employeeId required'),

  period: shortString.min(1, 'period required'),

  goals: z.string().trim().min(1, 'goals required').max(2000, 'goals cannot exceed 2000 characters'),

})



export const reviewUpdateSchema = z.object({

  rating: ratingSchema.nullish(),

  comments: textField.nullish(),

  goals: textField.nullish(),

})



// 21. Students

export {
  studentCodeSchema,
  studentCreateSchema,
  studentUpdateSchema,
} from '@/lib/institute/student-validation'



// 22. Users

// Provisioning links login credentials to an EXISTING employee profile.
// It never creates an Employee and never accepts identity fields, so a login
// account and an employee profile stay separate concerns.
export const userCreateSchema = z.object({

  employeeId: shortString.min(1, 'employeeId required'),

  password: passwordSchema,

  role: roleEnum.optional(),

  administeredCompanyIds: z.array(shortString).optional(),

})



export const userResetPasswordSchema = z.object({

  userId: shortString.min(1, 'userId required'),

  newPassword: passwordSchema,

  currentPassword: z.string().max(256).optional(),

})

export const superAdminPasswordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters with at least one letter and one digit.')
  .max(256, 'Password cannot exceed 256 characters')
  .regex(/^(?=.*[a-zA-Z])(?=.*\d)/, 'Password must be at least 12 characters with at least one letter and one digit.')

export const superAdminCreateSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    initialPassword: superAdminPasswordSchema,
    currentPassword: z.string().min(1, 'Current password is required').max(256),
  })
  .strict()

export const userStatusUpdateSchema = z
  .object({
    isActive: z.boolean(),
    currentPassword: z.string().min(1, 'Current password is required').max(256),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()



// 23. Work reports

export const workReportCreateSchema = z.object({

  tasks: z.string().trim().min(1, 'tasks required').max(2000, 'tasks cannot exceed 2000 characters'),

  hoursWorked: z.coerce.number().min(0, 'hoursWorked cannot be negative').max(24, 'hoursWorked cannot exceed 24').default(8),

  date: z.string().min(1, 'date required'),

  blockers: textField.nullish(),

})



export const workReportReviewSchema = z.object({

  comment: z.string().trim().min(1, 'comment required').max(2000, 'comment cannot exceed 2000 characters'),

})



// 24. Biometric Attendance Sync

export const biometricPunchItemSchema = z

  .object({

    employeeCode: z.string().trim().min(1, 'employeeCode is required').max(120),

    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be in YYYY-MM-DD format'),

    checkIn: z.string().nullish(),

    checkOut: z.string().nullish(),

    companyId: shortString.nullish(),

  })

  .strip()



export const biometricSyncSchema = z.object({

  punches: z

    .array(biometricPunchItemSchema)

    .max(500, 'Batch size exceeds maximum limit of 500 punches'),

})



// 25. Export Query

export const EXPORT_TYPES = ['attendance', 'payroll', 'students', 'fees'] as const

export type ExportType = (typeof EXPORT_TYPES)[number]



export const exportQuerySchema = z.object({

  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'from must be YYYY-MM-DD').optional(),

  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'to must be YYYY-MM-DD').optional(),

})



export function formatCsvCell(val: unknown): string {

  if (val === null || val === undefined) return ''

  let str = String(val)



  // Legit numeric values (numbers or pure numeric strings like -42 or -42.50) must not be mangled

  const isPureNumber =

    (typeof val === 'number' && Number.isFinite(val)) ||

    /^-?\d+(\.\d+)?$/.test(str.trim())



  if (!isPureNumber) {

    // FORMULA INJECTION GUARD: check against str.trimStart(), and treat leading quotes/whitespace followed by =, +, -, @, \t, \r as dangerous

    const trimmed = str.trimStart()

    if (/^[=+\-@\t\r]/.test(str) || /^[=+\-@\t\r]/.test(trimmed) || /^[\s"']+[=+\-@]/.test(str)) {

      str = `'${str}`

    }

  }



  // Standard CSV escaping: wrap in quotes if contains comma, quote, or newline; double inner quotes

  if (/[",\n\r]/.test(str)) {

    return `"${str.replace(/"/g, '""')}"`

  }

  return str

}



// 26. Auth Self-Service Password Reset

export const forgotPasswordSchema = z.object({

  email: emailSchema,

})



export const resetPasswordSchema = z.object({

  token: z.string().trim().min(1, 'Reset token is required'),

  newPassword: passwordSchema,

})


// 27. Shifts
export const timeFormatRegex = /^([01]\d|2[0-3]):[0-5]\d$/

export const shiftCreateSchema = z
  .object({
    companyId: shortString.min(1, 'companyId required'),
    name: nameSchema,
    startTime: z.string().regex(timeFormatRegex, 'startTime must be in HH:mm format (e.g. 09:30)'),
    endTime: z.string().regex(timeFormatRegex, 'endTime must be in HH:mm format (e.g. 18:30)'),
    breakMinutes: z.coerce.number().int().min(0, 'breakMinutes cannot be negative').default(60),
    graceMinutes: z.coerce.number().int().min(0, 'graceMinutes cannot be negative').default(15),
    isDefault: z.boolean().default(false),
    weekoffMultiplier: z.coerce.number().min(1).max(10).optional(),
  })
  .refine((data) => data.startTime !== data.endTime, {
    message: 'endTime cannot be equal to startTime',
    path: ['endTime'],
  })

export const shiftUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    startTime: z.string().regex(timeFormatRegex, 'startTime must be in HH:mm format (e.g. 09:30)').optional(),
    endTime: z.string().regex(timeFormatRegex, 'endTime must be in HH:mm format (e.g. 18:30)').optional(),
    breakMinutes: z.coerce.number().int().min(0, 'breakMinutes cannot be negative').optional(),
    graceMinutes: z.coerce.number().int().min(0, 'graceMinutes cannot be negative').optional(),
    isDefault: z.boolean().optional(),
    weekoffMultiplier: z.coerce.number().min(1).max(10).optional(),
  })
  .refine(
    (data) => {
      if (data.startTime && data.endTime) {
        return data.startTime !== data.endTime
      }
      return true
    },
    {
      message: 'endTime cannot be equal to startTime',
      path: ['endTime'],
    }
  )

// 28. Holidays
export const holidayCreateSchema = z.object({
  companyId: shortString.min(1, 'companyId required'),
  date: z.string().min(1, 'date required').refine((val) => !isNaN(Date.parse(val)), {
    message: 'Valid date required (e.g. YYYY-MM-DD)',
  }),
  name: nameSchema,
  isOptional: z.boolean().default(false),
  // L01: explicit acknowledgement when the new holiday falls inside an existing leave.
  acknowledgeAffected: z.boolean().optional(),
})

export const holidayUpdateSchema = z.object({
  date: z
    .string()
    .min(1, 'date required')
    .refine((val) => !isNaN(Date.parse(val)), {
      message: 'Valid date required (e.g. YYYY-MM-DD)',
    })
    .optional(),
  name: nameSchema.optional(),
  isOptional: z.boolean().optional(),
  // L01: explicit acknowledgement when the change affects an existing leave.
  acknowledgeAffected: z.boolean().optional(),
})

// 28b. Week-off policy (Company.weeklyOffDays)
export const companyWeekOffUpdateSchema = z.object({
  companyId: shortString.min(1, 'companyId required'),
  weeklyOffDays: z
    .array(z.number().int().min(0).max(6))
    .min(1, 'Select at least one weekly off day')
    .max(6, 'At least one working day per week is required')
    .refine((d) => new Set(d).size === d.length, {
      message: 'Duplicate weekday values are not allowed',
    }),
})

// 28c. L01 - Monthly Saturday working-calendar configuration (SUPER_ADMIN only)
export const saturdayConfigurationSchema = z.object({
  companyId: shortString.min(1, 'companyId required'),
  month: z.coerce.number().int().min(1, 'month must be between 1 and 12').max(12, 'month must be between 1 and 12'),
  year: z.coerce.number().int().min(2000, 'year must be >= 2000').max(2100, 'year must be <= 2100'),
  entries: z
    .array(
      z.object({
        date: z
          .string()
          .min(1, 'date required')
          .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must use YYYY-MM-DD'),
        type: z.enum(['WORKING_DAY', 'HOLIDAY', 'RESET']),
        description: z.string().trim().max(200, 'description cannot exceed 200 characters').optional(),
      })
    )
    .max(40, 'Too many Saturday entries in one request'),
  acknowledgeAffected: z.boolean().optional(),
})

// 28d. L01 - Leave type configuration (annual entitlement + company applicability)
export const leaveTypeCreateSchema = z.object({
  companyId: shortString.min(1, 'companyId required'),
  name: nameSchema,
  daysPerYear: z.coerce.number().int().min(0, 'daysPerYear cannot be negative').max(366, 'daysPerYear must be <= 366'),
  isUnpaid: z.boolean().optional(),
  isCarryForwardEligible: z.boolean().optional(),
  isEncashable: z.boolean().optional(),
})

export const leaveTypeUpdateSchema = z.object({
  name: nameSchema.optional(),
  daysPerYear: z.coerce.number().int().min(0, 'daysPerYear cannot be negative').max(366, 'daysPerYear must be <= 366').optional(),
  isUnpaid: z.boolean().optional(),
  isActive: z.boolean().optional(),
  isCarryForwardEligible: z.boolean().optional(),
  isEncashable: z.boolean().optional(),
})

export const leaveCancelRequestSchema = z.object({
  reason: z.string().trim().min(3, 'Cancellation reason must be at least 3 characters').max(500, 'Reason cannot exceed 500 characters'),
})

export const leaveCancelReviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  comment: textField.nullish(),
})

export const leaveCarryForwardRunSchema = z.object({
  companyId: shortString.min(1, 'companyId required'),
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  dryRun: z.boolean().optional(),
})

export const leaveEncashmentCreateSchema = z.object({
  leaveTypeId: shortString.min(1, 'leaveTypeId required'),
  days: z.coerce.number().positive('days must be greater than 0').max(366, 'days must be <= 366'),
  reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(500, 'Reason cannot exceed 500 characters'),
  employeeId: shortString.optional(),
})

export const leaveEncashmentReviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  comment: textField.nullish(),
})

export const mixedLeavePolicySchema = z.object({
  companyId: shortString.min(1, 'companyId required'),
  mixedLeaveSandwichPolicy: z.enum(MIXED_LEAVE_SANDWICH_POLICIES),
})

// 28e. L01 - Leave application preview
export const leavePreviewSchema = z.object({
  leaveTypeId: shortString.min(1, 'leaveTypeId required'),
  startDate: z
    .string()
    .min(1, 'startDate required')
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'startDate must use YYYY-MM-DD'),
  endDate: z
    .string()
    .min(1, 'endDate required')
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'endDate must use YYYY-MM-DD'),
  employeeId: shortString.optional(),
})

// 29. Attendance Regularisation
export const regularisationSubmitSchema = z
  .object({
    companyId: shortString.nullish(),
    workDate: z.string().optional(),
    date: z.string().optional(),
    intendedCheckIn: z.string().nullish(),
    intendedCheckOut: z.string().nullish(),
    requestedCheckIn: z.string().nullish(),
    requestedCheckOut: z.string().nullish(),
    reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(1000, 'Reason cannot exceed 1000 characters'),
    requestedStatus: z.enum(['PRESENT', 'HALF_DAY', 'WFH', 'ABSENT']).default('PRESENT'),
  })
  .refine((data) => !!(data.workDate || data.date), {
    message: 'workDate is required',
    path: ['workDate'],
  })

export const regularisationReviewSchema = z
  .object({
    action: z.enum(['APPROVE', 'REJECT']).optional(),
    status: z.enum(['APPROVED', 'REJECTED']).optional(),
    reviewComment: z.string().trim().max(1000).nullish(),
  })
  .refine((data) => !!(data.action || data.status), {
    message: 'action or status (APPROVE/REJECT or APPROVED/REJECTED) is required',
    path: ['action'],
  })

export const shiftBulkAssignSchema = z.object({
  shiftId: shortString.min(1, 'shiftId required'),
  employeeIds: z
    .array(shortString.min(1))
    .min(1, 'Select at least one employee')
    .max(200, 'Cannot assign more than 200 employees at once'),
  effectiveFrom: z
    .string()
    .min(1, 'effectiveFrom required')
    .refine((val) => !isNaN(Date.parse(val)), {
      message: 'Valid effectiveFrom date required (e.g. YYYY-MM-DD)',
    }),
  replaceOpenAssignment: z.boolean().default(true),
})

// 30. Leave Accrual Runner
export const leaveAccrualRunSchema = z
  .object({
    companyId: z.string().trim().min(1),
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
    dryRun: z.boolean().optional(),
  })
  .strict()
