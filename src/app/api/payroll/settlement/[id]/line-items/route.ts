import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { validateBody, fullAndFinalLineItemCreateSchema } from '@/lib/validation'
import { loadFullAndFinalCaseForAuth, fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import { assertCaseFinanciallyEditable, recalculateCaseTotals } from '@/lib/settlement/case-service'
import { assertLineItemDirection } from '@/lib/settlement/line-items'
import { serializeFullAndFinalCase } from '@/lib/settlement/view'

// POST /api/payroll/settlement/[id]/line-items - SUPER_ADMIN manual component
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await props.params
    const body = validateBody(fullAndFinalLineItemCreateSchema, await req.json())
    const scoped = await loadFullAndFinalCaseForAuth(auth, id)

    try {
      assertLineItemDirection(body.category, body.type)
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid settlement component')
    }

    const updated = await db.$transaction(async (tx) => {
      const row = await tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: scoped.id },
        include: { company: { select: { timezone: true } } },
      })
      assertCaseFinanciallyEditable(row.status)

      const lineItem = await tx.fullAndFinalLineItem.create({
        data: {
          caseId: row.id,
          type: body.type,
          category: body.category,
          label: body.label,
          amount: body.amount,
          reason: body.reason,
          createdById: auth.userId,
        },
      })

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

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.FULL_AND_FINAL_LINE_CREATE, 'FullAndFinalLineItem', lineItem.id, {
        caseId: row.id,
        type: body.type,
        category: body.category,
        label: body.label,
        amount: body.amount.toString(),
        reason: body.reason,
      })

      return tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: row.id },
        include: fullAndFinalCaseViewInclude,
      })
    })

    return Response.json(
      { ok: true, data: serializeFullAndFinalCase(updated, auth.role) },
      { status: 201 }
    )
  })
}
