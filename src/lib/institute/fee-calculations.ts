import { Prisma } from '@prisma/client'
import { add, div, HUNDRED, max, mul, round, sub, toDecimal, ZERO } from '@/lib/shared/money'
import type { FeeDiscountType, FeeGstMode, FeeInstallmentStatus } from '@/lib/constants'

/**
 * Pure, DB-free student finance domain calculations.
 * Strictly uses Prisma.Decimal arithmetic (HALF_UP rounding to 2 decimal places).
 * Never invents statutory GST rates, penalties, or legacy agreed fees.
 */

export interface FeeBreakdownInput {
  baseFee: Prisma.Decimal | string | number
  discountType?: FeeDiscountType | null
  discountValue?: Prisma.Decimal | string | number | null
  gstMode: FeeGstMode
  gstRate?: Prisma.Decimal | string | number | null
}

export interface FeeBreakdownResult {
  baseFee: Prisma.Decimal
  discountType: FeeDiscountType | null
  discountValue: Prisma.Decimal
  discountAmount: Prisma.Decimal
  taxableAmount: Prisma.Decimal
  gstMode: FeeGstMode
  gstRate: Prisma.Decimal
  gstAmount: Prisma.Decimal
  netAgreedFee: Prisma.Decimal
}

export function computeFeeBreakdown(input: FeeBreakdownInput): FeeBreakdownResult {
  const baseFee = round(toDecimal(input.baseFee))
  if (baseFee.isNegative()) {
    throw new Error('Base fee cannot be negative')
  }

  const discountType = input.discountType ?? null
  const rawDiscountVal =
    input.discountValue !== null && input.discountValue !== undefined && String(input.discountValue).trim() !== ''
      ? round(toDecimal(input.discountValue))
      : ZERO

  if (rawDiscountVal.isNegative()) {
    throw new Error('Discount value cannot be negative')
  }

  let discountAmount = ZERO
  let effectiveDiscountValue = ZERO

  if (discountType === 'FIXED') {
    if (rawDiscountVal.gt(baseFee)) {
      throw new Error('Fixed discount cannot exceed base fee')
    }
    discountAmount = rawDiscountVal
    effectiveDiscountValue = rawDiscountVal
  } else if (discountType === 'PERCENT') {
    if (rawDiscountVal.gt(HUNDRED)) {
      throw new Error('Percentage discount cannot exceed 100%')
    }
    discountAmount = round(div(mul(baseFee, rawDiscountVal), HUNDRED))
    effectiveDiscountValue = rawDiscountVal
  }

  const afterDiscount = max(ZERO, sub(baseFee, discountAmount))
  const gstMode = input.gstMode ?? 'NONE'
  const rawGstRate =
    gstMode === 'NONE' ||
    input.gstRate === null ||
    input.gstRate === undefined ||
    String(input.gstRate).trim() === ''
      ? ZERO
      : round(toDecimal(input.gstRate))

  if (rawGstRate.isNegative() || rawGstRate.gt(HUNDRED)) {
    throw new Error('GST rate must be between 0 and 100')
  }

  let taxableAmount = afterDiscount
  let gstAmount = ZERO
  let netAgreedFee = afterDiscount

  if (gstMode === 'EXCLUSIVE' && rawGstRate.gt(ZERO)) {
    taxableAmount = afterDiscount
    gstAmount = round(div(mul(taxableAmount, rawGstRate), HUNDRED))
    netAgreedFee = add(taxableAmount, gstAmount)
  } else if (gstMode === 'INCLUSIVE' && rawGstRate.gt(ZERO)) {
    netAgreedFee = afterDiscount
    const divisor = add(HUNDRED, rawGstRate)
    taxableAmount = round(div(mul(netAgreedFee, HUNDRED), divisor))
    gstAmount = sub(netAgreedFee, taxableAmount)
  }

  return {
    baseFee,
    discountType,
    discountValue: effectiveDiscountValue,
    discountAmount,
    taxableAmount,
    gstMode,
    gstRate: rawGstRate,
    gstAmount,
    netAgreedFee,
  }
}

export interface ChargeCalculationResult {
  amount: Prisma.Decimal
  gstMode: FeeGstMode
  gstRate: Prisma.Decimal
  gstAmount: Prisma.Decimal
  totalAmount: Prisma.Decimal
}

