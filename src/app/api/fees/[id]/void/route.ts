import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, AUDIT_ACTIONS, FEE_KIND, FEE_STATUS } from '@/lib/constants'
import { validateBody, feeVoidSchema } from '@/lib/validation'
import { getInstituteScope, assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  lockFeePaymentRow,
  serializeFeePayment,
  writeFeeAudit,
} from '@/lib/institute/fee-ledger'
import { serializeMoney } from '@/lib/shared/money'

// POST /api/fees/:id/void - SUPER_ADMIN-only void of refunds, pending cheques, or confirmed payments with reason
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const body = validateBody(feeVoidSchema, await req.json())
    const existing = await db.feePayment.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'FeePayment')

    const voided = await db.$transaction(async (tx) => {
      await lockFeePaymentRow(tx, id)
      const row = await tx.feePayment.findUnique({ where: { id } })
      if (!row) throw new ApiError(404, 'FeePayment not found')
      if (row.status === FEE_STATUS.VOID) {
        throw new ApiError(409, 'Fee record is already void')
      }
      const canVoidRefund = row.kind === FEE_KIND.REFUND && row.status !== FEE_STATUS.BOUNCED
      const canVoidPayment =
        row.kind === FEE_KIND.PAYMENT &&
        (row.status === FEE_STATUS.PENDING || row.status === FEE_STATUS.CONFIRMED)
      if (!canVoidRefund && !canVoidPayment) {
        throw new ApiError(409, 'Only active refunds, pending cheques, or confirmed payments can be voided')
      }

      if (canVoidPayment) {
        const activeRefund = await tx.feePayment.findFirst({
          where: {
            refundOfId: row.id,
            kind: FEE_KIND.REFUND,
            status: { in: [FEE_STATUS.PENDING, FEE_STATUS.CONFIRMED] },
          },
          select: { id: true },
        })
        if (activeRefund) throw new ApiError(409, 'Cannot void a payment with an active refund')
      }

      const updated = await tx.feePayment.update({
        where: { id },
        data: {
          status: FEE_STATUS.VOID,
          voidedAt: new Date(),
          voidedById: auth.userId,
          voidReason: body.reason,
        },
      })

      await writeFeeAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_VOID, updated.id, {
        companyId: updated.companyId,
        studentId: updated.studentId,
        kind: updated.kind,
        amount: serializeMoney(updated.amount),
        invoiceNo: updated.invoiceNo,
        reason: body.reason,
        refundOfId: updated.refundOfId,
      })

      return updated
    })

    return Response.json({ ok: true, data: serializeFeePayment(voided) })
  })
}
