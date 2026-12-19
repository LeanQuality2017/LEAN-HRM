import { Prisma } from '@prisma/client'
import { FEE_KIND, FEE_STATUS } from '@/lib/constants'
import { netConfirmedFromRows, serializeFeePayment } from '@/lib/institute/fee-ledger'
import { add, serializeMoney, toDecimal, ZERO } from '@/lib/shared/money'

export interface StudentFeePaymentInput {
  id: string
  courseId: string | null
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

export interface StudentFeeLedgerRow {
  id: string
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

export interface StudentEnrolledCourseFeeRef {
  courseId: string
  code: string
  name: string
  listFee: string
  batchNames: string[]
}

export interface StudentFeesSummary {
  /** Authoritative student-level agreed fee is not stored in the current schema (Course.fee is list price only). */
  totalAgreedFee: null
  totalAgreedFeeAvailable: false
  amountPaid: string
  /** Authoritative outstanding balance cannot be derived without an agreed student fee. */
  outstanding: null
  outstandingAvailable: false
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

/**
 * Builds the read-only student fee ledger response using the authoritative
 * `netConfirmedFromRows` and `serializeFeePayment` helpers from `fee-ledger.ts`.
 * Does not assume Course.fee is the student's agreed fee and never double-counts
 * payments or course fees across multiple batch enrollments.
 */
export function buildStudentFeesResponse(params: {
  studentId: string
  timeZone?: string
  payments: ReadonlyArray<StudentFeePaymentInput>
  enrollments: ReadonlyArray<StudentFeeEnrollmentInput>
}): StudentFeesResponseData {
  const { studentId, timeZone = 'Asia/Kolkata', payments, enrollments } = params

  const amountPaid = serializeMoney(netConfirmedFromRows([...payments]))

  let pendingCheque = ZERO
  let confirmedPaymentCount = 0
  let confirmedRefundCount = 0
  let pendingChequeCount = 0
  let bouncedCount = 0
  let voidCount = 0

  for (const row of payments) {
    if (row.status === FEE_STATUS.CONFIRMED) {
      if (row.kind === FEE_KIND.PAYMENT) confirmedPaymentCount++
      else if (row.kind === FEE_KIND.REFUND) confirmedRefundCount++
    } else if (row.status === FEE_STATUS.PENDING && row.kind === FEE_KIND.PAYMENT) {
      pendingChequeCount++
      pendingCheque = add(pendingCheque, toDecimal(row.amount))
    } else if (row.status === FEE_STATUS.BOUNCED) {
      bouncedCount++
    } else if (row.status === FEE_STATUS.VOID) {
      voidCount++
    }
  }

  // Deduplicate courses by course.id so multiple batch enrollments in the same course never double-count fees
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

  return {
    studentId,
    timeZone,
    summary: {
      totalAgreedFee: null,
      totalAgreedFeeAvailable: false,
      amountPaid,
      outstanding: null,
      outstandingAvailable: false,
      pendingChequeAmount: serializeMoney(pendingCheque),
      confirmedPaymentCount,
      confirmedRefundCount,
      pendingChequeCount,
      bouncedCount,
      voidCount,
      enrolledCourses: Array.from(courseMap.values()),
    },
    payments: serializedPayments,
  }
}
