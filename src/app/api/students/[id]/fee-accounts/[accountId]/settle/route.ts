import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { AUDIT_ACTIONS, FEE_KIND, FEE_STATUS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { computeAccountTotalPayable } from '@/lib/institute/fee-calculations'
import { getNetConfirmedPaid, lockFeeAccountRow } from '@/lib/institute/fee-ledger'
import { assertRecordInInstituteScope } from '@/lib/institute/scope'
import { max, serializeMoney, ZERO } from '@/lib/shared/money'
import { feeAccountSettleSchema, validateBody } from '@/lib/validation'

// POST /api/students/[id]/fee-accounts/[accountId]/settle - SUPER_ADMIN-only manual settlement with mandatory reason
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string; accountId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const { id: studentId, accountId } = await context.params
    const body = validateBody(feeAccountSettleSchema, await req.json())

    const account = await db.studentFeeAccount.findUnique({ where: { id: accountId } })
    assertRecordInInstituteScope(account, null, 'StudentFeeAccount')
    if (account.studentId !== studentId) {
      throw new ApiError(404, 'StudentFeeAccount not found')
    }

    const settled = await db.$transaction(async (tx) => {
      await lockFeeAccountRow(tx, account.id)
      const fresh = await tx.studentFeeAccount.findUnique({
        where: { id: account.id },
        include: { charges: { where: { isVoided: false }, select: { totalAmount: true, isVoided: true } } },
      })
      if (!fresh) throw new ApiError(404, 'StudentFeeAccount not found')
      if (fresh.status === 'SETTLED') {
        throw new ApiError(409, 'Fee account is already settled')
      }

      // Block settlement while pending cheques exist so uncleared instruments are explicitly resolved first
      const pendingCheques = await tx.feePayment.count({
        where: {
          studentId: fresh.studentId,
          courseId: fresh.courseId,
          kind: FEE_KIND.PAYMENT,
          status: FEE_STATUS.PENDING,
        },
      })
      if (pendingCheques > 0) {
        throw new ApiError(409, 'Clear, bounce, or void pending cheques before settling this fee account')
      }

      const totalPayable = computeAccountTotalPayable(fresh.netAgreedFee, fresh.charges)
      const confirmedPaid = await getNetConfirmedPaid(tx, fresh.studentId, fresh.courseId)
      const waivedAmount = max(ZERO, totalPayable.sub(confirmedPaid))

      const now = new Date()
      const updated = await tx.studentFeeAccount.update({
        where: { id: fresh.id },
        data: {
          status: 'SETTLED',
          settledAt: now,
          settledById: auth.userId,
          settlementWaivedAmount: waivedAmount,
          settlementReason: body.reason,
          remarks: body.remarks ?? fresh.remarks,
          updatedById: auth.userId,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_ACCOUNT_SETTLE, 'StudentFeeAccount', fresh.id, {
        companyId: fresh.companyId,
        studentId: fresh.studentId,
        courseId: fresh.courseId,
        totalPayable: serializeMoney(totalPayable),
        confirmedPaid: serializeMoney(confirmedPaid),
        settlementWaivedAmount: serializeMoney(waivedAmount),
        reason: body.reason,
      })

      return updated
    })

    return Response.json({
      ok: true,
      data: {
        ...settled,
        netAgreedFee: serializeMoney(settled.netAgreedFee),
        settlementWaivedAmount:
          settled.settlementWaivedAmount != null ? serializeMoney(settled.settlementWaivedAmount) : '0.00',
      },
    })
  })
}
