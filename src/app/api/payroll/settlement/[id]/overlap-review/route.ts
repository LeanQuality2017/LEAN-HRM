import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { validateBody, fullAndFinalOverlapReviewSchema } from '@/lib/validation'
import { loadFullAndFinalCaseForAuth, fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import {
  assertCaseFinanciallyEditable,
  recalculateCaseTotals,
  refreshOverlapState,
} from '@/lib/settlement/case-service'
import { serializeFullAndFinalCase } from '@/lib/settlement/view'

// POST /api/payroll/settlement/[id]/overlap-review - SUPER_ADMIN only
// A required, audited note proving the exit-month payroll situation was reviewed.
// It does NOT re-include the final salary: payroll owns the overlapping month.
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await props.params
    const body = validateBody(fullAndFinalOverlapReviewSchema, await req.json())
    const scoped = await loadFullAndFinalCaseForAuth(auth, id)

    const updated = await db.$transaction(async (tx) => {
      const row = await tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: scoped.id },
        include: { company: { select: { timezone: true } } },
      })
      assertCaseFinanciallyEditable(row.status)

      const overlap = await refreshOverlapState(tx, {
        id: row.id,
        companyId: row.companyId,
        exitDate: row.exitDate,
        overlapPayrollRunId: row.overlapPayrollRunId,
        overlapReviewNote: row.overlapReviewNote,
        overlapReviewedAt: row.overlapReviewedAt,
        overlapReviewedById: row.overlapReviewedById,
        company: row.company,
      })
      if (!overlap.run) {
        throw new ApiError(400, 'No exit-month payroll run exists, so an overlap review is not applicable')
      }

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

      const reviewedAt = new Date()
      await tx.fullAndFinalCase.update({
        where: { id: row.id },
        data: {
          overlapReviewRequired: true,
          overlapPayrollRunId: overlap.run.id,
          overlapReviewNote: body.note,
          overlapReviewedAt: reviewedAt,
          overlapReviewedById: auth.userId,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.FULL_AND_FINAL_OVERLAP_REVIEW,
        'FullAndFinalCase',
        row.id,
        {
          companyId: row.companyId,
          payrollRunId: overlap.run.id,
          payrollRunStatus: overlap.run.status,
          payrollRunMonth: overlap.run.month,
          payrollRunYear: overlap.run.year,
          note: body.note,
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
