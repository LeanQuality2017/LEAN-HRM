import { Prisma } from '@prisma/client'
import { FEE_KIND, FEE_STATUS, todayISO } from '@/lib/constants'
import {
  allocatePaymentsToInstallments,
  computeAccountBalance,
  computeAccountTotalPayable,
  toDateKey,
  type InstallmentInputRow,
} from '@/lib/institute/fee-calculations'
import { netConfirmedFromRows, serializeFeePayment } from '@/lib/institute/fee-ledger'
import { add, serializeMoney, toDecimal, ZERO } from '@/lib/shared/money'

export interface StudentFeePaymentInput {
  id: string
  courseId: string | null
  feeAccountId?: string | null
  category?: string
  kind: string
  status: string
  amount: Prisma.Decimal | string | number
  method: string
  invoiceNo: string
  referenceDisplay: string | null
  chequeNo: string | null
  chequeBank: string | null
  chequeDate: Date | string | null
  refundOfId: string | null
  reason: string | null
  note: string | null
  paidAt: Date | string
  clearedAt: Date | string | null
  bouncedAt: Date | string | null
  voidedAt: Date | string | null
  voidReason: string | null
  course?: {
    id: string
    code: string
    name: string
    fee: Prisma.Decimal | string | number
  } | null
  receivedBy?: { name: string } | null
}

export interface StudentFeeEnrollmentInput {
  id: string
  status: string
  batch: {
    id: string
    name: string
    course: {
      id: string
      code: string
      name: string
      fee: Prisma.Decimal | string | number
    }
  }
}

export interface StudentFeeChargeInput {
  id: string
  category: string
  label: string
  amount: Prisma.Decimal | string | number
  gstMode: string
  gstRate: Prisma.Decimal | string | number
  gstAmount: Prisma.Decimal | string | number
  totalAmount: Prisma.Decimal | string | number
  note: string | null
  isVoided: boolean
  voidedAt: Date | string | null
  voidReason: string | null
  createdAt: Date | string
}

export interface StudentFeeAccountInput {
  id: string
  courseId: string
  baseFee: Prisma.Decimal | string | number
  discountType: string | null
  discountValue: Prisma.Decimal | string | number
  discountAmount: Prisma.Decimal | string | number
  discountReason: string | null
  taxableAmount: Prisma.Decimal | string | number
  gstMode: string
  gstRate: Prisma.Decimal | string | number
  gstAmount: Prisma.Decimal | string | number
  netAgreedFee: Prisma.Decimal | string | number
  paymentPlan: string
  status: string
  settledAt: Date | string | null
  settlementWaivedAmount: Prisma.Decimal | string | number | null
  settlementReason: string | null
  remarks: string | null
  course: { id: string; code: string; name: string; fee: Prisma.Decimal | string | number }
  charges: ReadonlyArray<StudentFeeChargeInput>
  installments: ReadonlyArray<InstallmentInputRow>
}

export interface StudentFeeReminderInput {
  id: string
  feeAccountId: string | null
  installmentId: string | null
  channel: string
  followUpDate: Date | string
  message: string
  status: string
  completedAt: Date | string | null
  createdAt: Date | string
  createdBy?: { name: string } | null
}

export interface StudentFeeLedgerRow {
  id: string
  feeAccountId: string | null
  category: string
  receiptNo: string
  invoiceNo: string
  kind: string
  status: string
  amount: string
  method: string
  referenceDisplay: string | null
  chequeNo: string | null
  chequeBank: string | null
  chequeDate: string | null
  refundOfId: string | null
  reason: string | null
  note: string | null
  paidAt: string
  clearedAt: string | null
  bouncedAt: string | null
  voidedAt: string | null
  voidReason: string | null
  course: {
    id: string
    code: string
    name: string
    listFee: string
  } | null
  receivedByName: string | null
}

