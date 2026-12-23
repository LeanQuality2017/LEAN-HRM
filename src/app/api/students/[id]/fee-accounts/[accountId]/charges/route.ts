import { db } from '@/lib/db'
import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { computeAccountTotalPayable, computeOptionalChargeTotals } from '@/lib/institute/fee-calculations'
import { getCapExposure, lockFeeAccountRow } from '@/lib/institute/fee-ledger'
import { assertRecordInInstituteScope, getInstituteScope } from '@/lib/institute/scope'
import { serializeMoney } from '@/lib/shared/money'
import { feeChargeCreateSchema, feeChargeVoidSchema, validateBody } from '@/lib/validation'

// POST /api/students/[id]/fee-accounts/[accountId]/charges - add optional charge (COMPANY_ADMIN / SUPER_ADMIN)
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

    const account = await db.studentFeeAccount.findUnique({ where: { id: accountId } })
    assertRecordInInstituteScope(account, scopeIds, 'StudentFeeAccount')
    if (account.studentId !== studentId) {
      throw new ApiError(404, 'StudentFeeAccount not found')
    }
    if (account.status === 'SETTLED') {
      throw new ApiError(409, 'Cannot add charges to a settled fee account')
    }

    const body = validateBody(feeChargeCreateSchema, await req.json())
    let calc
    try {
      calc = computeOptionalChargeTotals({
        amount: body.amount,
        gstMode: body.gstMode,
        gstRate: body.gstRate ?? '0',
      })
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid charge calculation')
    }

    const charge = await db.$transaction(async (tx) => {
      await lockFeeAccountRow(tx, account.id)
      const created = await tx.studentFeeCharge.create({
        data: {
          companyId: account.companyId,
          feeAccountId: account.id,
          studentId: account.studentId,
          courseId: account.courseId,
          category: body.category,
          label: body.label,
          amount: calc.amount,
          gstMode: calc.gstMode,
          gstRate: calc.gstRate,
          gstAmount: calc.gstAmount,
          totalAmount: calc.totalAmount,
          note: body.note ?? null,
          createdById: auth.userId,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_CHARGE_CREATE, 'StudentFeeCharge', created.id, {
        companyId: account.companyId,
        studentId: account.studentId,
        feeAccountId: account.id,
        category: body.category,
        totalAmount: serializeMoney(calc.totalAmount),
      })
      return created
    })

    return Response.json(
      {
        ok: true,
        data: {
          ...charge,
          amount: serializeMoney(charge.amount),
          gstRate: serializeMoney(charge.gstRate),
          gstAmount: serializeMoney(charge.gstAmount),
          totalAmount: serializeMoney(charge.totalAmount),
        },
      },
      { status: 201 }
    )
  })
}

// PATCH /api/students/[id]/fee-accounts/[accountId]/charges - soft-void optional charge (SUPER_ADMIN only)
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; accountId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isInstituteEnabled()) {
      throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
    }
    const { id: studentId, accountId } = await context.params
    const body = validateBody(feeChargeVoidSchema, await req.json())

    const account = await db.studentFeeAccount.findUnique({ where: { id: accountId } })
    assertRecordInInstituteScope(account, null, 'StudentFeeAccount')
    if (account.studentId !== studentId) {
      throw new ApiError(404, 'StudentFeeAccount not found')
    }

    const updated = await db.$transaction(async (tx) => {
      await lockFeeAccountRow(tx, account.id)
      const charge = await tx.studentFeeCharge.findUnique({ where: { id: body.chargeId } })
      if (!charge || charge.feeAccountId !== account.id) {
        throw new ApiError(404, 'Charge not found')
      }
      if (charge.isVoided) {
        throw new ApiError(409, 'Charge is already voided')
      }

      const otherCharges = await tx.studentFeeCharge.findMany({
        where: { feeAccountId: account.id, isVoided: false, id: { not: charge.id } },
        select: { totalAmount: true, isVoided: true },
      })
      const nextTotal = computeAccountTotalPayable(account.netAgreedFee, otherCharges)
      const exposure = await getCapExposure(tx, account.studentId, account.courseId)
      if (nextTotal.lt(exposure)) {
        throw new ApiError(409, 'Cannot void charge because total collected/pending payments exceed the reduced payable amount')
      }

      const voided = await tx.studentFeeCharge.update({
        where: { id: charge.id },
        data: {
          isVoided: true,
          voidedAt: new Date(),
          voidedById: auth.userId,
          voidReason: body.reason,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FEE_CHARGE_VOID, 'StudentFeeCharge', voided.id, {
        companyId: account.companyId,
        studentId: account.studentId,
        feeAccountId: account.id,
        reason: body.reason,
        totalAmount: serializeMoney(voided.totalAmount),
      })

      return voided
    })

    return Response.json({
      ok: true,
      data: { ...updated, amount: serializeMoney(updated.amount), totalAmount: serializeMoney(updated.totalAmount) },
    })
  })
}
