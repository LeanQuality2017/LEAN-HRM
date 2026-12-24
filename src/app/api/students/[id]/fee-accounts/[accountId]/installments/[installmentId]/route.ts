import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { lockFeeAccountRow } from '@/lib/institute/fee-ledger'
import { assertRecordInInstituteScope, getInstituteScope } from '@/lib/institute/scope'
import { parseCalendarDate } from '@/lib/institute/student-validation'
import { serializeMoney } from '@/lib/shared/money'
import { feeInstallmentRescheduleSchema, validateBody } from '@/lib/validation'

// PATCH /api/students/[id]/fee-accounts/[accountId]/installments/[installmentId] - reschedule with append-only history
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; accountId: string; installmentId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const scopeIds = await getInstituteScope(auth)
    const { id: studentId, accountId, installmentId } = await context.params

    const account = await db.studentFeeAccount.findUnique({ where: { id: accountId } })
    assertRecordInInstituteScope(account, scopeIds, 'StudentFeeAccount')
    if (account.studentId !== studentId) {
      throw new ApiError(404, 'StudentFeeAccount not found')
    }
    if (account.status === 'SETTLED') {
      throw new ApiError(409, 'Cannot reschedule installments on a settled fee account')
    }

    const body = validateBody(feeInstallmentRescheduleSchema, await req.json())
    const nextDueDate = parseCalendarDate(body.dueDate)
    if (!nextDueDate) {
      throw new ApiError(400, 'Invalid dueDate')
    }

    const updated = await db.$transaction(async (tx) => {
      await lockFeeAccountRow(tx, account.id)
      const inst = await tx.studentFeeInstallment.findUnique({ where: { id: installmentId } })
      if (!inst || inst.feeAccountId !== account.id) {
        throw new ApiError(404, 'Installment not found')
      }
      if (inst.status === 'CANCELLED') {
        throw new ApiError(409, 'Cancelled installments cannot be rescheduled')
      }

      const prevKey = inst.dueDate.toISOString().slice(0, 10)
      if (prevKey === body.dueDate) {
        throw new ApiError(400, 'New due date must differ from current due date')
      }

      const historyArray = Array.isArray(inst.rescheduleHistory)
        ? [...inst.rescheduleHistory]
        : []
      historyArray.push({
        fromDueDate: prevKey,
        toDueDate: body.dueDate,
        reason: body.reason,
        changedById: auth.userId,
        changedAt: new Date().toISOString(),
      })

      const row = await tx.studentFeeInstallment.update({
        where: { id: inst.id },
        data: {
          dueDate: nextDueDate,
          rescheduleHistory: historyArray as Prisma.InputJsonValue,
          updatedById: auth.userId,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_INSTALLMENT_RESCHEDULE, 'StudentFeeInstallment', inst.id, {
        companyId: account.companyId,
        studentId: account.studentId,
        feeAccountId: account.id,
        fromDueDate: prevKey,
        toDueDate: body.dueDate,
        reason: body.reason,
      })

      return row
    })

    return Response.json({
      ok: true,
      data: {
        ...updated,
        amount: serializeMoney(updated.amount),
        dueDate: updated.dueDate.toISOString().slice(0, 10),
        originalDueDate: updated.originalDueDate.toISOString().slice(0, 10),
      },
    })
  })
}