export interface StudentFeeAccountView {
  id: string
  courseId: string
  course: { id: string; code: string; name: string; listFee: string }
  baseFee: string
  discountType: string | null
  discountValue: string
  discountAmount: string
  discountReason: string | null
  taxableAmount: string
  gstMode: string
  gstRate: string
  gstAmount: string
  netAgreedFee: string
  activeChargesTotal: string
  totalPayable: string
  confirmedPaid: string
  pendingCheques: string
  settlementWaivedAmount: string | null
  settlementReason: string | null
  settledAt: string | null
  outstanding: string
  totalOverdue: string
  overdueCount: number
  paymentPlan: string
  status: string
  remarks: string | null
  charges: Array<{
    id: string
    category: string
    label: string
    amount: string
    gstMode: string
    gstRate: string
    gstAmount: string
    totalAmount: string
    note: string | null
    isVoided: boolean
    voidedAt: string | null
    voidReason: string | null
    createdAt: string
  }>
  installments: Array<{
    id: string
    sequenceNo: number
    label: string | null
    amount: string
    paidAmount: string
    remainingAmount: string
    dueDate: string
    originalDueDate: string
    status: string
    isOverdue: boolean
    rescheduleHistory: unknown
    note: string | null
  }>
}

export interface StudentFeeReminderView {
  id: string
  feeAccountId: string | null
  installmentId: string | null
  channel: string
  followUpDate: string
  message: string
  status: string
  completedAt: string | null
  createdAt: string
  createdByName: string | null
}

export interface StudentEnrolledCourseFeeRef {
  courseId: string
  code: string
  name: string
  listFee: string
  batchNames: string[]
}

export interface StudentFeesSummary {
  totalAgreedFee: string | null
  totalAgreedFeeAvailable: boolean
  amountPaid: string
  outstanding: string | null
  outstandingAvailable: boolean
  totalOverdue: string
  overdueCount: number
  pendingChequeAmount: string
  confirmedPaymentCount: number
  confirmedRefundCount: number
  pendingChequeCount: number
  bouncedCount: number
  voidCount: number
  enrolledCourses: StudentEnrolledCourseFeeRef[]
}

