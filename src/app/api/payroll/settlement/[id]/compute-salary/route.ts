import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { logAudit } from '@/lib/audit'
import { loadFullAndFinalCaseForAuth, fullAndFinalCaseViewInclude } from '@/lib/settlement/case-access'
import {
  assertCaseFinanciallyEditable,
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
      const row = await tx.fullAndFinalCase.findUniqueOrThrow({
        where: { id: scoped.id },
        include: { company: { select: { timezone: true } } },
      })
      assertCaseFinanciallyEditable(row.status)

      const employee = await tx.employee.findUnique({
        where: { id: row.employeeId },
        include: {
          assignments: { select: { companyId: true } },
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

        await tx.fullAndFinalCase.update({
          where: { id: row.id },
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

        const totals = await recalculateCaseTotals(tx, {
          id: row.id,
          companyId: row.companyId,
          exitDate: row.exitDate,
          overlapPayrollRunId: row.overlapPayrollRunId,
          overlapReviewNote: row.overlapReviewNote,
          overlapReviewedAt: row.overlapReviewedAt,
          overlapReviewedById: row.overlapReviewedById,
          company: row.company,
          finalNet: draft.net,
          salaryComputedAt: computedAt,
        })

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
          }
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
        await tx.fullAndFinalCase.update({
          where: { id: row.id },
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
        await recalculateCaseTotals(tx, {
          id: row.id,
          companyId: row.companyId,
          exitDate: row.exitDate,
          overlapPayrollRunId: row.overlapPayrollRunId,
          overlapReviewNote: row.overlapReviewNote,
          overlapReviewedAt: row.overlapReviewedAt,
          overlapReviewedById: row.overlapReviewedById,
          company: row.company,
          finalNet: null,
          salaryComputedAt: null,
        })
        await logAudit(
          tx,
          auth.userId,
          AUDIT_ACTIONS.FULL_AND_FINAL_SALARY_COMPUTE,
          'FullAndFinalCase',
          row.id,
          { blocked: true, reason: err.message }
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
