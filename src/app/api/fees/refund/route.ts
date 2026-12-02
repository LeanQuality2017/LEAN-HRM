import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, AUDIT_ACTIONS, FEE_KIND, FEE_STATUS } from '@/lib/constants'
import { validateBody, feeRefundSchema } from '@/lib/validation'
import { getInstituteScope, assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  allocateDocumentNumber,
  assertPaidAtNotFuture,
  getRefundableBalance,
  isUniqueConflict,
  lockFeePaymentRow,
  lockStudentRow,
  parseFeeAmount,
  parsePaidAt,
  recoverIdempotentPayment,
  resolveMethodFields,
  serializeFeePayment,
  uniqueConflictMessage,
  writeFeeAudit,
} from '@/lib/institute/fee-ledger'
import { serializeMoney } from '@/lib/payroll/money'

// POST /api/fees/refund - record a refund against a confirmed payment
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const body = validateBody(feeRefundSchema, await req.json())
    const amount = parseFeeAmount(body.amount)
    const paidAt = parsePaidAt(body.paidAt)
    assertPaidAtNotFuture(paidAt)

    const original = await db.feePayment.findUnique({ where: { id: body.paymentId } })
    assertRecordInInstituteScope(original, scopeIds, 'FeePayment')
    if (original.kind !== FEE_KIND.PAYMENT || original.status !== FEE_STATUS.CONFIRMED) {
      throw new ApiError(409, 'Refunds can only be recorded against confirmed payments')
    }

    const companyId = original.companyId
    const methodFields = resolveMethodFields({
      method: body.method,
      reference: body.reference,
      chequeNo: body.chequeNo,
      chequeBank: body.chequeBank,
      chequeDate: body.chequeDate,
      kind: 'REFUND',
    })

    if (body.idempotencyKey) {
      const replay = await recoverIdempotentPayment(db, companyId, body.idempotencyKey)
      if (replay) {
        return Response.json({ ok: true, data: serializeFeePayment(replay) })
      }
    }

    try {
      let replayed = false
      const refund = await db.$transaction(async (tx) => {
        await lockFeePaymentRow(tx, original.id)
        await lockStudentRow(tx, original.studentId)

        if (body.idempotencyKey) {
          const replay = await recoverIdempotentPayment(tx, companyId, body.idempotencyKey)
          if (replay) {
            replayed = true
            return replay
          }
        }

        const locked = await tx.feePayment.findUnique({ where: { id: original.id } })
        if (!locked || locked.kind !== FEE_KIND.PAYMENT || locked.status !== FEE_STATUS.CONFIRMED) {
          throw new ApiError(409, 'Refunds can only be recorded against confirmed payments')
        }

        const { refundable } = await getRefundableBalance(tx, locked.id)
        if (amount.gt(refundable)) {
          throw new ApiError(409, 'Refund amount exceeds the remaining refundable balance')
        }

        const company = await tx.company.findUnique({
          where: { id: companyId },
          select: { code: true, type: true, isActive: true },
        })
        if (!company || company.type !== 'INSTITUTE' || !company.isActive) {
          throw new ApiError(400, 'Target company is not an active institute company')
        }

        const invoiceNo = await allocateDocumentNumber(tx, companyId, company.code, 'REFUND', paidAt)
        const created = await tx.feePayment.create({
          data: {
            companyId,
            studentId: locked.studentId,
            courseId: locked.courseId,
            kind: FEE_KIND.REFUND,
            status: methodFields.status,
            amount,
            method: methodFields.method,
            invoiceNo,
            reference: methodFields.reference,
            referenceDisplay: methodFields.referenceDisplay,
            chequeNo: methodFields.chequeNo,
            chequeBank: methodFields.chequeBank,
            chequeDate: methodFields.chequeDate,
            idempotencyKey: body.idempotencyKey ?? null,
            refundOfId: locked.id,
            reason: body.reason,
            note: body.note ?? null,
            paidAt,
            receivedById: auth.userId,
          },
        })

        await writeFeeAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_REFUND, created.id, {
          companyId,
          studentId: locked.studentId,
          paymentId: locked.id,
          amount: serializeMoney(amount),
          method: methodFields.method,
          invoiceNo,
          reason: body.reason,
        })

        return created
      })

      return Response.json({ ok: true, data: serializeFeePayment(refund) }, { status: replayed ? 200 : 201 })
    } catch (err) {
      if (isUniqueConflict(err) && body.idempotencyKey) {
        const existing = await recoverIdempotentPayment(db, companyId, body.idempotencyKey)
        if (existing) {
          return Response.json({ ok: true, data: serializeFeePayment(existing) })
        }
      }
      if (isUniqueConflict(err)) {
        throw new ApiError(409, uniqueConflictMessage(err))
      }
      throw err
    }
  })
}
