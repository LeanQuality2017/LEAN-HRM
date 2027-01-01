import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { lockPayrollPeriod } from '@/lib/attendance/lock'
import { lockEmployeeLifecycle } from '@/lib/employees/lifecycle-service'
import { exitMonthPayrollPeriod } from '@/lib/settlement/period'
import { loadFullAndFinalCaseForAuth, fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import {
  EDITABLE_SETTLEMENT_STATUSES,
  assertCaseFinanciallyEditable,
  lockFullAndFinalCaseRow,
  recalculateCaseTotals,
} from '@/lib/settlement/case-service'
import { SettlementBlockedError, computeFinalPeriodSalary } from '@/lib/settlement/final-salary'
import { serializeFullAndFinalCase } from '@/lib/settlement/view'

// POST /api/payroll/settlement/[id]/compute-salary - SUPER_ADMIN only
// Uses the existing payroll engine and CompanyPayRule. No second formula.
export async function POST(_req: Request, props: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await props.params
    const scoped = await loadFullAndFinalCaseForAuth(auth, id)

    const result = await db.$transaction(async (tx) => {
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

      const employee = await tx.employee.findUnique({
        where: { id: row.employeeId },
        include: {
          assignments: {
            select: { companyId: true, isActive: true, joinedAt: true, endedAt: true },
          },
          salaryStructures: { include: { components: true } },
          salaryRevisions: true,
          statutoryProfile: true,
        },
      })
      if (!employee) {
        throw new ApiError(404, 'Employee not found')
      }

      try {
        const { draft, month, year } = await computeFinalPeriodSalary(tx, {
          caseId: row.id,
          company: { id: row.companyId, timezone: row.company.timezone },
          employee,
          exitDate: row.exitDate,
        })
        const computedAt = new Date()

        const saveRes = await tx.fullAndFinalCase.updateMany({
          where: { id: row.id, status: { in: [...EDITABLE_SETTLEMENT_STATUSES] } },
          data: {
            finalGross: draft.gross,
            finalDeductions: draft.deductions,
            finalStatutory: draft.statutory,
            finalTds: draft.tds,
            finalNet: draft.net,
            daysPaid: draft.daysPaid,
            lopDays: draft.lopDays,
            componentBreakdown: draft.componentBreakdown,
            salaryMonth: month,
            salaryYear: year,
            salaryComputedAt: computedAt,
            blockReason: null,
          },
        })
        if (saveRes.count === 0) {
          throw new ApiError(409, 'Settlement case status changed concurrently. Refresh and try again.')
        }

        const totals = await recalculateCaseTotals(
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
            finalNet: draft.net,
            salaryComputedAt: computedAt,
          },
          { allowedStatuses: EDITABLE_SETTLEMENT_STATUSES }
        )

        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.FULL_AND_FINAL_SALARY_COMPUTE,
          'FullAndFinalCase',
          row.id,
          {
            companyId: row.companyId,
            employeeId: row.employeeId,
            month,
            year,
            finalGross: draft.gross.toString(),
            finalNet: draft.net.toString(),
            finalSalaryIncluded: totals.finalSalaryIncluded,
          },
          { companyId: row.companyId }
        )

        return {
          blocked: false as const,
          row: await tx.fullAndFinalCase.findUniqueOrThrow({
            where: { id: row.id },
            include: fullAndFinalCaseViewInclude,
          }),
        }
      } catch (err) {
        if (!(err instanceof SettlementBlockedError)) {
          throw err
        }

        // Persist a safe, amount-free block and clear the snapshot so no stale
        // figures can be approved. The transaction commits; the caller gets 422.
        const clearRes = await tx.fullAndFinalCase.updateMany({
          where: { id: row.id, status: { in: [...EDITABLE_SETTLEMENT_STATUSES] } },
          data: {
            blockReason: err.message,
            finalGross: null,
            finalDeductions: null,
            finalStatutory: null,
            finalTds: null,
            finalNet: null,
            daysPaid: null,
            lopDays: null,
            componentBreakdown: null,
            salaryMonth: null,
            salaryYear: null,
            salaryComputedAt: null,
          },
        })
        if (clearRes.count === 0) {
          throw new ApiError(409, 'Settlement case status changed concurrently. Refresh and try again.')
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
            finalNet: null,
            salaryComputedAt: null,
          },
          { allowedStatuses: EDITABLE_SETTLEMENT_STATUSES }
        )
        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.FULL_AND_FINAL_SALARY_COMPUTE,
          'FullAndFinalCase',
          row.id,
          { companyId: row.companyId, blocked: true, reason: err.message },
          { companyId: row.companyId }
        )

        return { blocked: true as const, reason: err.message }
      }
    })

    if (result.blocked) {
      throw new ApiError(422, result.reason)
    }

    return Response.json({
      ok: true,
      data: serializeFullAndFinalCase(result.row, auth.role),
    })
  })
}
