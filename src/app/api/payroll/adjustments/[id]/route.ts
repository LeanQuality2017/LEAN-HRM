import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { ROLES, PAYROLL_STATUS, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { serializeMoney } from '@/lib/payroll/money'

// DELETE /api/payroll/adjustments/[id] (SUPER_ADMIN, COMPANY_ADMIN only)
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await params
    if (!id) throw new ApiError(400, 'id is required')

    const url = new URL(req.url)
    const rawBody = await req.json().catch(() => ({}))
    const reason = (typeof rawBody?.reason === 'string' ? rawBody.reason : url.searchParams.get('reason') || '').trim()
    if (!reason || reason.length < 3) {
      throw new ApiError(400, 'Reason is required (at least 3 characters) to drop an adjustment')
    }

    const adjustment = await db.payrollAdjustment.findUnique({
      where: { id },
      include: { appliedRun: true },
    })
    if (!adjustment) {
      throw new ApiError(404, 'Payroll adjustment not found')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(adjustment.companyId, scopedIds)

    if (adjustment.status === 'APPLIED') {
      throw new ApiError(400, 'Cannot cancel an applied adjustment')
    }

    if (adjustment.status === 'DROPPED') {
      throw new ApiError(400, 'Adjustment is already cancelled')
    }

    // Cannot drop if target payroll run has already proceeded beyond DRAFT
    if (adjustment.appliedRun && adjustment.appliedRun.status !== PAYROLL_STATUS.DRAFT) {
      throw new ApiError(
        400,
        `Cannot drop adjustment: target payroll run is in ${adjustment.appliedRun.status} status`
      )
    }

    const dropped = await db.$transaction(async (tx) => {
      const updated = await tx.payrollAdjustment.update({
        where: { id },
        data: {
          status: 'DROPPED',
          appliedRunId: null,
        },
      })

      if (adjustment.sourceLatePunchId) {
        await tx.latePunchQueue.update({
          where: { id: adjustment.sourceLatePunchId },
          data: { status: 'DROPPED' },
        })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.ADJUSTMENT_DROP, 'PayrollAdjustment', id, {
        companyId: adjustment.companyId,
        employeeId: adjustment.employeeId,
        type: adjustment.type,
        amount: serializeMoney(adjustment.amount),
        sourceLatePunchId: adjustment.sourceLatePunchId,
        reason,
      })

      return updated
    })

    return Response.json({ ok: true, message: 'Adjustment dropped', data: dropped })
  })
}