export function computeOptionalChargeTotals(input: {
  amount: Prisma.Decimal | string | number
  gstMode: FeeGstMode
  gstRate?: Prisma.Decimal | string | number | null
}): ChargeCalculationResult {
  const breakdown = computeFeeBreakdown({
    baseFee: input.amount,
    discountType: null,
    discountValue: ZERO,
    gstMode: input.gstMode,
    gstRate: input.gstRate,
  })
  return {
    amount: breakdown.baseFee,
    gstMode: breakdown.gstMode,
    gstRate: breakdown.gstRate,
    gstAmount: breakdown.gstAmount,
    totalAmount: breakdown.netAgreedFee,
  }
}

export function computeAccountTotalPayable(
  netAgreedFee: Prisma.Decimal | string | number,
  charges: ReadonlyArray<{ totalAmount: Prisma.Decimal | string | number; isVoided?: boolean }>
): Prisma.Decimal {
  let total = round(toDecimal(netAgreedFee))
  for (const ch of charges) {
    if (ch.isVoided) continue
    total = add(total, round(toDecimal(ch.totalAmount)))
  }
  return total
}

export function computeAccountBalance(params: {
  totalPayable: Prisma.Decimal | string | number
  confirmedPaid: Prisma.Decimal | string | number
  settlementWaived?: Prisma.Decimal | string | number | null
  status?: string
}): {
  totalPayable: Prisma.Decimal
  confirmedPaid: Prisma.Decimal
  settlementWaived: Prisma.Decimal
  outstanding: Prisma.Decimal
} {
  const totalPayable = round(toDecimal(params.totalPayable))
  const confirmedPaid = round(toDecimal(params.confirmedPaid))
  const settlementWaived = round(toDecimal(params.settlementWaived ?? ZERO))
  const rawOutstanding = sub(sub(totalPayable, confirmedPaid), settlementWaived)
  const outstanding = max(ZERO, rawOutstanding)
  return {
    totalPayable,
    confirmedPaid,
    settlementWaived,
    outstanding: params.status === 'SETTLED' ? ZERO : outstanding,
  }
}

export interface InstallmentInputRow {
  id: string
  sequenceNo: number
  label: string | null
  amount: Prisma.Decimal | string | number
  dueDate: Date | string
  originalDueDate: Date | string
  status: string
  rescheduleHistory?: unknown
  note?: string | null
}

export interface AllocatedInstallmentRow {
  id: string
  sequenceNo: number
  label: string | null
  amount: Prisma.Decimal
  paidAmount: Prisma.Decimal
  remainingAmount: Prisma.Decimal
  dueDateKey: string
  originalDueDateKey: string
  status: FeeInstallmentStatus
  isOverdue: boolean
  rescheduleHistory: unknown
  note: string | null
}

export function toDateKey(d: Date | string): string {
  if (typeof d === 'string') {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(d)
    if (match) return match[1]
  }
  const dt = d instanceof Date ? d : new Date(d)
  return dt.toISOString().slice(0, 10)
}

/**
 * Allocates net confirmed collections FIFO across active (non-cancelled) installments.
 * No overdue penalties are ever applied.
 */
