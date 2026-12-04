import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { loadFullAndFinalCaseForAuth, fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import { assertCaseFinanciallyEditable, recalculateCaseTotals } from '@/lib/settlement/case-service'
import { serializeFullAndFinalCase } from '@/lib/settlement/view'

// DELETE /api/payroll/settlement/[id]/line-items/[lineItemId] - SUPER_ADMIN only
// Manual components are removed (never silently zeroed) and the deletion is audited.
export async function DELETE(
  _req: Request,
  props: { params: Promise<{ id: string; lineItemId: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id, lineItemId } = await props.params
    const scoped = await loadFullAndFinalCaseForAuth(auth, id)

    const updated = await db.$transaction(async (tx) => {
      const row = await tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: scoped.id },
        include: { company: { select: { timezone: true } } },
      })
      assertCaseFinanciallyEditable(row.status)

      const lineItem = await tx.fullAndFinalLineItem.findUnique({
        where: { id: lineItemId },
        select: {
          id: true,
          caseId: true,
          type: true,
          category: true,
          label: true,
          amount: true,
          reason: true,
        },
      })
      if (!lineItem || lineItem.caseId !== row.id) {
        throw new ApiError(404, 'Settlement line item not found')
      }

      await tx.fullAndFinalLineItem.delete({ where: { id: lineItem.id } })

      await recalculateCaseTotals(tx, {
        id: row.id,
        companyId: row.companyId,
        exitDate: row.exitDate,
        overlapPayrollRunId: row.overlapPayrollRunId,
        overlapReviewNote: row.overlapReviewNote,
        overlapReviewedAt: row.overlapReviewedAt,
        overlapReviewedById: row.overlapReviewedById,
        company: row.company,
        finalNet: row.finalNet,
        salaryComputedAt: row.salaryComputedAt,
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.FULL_AND_FINAL_LINE_DELETE,
        'FullAndFinalLineItem',
        lineItem.id,
        {
          caseId: row.id,
          type: lineItem.type,
          category: lineItem.category,
          label: lineItem.label,
          amount: lineItem.amount.toString(),
          reason: lineItem.reason,
        }
      )

      return tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: row.id },
        include: fullAndFinalCaseViewInclude,
      })
    })

    return Response.json({ ok: true, data: serializeFullAndFinalCase(updated, auth.role) })
  })
}
