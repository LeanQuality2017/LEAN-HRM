import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds, assertCompanyInScope } from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { ROLES, PAYROLL_STATUS, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { serializeMoney } from '@/lib/payroll/money'
import { lockPayrollRunRow } from '@/lib/attendance/lock'
import { validateBody } from '@/lib/validation'

const adjustmentDropBodySchema = z
  .object({
    reason: z.string().optional(),
  })
  .strict()

const adjustmentDropReasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Reason is required (at least 3 characters) to drop an adjustment'),
})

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
    const rawText = await req.text()
    let bodyReason: string | undefined
    if (rawText.trim().length > 0) {
      let parsed: unknown
      try {
        parsed = JSON.parse(rawText)
      } catch {
        throw new ApiError(400, 'Invalid JSON body')
      }
      bodyReason = validateBody(adjustmentDropBodySchema, parsed).reason
    }
    const { reason } = validateBody(adjustmentDropReasonSchema, {
      reason: bodyReason ?? url.searchParams.get('reason') ?? '',
    })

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
      if (adjustment.appliedRunId) {
        await lockPayrollRunRow(tx, adjustment.appliedRunId)
      }
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "PayrollAdjustment" WHERE id = ${id} FOR UPDATE
      `

      const claimed = await tx.payrollAdjustment.updateMany({
        where: {
          id,
          status: 'PENDING',
          OR: [
            { appliedRunId: null },
            { appliedRun: { status: PAYROLL_STATUS.DRAFT } },
          ],
        },
        data: {
          status: 'DROPPED',
          appliedRunId: null,
        },
      })
      if (claimed.count === 0) {
        throw new ApiError(409, 'Adjustment was already applied, finalized, or dropped')
      }

      const updated = await tx.payrollAdjustment.findUniqueOrThrow({ where: { id } })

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
