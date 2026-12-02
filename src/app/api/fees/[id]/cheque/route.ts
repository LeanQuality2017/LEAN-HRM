import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { ROLES, AUDIT_ACTIONS, FEE_KIND, FEE_STATUS } from '@/lib/constants'
import { validateBody, feeChequeActionSchema } from '@/lib/validation'
import { getInstituteScope, assertRecordInInstituteScope } from '@/lib/institute/scope'
import {
  lockFeePaymentRow,
  serializeFeePayment,
  writeFeeAudit,
} from '@/lib/institute/fee-ledger'
import { serializeMoney } from '@/lib/payroll/money'

// POST /api/fees/:id/cheque - clear or bounce a pending cheque payment
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const { id } = await params
    if (!id) throw new ApiError(400, 'id required')

    const body = validateBody(feeChequeActionSchema, await req.json())
    const existing = await db.feePayment.findUnique({ where: { id } })
    assertRecordInInstituteScope(existing, scopeIds, 'FeePayment')

    const updated = await db.$transaction(async (tx) => {
      await lockFeePaymentRow(tx, id)
      const row = await tx.feePayment.findUnique({ where: { id } })
      if (!row) throw new ApiError(404, 'FeePayment not found')
      if (row.kind !== FEE_KIND.PAYMENT || row.method !== 'CHEQUE' || row.status !== FEE_STATUS.PENDING) {
        throw new ApiError(409, 'Only pending cheque payments can be cleared or bounced')
      }

      if (body.action === 'CLEAR') {
        const cleared = await tx.feePayment.update({
          where: { id },
          data: {
            status: FEE_STATUS.CONFIRMED,
            clearedAt: new Date(),
            clearedById: auth.userId,
          },
        })
        await writeFeeAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_CHEQUE_CLEAR, cleared.id, {
          companyId: cleared.companyId,
          studentId: cleared.studentId,
          amount: serializeMoney(cleared.amount),
          invoiceNo: cleared.invoiceNo,
        })
        return cleared
      }

      const bounced = await tx.feePayment.update({
        where: { id },
        data: {
          status: FEE_STATUS.BOUNCED,
          bouncedAt: new Date(),
          bouncedById: auth.userId,
          reason: body.reason ?? null,
        },
      })
      await writeFeeAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_CHEQUE_BOUNCE, bounced.id, {
        companyId: bounced.companyId,
        studentId: bounced.studentId,
        amount: serializeMoney(bounced.amount),
        invoiceNo: bounced.invoiceNo,
        reason: body.reason ?? null,
      })
      return bounced
    })

    return Response.json({ ok: true, data: serializeFeePayment(updated) })
  })
}
