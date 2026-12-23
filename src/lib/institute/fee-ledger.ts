import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { toZonedParts } from '@/lib/shared/timezone'
import { FEE_KIND, FEE_STATUS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { serializeMoney, toDecimal, ZERO } from '@/lib/shared/money'

export type DbClient = Prisma.TransactionClient | PrismaClient

export const FEE_TZ = 'Asia/Kolkata'
export const MAX_FEE_AMOUNT = new Prisma.Decimal('10000000.00')

const MONEY_STRING = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/

export function indiaFinancialYear(at: Date, timeZone = FEE_TZ): string {
  const parts = toZonedParts(at.toISOString(), timeZone)
  const startYear = parts.month >= 4 ? parts.year : parts.year - 1
  const endYY = String((startYear + 1) % 100).padStart(2, '0')
  return `${startYear}-${endYY}`
}

export function zonedDateKey(at: Date, timeZone = FEE_TZ): string {
  const p = toZonedParts(at.toISOString(), timeZone)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

export function normalizeReference(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase()
}

export function parseFeeAmount(input: unknown): Prisma.Decimal {
  let text: string
  if (typeof input === 'number') {
    if (!Number.isInteger(input)) {
      throw new ApiError(400, 'Amount must have at most two decimal places')
    }
    text = input.toString()
  } else if (typeof input === 'string') {
    text = input.trim()
  } else if (input instanceof Prisma.Decimal) {
    text = input.toFixed()
  } else {
    throw new ApiError(400, 'Amount is required')
  }
  if (!MONEY_STRING.test(text)) {
    throw new ApiError(400, 'Amount must be a positive value with at most two decimal places')
  }
  const amount = new Prisma.Decimal(text)
  if (amount.lte(0)) {
    throw new ApiError(400, 'Amount must be greater than 0')
  }
  if (amount.gt(MAX_FEE_AMOUNT)) {
    throw new ApiError(400, 'Amount cannot exceed 10,000,000.00')
  }
  return amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

export function parsePaidAt(raw?: string | null): Date {
  if (!raw) return new Date()
  const paidAt = new Date(raw)
  if (Number.isNaN(paidAt.getTime())) throw new ApiError(400, 'Invalid paidAt')
  return paidAt
}

export function assertPaidAtNotFuture(paidAt: Date, timeZone = FEE_TZ): void {
  const paidKey = zonedDateKey(paidAt, timeZone)
  const todayKey = zonedDateKey(new Date(), timeZone)
  if (paidKey > todayKey) {
    throw new ApiError(400, 'paidAt cannot be in the future')
  }
}

export function isConfirmedNetRow(kind: string, status: string): boolean {
  return status === FEE_STATUS.CONFIRMED && (kind === FEE_KIND.PAYMENT || kind === FEE_KIND.REFUND)
}

export function netConfirmedFromRows(
  rows: Array<{ kind: string; status: string; amount: Prisma.Decimal | string | number }>
): Prisma.Decimal {
  let net = ZERO
  for (const row of rows) {
    if (row.status !== FEE_STATUS.CONFIRMED) continue
    const amount = toDecimal(row.amount)
    if (row.kind === FEE_KIND.PAYMENT) net = net.add(amount)
    else if (row.kind === FEE_KIND.REFUND) net = net.sub(amount)
  }
  return net
}

export async function getNetConfirmedPaid(
  client: DbClient,
  studentId: string,
  courseId?: string | null
): Promise<Prisma.Decimal> {
  const where: Prisma.FeePaymentWhereInput = {
    studentId,
    status: FEE_STATUS.CONFIRMED,
    ...(courseId ? { courseId } : {}),
  }
  const rows = await client.feePayment.findMany({
    where,
    select: { kind: true, status: true, amount: true },
  })
  return netConfirmedFromRows(rows)
}

export async function getCapExposure(
  client: DbClient,
  studentId: string,
  courseId: string
): Promise<Prisma.Decimal> {
  const rows = await client.feePayment.findMany({
    where: {
      studentId,
      courseId,
      OR: [
        { kind: FEE_KIND.PAYMENT, status: { in: [FEE_STATUS.CONFIRMED, FEE_STATUS.PENDING] } },
        { kind: FEE_KIND.REFUND, status: FEE_STATUS.CONFIRMED },
      ],
    },
    select: { kind: true, status: true, amount: true },
  })
  let exposure = ZERO
  for (const row of rows) {
    const amount = toDecimal(row.amount)
    if (row.kind === FEE_KIND.PAYMENT) exposure = exposure.add(amount)
    else exposure = exposure.sub(amount)
  }
  return exposure
}

export async function assertWithinCourseFeeCap(
  client: DbClient,
  studentId: string,
  courseId: string,
  courseFee: Prisma.Decimal | string | number,
  additional: Prisma.Decimal
): Promise<void> {
  const fee = toDecimal(courseFee)
  if (fee.lte(0)) return
  const exposure = await getCapExposure(client, studentId, courseId)
  if (exposure.add(additional).gt(fee)) {
    throw new ApiError(409, 'Payment would exceed the course fee')
  }
}

export async function getRefundableBalance(
  client: DbClient,
  paymentId: string
): Promise<{ original: { id: string; amount: Prisma.Decimal; status: string; kind: string }; refunded: Prisma.Decimal; refundable: Prisma.Decimal }> {
  const original = await client.feePayment.findUnique({
    where: { id: paymentId },
    select: { id: true, amount: true, status: true, kind: true },
  })
  if (!original) throw new ApiError(404, 'FeePayment not found')
  const refunds = await client.feePayment.findMany({
    where: { refundOfId: paymentId, status: { not: FEE_STATUS.VOID } },
    select: { amount: true },
  })
  let refunded = ZERO
  for (const row of refunds) refunded = refunded.add(toDecimal(row.amount))
  return { original, refunded, refundable: toDecimal(original.amount).sub(refunded) }
}

export async function lockStudentRow(tx: Prisma.TransactionClient, studentId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE
  `
  if (!rows[0]) throw new ApiError(404, 'Student not found')
}

export async function lockCourseRow(tx: Prisma.TransactionClient, courseId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Course" WHERE id = ${courseId} FOR UPDATE
  `
  if (!rows[0]) throw new ApiError(404, 'Course not found')
}

export async function lockFeePaymentRow(tx: Prisma.TransactionClient, paymentId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "FeePayment" WHERE id = ${paymentId} FOR UPDATE
  `
  if (!rows[0]) throw new ApiError(404, 'FeePayment not found')
}

export async function lockFeeAccountRow(tx: Prisma.TransactionClient, accountId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "StudentFeeAccount" WHERE id = ${accountId} FOR UPDATE
  `
  if (!rows[0]) throw new ApiError(404, 'StudentFeeAccount not found')
}

export async function allocateDocumentNumber(
  tx: Prisma.TransactionClient,
  companyId: string,
  companyCode: string,
  kind: 'PAYMENT' | 'REFUND',
  paidAt: Date
): Promise<string> {
  const fy = indiaFinancialYear(paidAt)
  const key = kind === FEE_KIND.REFUND ? `REFUND:${fy}` : `RECEIPT:${fy}`
  const id = randomUUID()
  const rows = await tx.$queryRaw<Array<{ lastValue: number }>>`
    INSERT INTO "DocumentSequence" ("id", "companyId", "key", "lastValue")
    VALUES (${id}, ${companyId}, ${key}, 1)
    ON CONFLICT ("companyId", "key")
    DO UPDATE SET "lastValue" = "DocumentSequence"."lastValue" + 1
    RETURNING "lastValue"
  `
  const lastValue = rows[0]?.lastValue
  if (!lastValue) throw new ApiError(500, 'Failed to allocate document number')
  const seq = String(lastValue).padStart(6, '0')
  if (kind === FEE_KIND.REFUND) return `${companyCode}/R/${fy}/${seq}`
  return `${companyCode}/${fy}/${seq}`
}

export function serializeFeePayment<T extends { amount: Prisma.Decimal | string | number; invoiceNo: string }>(
  row: T
): Omit<T, 'amount'> & { amount: string; receiptNo: string } {
  return {
    ...row,
    amount: serializeMoney(row.amount),
    receiptNo: row.invoiceNo,
  }
}

export function isUniqueConflict(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'P2002')
}

export function uniqueConflictMessage(err: unknown): string {
  const meta = err && typeof err === 'object' && 'meta' in err ? (err as { meta?: { target?: unknown; constraint?: unknown } }).meta : undefined
  const target = meta?.target
  const constraint = typeof meta?.constraint === 'string' ? meta.constraint : ''
  const targetText = Array.isArray(target) ? target.join(',') : String(target ?? '')
  const blob = `${targetText} ${constraint}`.toLowerCase()
  if (blob.includes('idempotency')) return 'Duplicate idempotency key'
  if (blob.includes('cheque')) return 'Duplicate cheque number for this bank'
  if (blob.includes('reference') || blob.includes('upi') || blob.includes('bank')) {
    return 'Duplicate payment reference'
  }
  if (blob.includes('invoiceno')) return 'Receipt number already exists'
  return 'Conflict: a matching fee record already exists'
}

export async function recoverIdempotentPayment(
  client: DbClient,
  companyId: string,
  idempotencyKey: string
) {
  return client.feePayment.findFirst({
    where: { companyId, idempotencyKey },
  })
}

export type MethodFields = {
  method: string
  reference?: string | null
  chequeNo?: string | null
  chequeBank?: string | null
  chequeDate?: string | Date | null
  kind: 'PAYMENT' | 'REFUND'
}

export function resolveMethodFields(input: MethodFields): {
  method: string
  status: string
  reference: string | null
  referenceDisplay: string | null
  chequeNo: string | null
  chequeBank: string | null
  chequeDate: Date | null
} {
  const method = input.method
  if (method === 'CASH') {
    if (input.reference != null && String(input.reference).trim() !== '') {
      throw new ApiError(400, 'CASH payments cannot include a reference')
    }
    return {
      method,
      status: FEE_STATUS.CONFIRMED,
      reference: null,
      referenceDisplay: null,
      chequeNo: null,
      chequeBank: null,
      chequeDate: null,
    }
  }
  if (method === 'UPI' || method === 'BANK_TRANSFER') {
    const display = (input.reference ?? '').trim()
    const normalized = normalizeReference(display)
    if (normalized.length < 6) {
      throw new ApiError(400, 'Reference is required and must be at least 6 characters')
    }
    return {
      method,
      status: FEE_STATUS.CONFIRMED,
      reference: normalized,
      referenceDisplay: display,
      chequeNo: null,
      chequeBank: null,
      chequeDate: null,
    }
  }
  if (method === 'CARD') {
    const rawDisplay = (input.reference ?? '').trim()
    const normalized = rawDisplay ? normalizeReference(rawDisplay) : null
    return {
      method,
      status: FEE_STATUS.CONFIRMED,
      reference: normalized,
      referenceDisplay: rawDisplay || null,
      chequeNo: null,
      chequeBank: null,
      chequeDate: null,
    }
  }
  if (method === 'CHEQUE') {
    const chequeNo = (input.chequeNo ?? '').trim()
    const chequeBank = (input.chequeBank ?? '').trim()
    if (!chequeNo || !chequeBank || !input.chequeDate) {
      throw new ApiError(400, 'Cheque number, bank and date are required')
    }
    const chequeDate = input.chequeDate instanceof Date ? input.chequeDate : new Date(String(input.chequeDate))
    if (Number.isNaN(chequeDate.getTime())) {
      throw new ApiError(400, 'Invalid cheque date')
    }
    return {
      method,
      status: input.kind === FEE_KIND.REFUND ? FEE_STATUS.CONFIRMED : FEE_STATUS.PENDING,
      reference: null,
      referenceDisplay: null,
      chequeNo,
      chequeBank,
      chequeDate,
    }
  }
  throw new ApiError(400, 'Unsupported payment method')
}

export async function writeFeeAudit(
  tx: Prisma.TransactionClient,
  userId: string,
  action: string,
  entityId: string,
  meta: Record<string, unknown>
): Promise<void> {
  await logAudit(tx, userId, action, 'FeePayment', entityId, meta)
}