export interface StudentFeesResponseData {
  studentId: string
  timeZone: string
  summary: StudentFeesSummary
  feeAccounts: StudentFeeAccountView[]
  reminders: StudentFeeReminderView[]
  payments: StudentFeeLedgerRow[]
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function buildStudentFeesResponse(params: {
  studentId: string
  timeZone?: string
  payments: ReadonlyArray<StudentFeePaymentInput>
  enrollments: ReadonlyArray<StudentFeeEnrollmentInput>
  feeAccounts?: ReadonlyArray<StudentFeeAccountInput>
  reminders?: ReadonlyArray<StudentFeeReminderInput>
  todayKey?: string
}): StudentFeesResponseData {
  const {
    studentId,
    timeZone = 'Asia/Kolkata',
    payments,
    enrollments,
    feeAccounts = [],
    reminders = [],
  } = params
  const todayKey = params.todayKey ?? todayISO(timeZone)

  const amountPaid = serializeMoney(netConfirmedFromRows([...payments]))

  let pendingCheque = ZERO
  let confirmedPaymentCount = 0
  let confirmedRefundCount = 0
  let pendingChequeCount = 0
  let bouncedCount = 0
  let voidCount = 0

  const confirmedByCourse = new Map<string, Prisma.Decimal>()
  const pendingByCourse = new Map<string, Prisma.Decimal>()

  for (const row of payments) {
    const amt = toDecimal(row.amount)
    if (row.status === FEE_STATUS.CONFIRMED) {
      if (row.kind === FEE_KIND.PAYMENT) {
        confirmedPaymentCount++
        if (row.courseId) {
          confirmedByCourse.set(row.courseId, add(confirmedByCourse.get(row.courseId) ?? ZERO, amt))
        }
      } else if (row.kind === FEE_KIND.REFUND) {
        confirmedRefundCount++
        if (row.courseId) {
          confirmedByCourse.set(row.courseId, add(confirmedByCourse.get(row.courseId) ?? ZERO, amt.neg()))
        }
      }
    } else if (row.status === FEE_STATUS.PENDING && row.kind === FEE_KIND.PAYMENT) {
      pendingChequeCount++
      pendingCheque = add(pendingCheque, amt)
      if (row.courseId) {
        pendingByCourse.set(row.courseId, add(pendingByCourse.get(row.courseId) ?? ZERO, amt))
      }
    } else if (row.status === FEE_STATUS.BOUNCED) {
      bouncedCount++
    } else if (row.status === FEE_STATUS.VOID) {
      voidCount++
    }
  }

  let totalAgreedSum = ZERO
  let totalOutstandingSum = ZERO
  let totalOverdueSum = ZERO
  let totalOverdueCount = 0

  const accountViews: StudentFeeAccountView[] = feeAccounts.map((acc) => {
    const confirmedPaid = confirmedByCourse.get(acc.courseId) ?? ZERO
    const pendingForCourse = pendingByCourse.get(acc.courseId) ?? ZERO

    let activeChargesTotal = ZERO
    for (const ch of acc.charges) {
      if (!ch.isVoided) {
        activeChargesTotal = add(activeChargesTotal, toDecimal(ch.totalAmount))
      }
    }

    const totalPayable = computeAccountTotalPayable(acc.netAgreedFee, acc.charges)
    const balance = computeAccountBalance({
      totalPayable,
      confirmedPaid,
      settlementWaived: acc.settlementWaivedAmount,
      status: acc.status,
    })

    const alloc = allocatePaymentsToInstallments({
      installments: acc.installments,
      confirmedPaid,
      todayKey,
      accountSettled: acc.status === 'SETTLED',
    })

    totalAgreedSum = add(totalAgreedSum, totalPayable)
    totalOutstandingSum = add(totalOutstandingSum, balance.outstanding)
    totalOverdueSum = add(totalOverdueSum, alloc.totalOverdue)
    totalOverdueCount += alloc.overdueCount

    return {
      id: acc.id,
      courseId: acc.courseId,
      course: {
        id: acc.course.id,
        code: acc.course.code,
        name: acc.course.name,
        listFee: serializeMoney(acc.course.fee),
      },
      baseFee: serializeMoney(acc.baseFee),
      discountType: acc.discountType,
      discountValue: serializeMoney(acc.discountValue),
      discountAmount: serializeMoney(acc.discountAmount),
      discountReason: acc.discountReason,
      taxableAmount: serializeMoney(acc.taxableAmount),
      gstMode: acc.gstMode,
      gstRate: serializeMoney(acc.gstRate),
      gstAmount: serializeMoney(acc.gstAmount),
      netAgreedFee: serializeMoney(acc.netAgreedFee),
      activeChargesTotal: serializeMoney(activeChargesTotal),
      totalPayable: serializeMoney(totalPayable),
      confirmedPaid: serializeMoney(confirmedPaid),
      pendingCheques: serializeMoney(pendingForCourse),
      settlementWaivedAmount:
        acc.settlementWaivedAmount != null ? serializeMoney(acc.settlementWaivedAmount) : null,
      settlementReason: acc.settlementReason,
      settledAt: toIsoOrNull(acc.settledAt),
      outstanding: serializeMoney(balance.outstanding),
      totalOverdue: serializeMoney(alloc.totalOverdue),
      overdueCount: alloc.overdueCount,
      paymentPlan: acc.paymentPlan,
      status: acc.status,
      remarks: acc.remarks,
      charges: acc.charges.map((ch) => ({
        id: ch.id,
        category: ch.category,
        label: ch.label,
        amount: serializeMoney(ch.amount),
        gstMode: ch.gstMode,
        gstRate: serializeMoney(ch.gstRate),
        gstAmount: serializeMoney(ch.gstAmount),
        totalAmount: serializeMoney(ch.totalAmount),
        note: ch.note,
        isVoided: ch.isVoided,
        voidedAt: toIsoOrNull(ch.voidedAt),
        voidReason: ch.voidReason,
        createdAt: toIsoOrNull(ch.createdAt) ?? new Date(0).toISOString(),
      })),
      installments: alloc.rows.map((inst) => ({
        id: inst.id,
        sequenceNo: inst.sequenceNo,
        label: inst.label,
        amount: serializeMoney(inst.amount),
        paidAmount: serializeMoney(inst.paidAmount),
        remainingAmount: serializeMoney(inst.remainingAmount),
        dueDate: inst.dueDateKey,
        originalDueDate: inst.originalDueDateKey,
        status: inst.status,
        isOverdue: inst.isOverdue,
        rescheduleHistory: inst.rescheduleHistory,
        note: inst.note,
      })),
    }
  })

  const courseMap = new Map<string, StudentEnrolledCourseFeeRef>()
  for (const en of enrollments) {
    if (en.status === 'DROPPED') continue
    const c = en.batch.course
    const existing = courseMap.get(c.id)
    if (existing) {
      if (!existing.batchNames.includes(en.batch.name)) {
        existing.batchNames.push(en.batch.name)
      }
    } else {
      courseMap.set(c.id, {
        courseId: c.id,
        code: c.code,
        name: c.name,
        listFee: serializeMoney(c.fee),
        batchNames: [en.batch.name],
      })
    }
  }

  const serializedPayments: StudentFeeLedgerRow[] = payments.map((p) => {
    const base = serializeFeePayment({
      id: p.id,
      feeAccountId: p.feeAccountId ?? null,
      category: p.category ?? 'COURSE',
      kind: p.kind,
      status: p.status,
      amount: p.amount,
      method: p.method,
      invoiceNo: p.invoiceNo,
      referenceDisplay: p.referenceDisplay,
      chequeNo: p.chequeNo,
      chequeBank: p.chequeBank,
      refundOfId: p.refundOfId,
      reason: p.reason,
      note: p.note,
      voidReason: p.voidReason,
    })

    return {
      ...base,
      chequeDate: toIsoOrNull(p.chequeDate),
      paidAt: toIsoOrNull(p.paidAt) ?? new Date(0).toISOString(),
      clearedAt: toIsoOrNull(p.clearedAt),
      bouncedAt: toIsoOrNull(p.bouncedAt),
      voidedAt: toIsoOrNull(p.voidedAt),
      course: p.course
        ? {
            id: p.course.id,
            code: p.course.code,
            name: p.course.name,
            listFee: serializeMoney(p.course.fee),
          }
        : null,
      receivedByName: p.receivedBy?.name ?? null,
    }
  })

  const hasAccounts = accountViews.length > 0

  return {
    studentId,
    timeZone,
    summary: {
      totalAgreedFee: hasAccounts ? serializeMoney(totalAgreedSum) : null,
      totalAgreedFeeAvailable: hasAccounts,
      amountPaid,
      outstanding: hasAccounts ? serializeMoney(totalOutstandingSum) : null,
      outstandingAvailable: hasAccounts,
      totalOverdue: serializeMoney(totalOverdueSum),
      overdueCount: totalOverdueCount,
      pendingChequeAmount: serializeMoney(pendingCheque),
      confirmedPaymentCount,
      confirmedRefundCount,
      pendingChequeCount,
      bouncedCount,
      voidCount,
      enrolledCourses: Array.from(courseMap.values()),
    },
    feeAccounts: accountViews,
    reminders: reminders.map((r) => ({
      id: r.id,
      feeAccountId: r.feeAccountId,
      installmentId: r.installmentId,
      channel: r.channel,
      followUpDate: toDateKey(r.followUpDate),
      message: r.message,
      status: r.status,
      completedAt: toIsoOrNull(r.completedAt),
      createdAt: toIsoOrNull(r.createdAt) ?? new Date(0).toISOString(),
      createdByName: r.createdBy?.name ?? null,
    })),
    payments: serializedPayments,
  }
}
