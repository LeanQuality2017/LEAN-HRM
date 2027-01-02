import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, parseJsonBody } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { validateBody, fullAndFinalOverlapReviewSchema } from '@/lib/validation'
import { lockPayrollPeriod } from '@/lib/attendance/lock'
import { lockEmployeeLifecycle } from '@/lib/employees/lifecycle-service'
import { exitMonthPayrollPeriod } from '@/lib/settlement/period'
import { loadFullAndFinalCaseForAuth, fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import {
  EDITABLE_SETTLEMENT_STATUSES,
  assertCaseFinanciallyEditable,
  lockFullAndFinalCaseRow,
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
    const body = validateBody(fullAndFinalOverlapReviewSchema, await parseJsonBody(req))
    const scoped = await loadFullAndFinalCaseForAuth(auth, id)

    const updated = await db.$transaction(async (tx) => {
      // Global lock order: lockEmployeeLifecycle(employeeId) -> FullAndFinalCase FOR UPDATE
      await lockEmployeeLifecycle(tx, scoped.employeeId)
      const locked = await lockFullAndFinalCaseRow(tx, scoped.id)
      if (!locked) {
        throw new ApiError(404, 'Settlement case not found')
      }
      if (locked.companyId !== scoped.companyId || locked.employeeId !== scoped.employeeId) {
        throw new ApiError(409, 'Settlement case ownership changed concurrently. Refresh and try again.')
      }

      const row = await tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: locked.id },
        include: { company: { select: { timezone: true } } },
      })
      const period = exitMonthPayrollPeriod(row.exitDate, row.company.timezone || 'Asia/Kolkata')
      await lockPayrollPeriod(tx, row.companyId, period.year, period.month)
      assertCaseFinanciallyEditable(row.status)

      const overlap = await refreshOverlapState(tx, {
        id: row.id,
        companyId: row.companyId,
        employeeId: row.employeeId,
        exitDate: row.exitDate,
        overlapPayrollRunId: row.overlapPayrollRunId,
        overlapReviewNote: row.overlapReviewNote,
        overlapReviewedAt: row.overlapReviewedAt,
        overlapReviewedById: row.overlapReviewedById,
        company: row.company,
      })
      if (!overlap.run && !overlap.legacyPayroll) {
        throw new ApiError(
          400,
          'No exit-month payroll run or legacy payroll record exists, so an overlap review is not applicable'
        )
      }

      await recalculateCaseTotals(
        tx,
        {
          id: row.id,
          companyId: row.companyId,
          employeeId: row.employeeId,
          exitDate: row.exitDate,
          overlapPayrollRunId: row.overlapPayrollRunId,
          overlapReviewNote: row.overlapReviewNote,
          overlapReviewedAt: row.overlapReviewedAt,
          overlapReviewedById: row.overlapReviewedById,
          company: row.company,
          finalNet: row.finalNet,
          salaryComputedAt: row.salaryComputedAt,
        },
        { allowedStatuses: EDITABLE_SETTLEMENT_STATUSES }
      )

      const reviewedAt = new Date()
      const revUpd = await tx.fullAndFinalCase.updateMany({
        where: { id: row.id, status: { in: [...EDITABLE_SETTLEMENT_STATUSES] } },
        data: {
          overlapReviewRequired: true,
          overlapPayrollRunId: overlap.run ? overlap.run.id : null,
          overlapReviewNote: body.note,
          overlapReviewedAt: reviewedAt,
          overlapReviewedById: auth.userId,
        },
      })
      if (revUpd.count === 0) {
        throw new ApiError(409, 'Settlement case status changed concurrently. Refresh and try again.')
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.FULL_AND_FINAL_OVERLAP_REVIEW,
        'FullAndFinalCase',
        row.id,
        {
          companyId: row.companyId,
          ...(overlap.run
            ? {
                payrollRunId: overlap.run.id,
                payrollRunStatus: overlap.run.status,
                payrollRunMonth: overlap.run.month,
                payrollRunYear: overlap.run.year,
              }
            : {
                legacyPayrollId: overlap.legacyPayroll!.id,
                legacyPayrollStatus: overlap.legacyPayroll!.status,
                legacyPayrollMonth: overlap.legacyPayroll!.month,
                legacyPayrollYear: overlap.legacyPayroll!.year,
              }),
          note: body.note,
        },
        { companyId: row.companyId }
      )

      return tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: row.id },
        include: fullAndFinalCaseViewInclude,
      })
    })

    return Response.json({ ok: true, data: serializeFullAndFinalCase(updated, auth.role) })
  })
}