export function allocatePaymentsToInstallments(params: {
  installments: ReadonlyArray<InstallmentInputRow>
  confirmedPaid: Prisma.Decimal | string | number
  todayKey: string
  accountSettled?: boolean
}): {
  rows: AllocatedInstallmentRow[]
  totalScheduled: Prisma.Decimal
  totalOverdue: Prisma.Decimal
  totalPendingFuture: Prisma.Decimal
  overdueCount: number
  nextUpcomingDue: AllocatedInstallmentRow | null
} {
  let pool = max(ZERO, round(toDecimal(params.confirmedPaid)))
  const sorted = [...params.installments].sort((a, b) => {
    if (a.sequenceNo !== b.sequenceNo) return a.sequenceNo - b.sequenceNo
    return toDateKey(a.dueDate).localeCompare(toDateKey(b.dueDate))
  })

  let totalScheduled = ZERO
  let totalOverdue = ZERO
  let totalPendingFuture = ZERO
  let overdueCount = 0
  let nextUpcomingDue: AllocatedInstallmentRow | null = null

  const rows: AllocatedInstallmentRow[] = sorted.map((inst) => {
    const amount = round(toDecimal(inst.amount))
    const dueDateKey = toDateKey(inst.dueDate)
    const originalDueDateKey = toDateKey(inst.originalDueDate)

    if (inst.status === 'CANCELLED') {
      return {
        id: inst.id,
        sequenceNo: inst.sequenceNo,
        label: inst.label,
        amount,
        paidAmount: ZERO,
        remainingAmount: ZERO,
        dueDateKey,
        originalDueDateKey,
        status: 'CANCELLED',
        isOverdue: false,
        rescheduleHistory: inst.rescheduleHistory ?? [],
        note: inst.note ?? null,
      }
    }

    totalScheduled = add(totalScheduled, amount)
    const allocated = pool.gte(amount) ? amount : pool
    pool = max(ZERO, sub(pool, allocated))
    const remaining = max(ZERO, sub(amount, allocated))

    if (params.accountSettled && remaining.gt(ZERO)) {
      return {
        id: inst.id,
        sequenceNo: inst.sequenceNo,
        label: inst.label,
        amount,
        paidAmount: allocated,
        remainingAmount: ZERO,
        dueDateKey,
        originalDueDateKey,
        status: allocated.gte(amount) ? 'PAID' : 'CANCELLED',
        isOverdue: false,
        rescheduleHistory: inst.rescheduleHistory ?? [],
        note: inst.note ?? null,
      }
    }

    const isOverdue = remaining.gt(ZERO) && dueDateKey < params.todayKey
    let derivedStatus: FeeInstallmentStatus
    if (remaining.isZero()) {
      derivedStatus = 'PAID'
    } else if (isOverdue) {
      derivedStatus = 'OVERDUE'
      totalOverdue = add(totalOverdue, remaining)
      overdueCount++
    } else if (allocated.gt(ZERO)) {
      derivedStatus = 'PARTIAL'
      totalPendingFuture = add(totalPendingFuture, remaining)
    } else {
      derivedStatus = 'PENDING'
      totalPendingFuture = add(totalPendingFuture, remaining)
    }

    const row: AllocatedInstallmentRow = {
      id: inst.id,
      sequenceNo: inst.sequenceNo,
      label: inst.label,
      amount,
      paidAmount: allocated,
      remainingAmount: remaining,
      dueDateKey,
      originalDueDateKey,
      status: derivedStatus,
      isOverdue,
      rescheduleHistory: inst.rescheduleHistory ?? [],
      note: inst.note ?? null,
    }

    if (!nextUpcomingDue && remaining.gt(ZERO) && !isOverdue) {
      nextUpcomingDue = row
    }
    return row
  })

  return {
    rows,
    totalScheduled,
    totalOverdue,
    totalPendingFuture,
    overdueCount,
    nextUpcomingDue,
  }
}

export function validateInstallmentSchedule(
  installments: ReadonlyArray<{ amount: Prisma.Decimal | string | number; dueDate: string }>,
  totalPayable: Prisma.Decimal
): { totalScheduled: Prisma.Decimal; remainingUnscheduled: Prisma.Decimal } {
  let sum = ZERO
  for (const item of installments) {
    const amt = round(toDecimal(item.amount))
    if (amt.lte(ZERO)) {
      throw new Error('Each installment amount must be greater than 0')
    }
    sum = add(sum, amt)
  }
  if (sum.gt(totalPayable)) {
    throw new Error('Total installment amounts cannot exceed the agreed payable fee')
  }
  return {
    totalScheduled: sum,
    remainingUnscheduled: sub(totalPayable, sum),
  }
}

export function buildWhatsAppReminderPreview(params: {
  instituteName: string
  studentName: string
  studentCode: string
  courseName?: string | null
  amountDue: string
  dueDateLabel?: string | null
  phone?: string | null
}): { message: string; whatsappUrl: string | null } {
  const courseClause = params.courseName ? ` for ${params.courseName}` : ''
  const dueClause = params.dueDateLabel ? ` due on ${params.dueDateLabel}` : ''
  const message =
    `Hello ${params.studentName} (${params.studentCode}), ` +
    `this is a fee reminder from ${params.instituteName}${courseClause}. ` +
    `Balance amount: INR ${params.amountDue}${dueClause}. ` +
    `Please contact the institute office for payment assistance.`

  const digits = params.phone ? params.phone.replace(/[^\d]/g, '') : ''
  const normalizedPhone = digits.length === 10 ? `91${digits}` : digits
  const whatsappUrl =
    normalizedPhone.length >= 10
      ? `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`
      : null

  return { message, whatsappUrl }
}
