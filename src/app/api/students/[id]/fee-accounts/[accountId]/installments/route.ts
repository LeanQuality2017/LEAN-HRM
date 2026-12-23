import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { isInstituteEnabled } from '@/lib/feature-gates'
import {
  computeAccountTotalPayable,
  validateInstallmentSchedule,
} from '@/lib/institute/fee-calculations'
import { lockFeeAccountRow } from '@/lib/institute/fee-ledger'
import { assertRecordInInstituteScope, getInstituteScope } from '@/lib/institute/scope'
import { parseCalendarDate } from '@/lib/institute/student-validation'
import { round, serializeMoney, toDecimal } from '@/lib/shared/money'
import { feeInstallmentsSetSchema, validateBody } from '@/lib/validation'

// POST /api/students/[id]/fee-accounts/[accountId]/installments - replace flexible installment schedule
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string; accountId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const { id: studentId, accountId } = await context.params

    const account = await db.studentFeeAccount.findUnique({
      where: { id: accountId },
      include: { charges: { where: { isVoided: false }, select: { totalAmount: true, isVoided: true } } },
    })
    assertRecordInInstituteScope(account, scopeIds, 'StudentFeeAccount')
    if (account.studentId !== studentId) {
      throw new ApiError(404, 'StudentFeeAccount not found')
    }
    if (account.status === 'SETTLED') {
      throw new ApiError(409, 'Cannot modify installments on a settled fee account')
    }

    const body = validateBody(feeInstallmentsSetSchema, await req.json())
    const totalPayable = computeAccountTotalPayable(account.netAgreedFee, account.charges)

    let summary
    try {
      summary = validateInstallmentSchedule(body.installments, totalPayable)
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid installment schedule')
    }

    const created = await db.$transaction(async (tx) => {
      await lockFeeAccountRow(tx, account.id)

      // Mark previous active installments cancelled to preserve reschedule/schedule history
      await tx.studentFeeInstallment.updateMany({
        where: { feeAccountId: account.id, status: { not: 'CANCELLED' } },
        data: { status: 'CANCELLED', updatedById: auth.userId },
      })

      const rows: Array<Awaited<ReturnType<typeof tx.studentFeeInstallment.create>>> = []
      for (let i = 0; i < body.installments.length; i++) {
        const item = body.installments[i]
        const dueDate = parseCalendarDate(item.dueDate)
        if (!dueDate) {
          throw new ApiError(400, `Invalid dueDate at installment ${i + 1}`)
        }
        const row = await tx.studentFeeInstallment.create({
          data: {
            companyId: account.companyId,
            feeAccountId: account.id,
            studentId: account.studentId,
            courseId: account.courseId,
            sequenceNo: i + 1,
            label: item.label?.trim() || (body.installments.length === 1 ? 'Full Payment' : `Installment ${i + 1}`),
            amount: round(toDecimal(item.amount)),
            dueDate,
            originalDueDate: dueDate,
            status: 'PENDING',
            note: item.note?.trim() || null,
            createdById: auth.userId,
            updatedById: auth.userId,
          },
        })
        rows.push(row)
      }

      await tx.studentFeeAccount.update({
        where: { id: account.id },
        data: {
          paymentPlan: body.installments.length === 1 ? 'FULL' : 'INSTALLMENT',
          updatedById: auth.userId,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_INSTALLMENT_SET, 'StudentFeeAccount', account.id, {
        companyId: account.companyId,
        studentId: account.studentId,
        installmentCount: rows.length,
        totalScheduled: serializeMoney(summary.totalScheduled),
      })

      return rows
    })

    return Response.json(
      {
        ok: true,
        data: created.map((r) => ({
          ...r,
          amount: serializeMoney(r.amount),
          dueDate: r.dueDate.toISOString().slice(0, 10),
          originalDueDate: r.originalDueDate.toISOString().slice(0, 10),
        })),
      },
      { status: 201 }
    )
  })
}
