import { Prisma } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { FULL_AND_FINAL_STATUS } from '@/lib/constants'
import { computeFullAndFinalTotals } from './totals'
import { exitMonthPayrollPeriod } from './period'
import { isFinalSalaryIncludedByOverlap } from './state'

export interface OverlapCaseRecord {
  id: string
  companyId: string
  exitDate: Date
  overlapPayrollRunId: string | null
  overlapReviewNote: string | null
  overlapReviewedAt: Date | null
  overlapReviewedById: string | null
  company: { timezone: string }
}

export interface OverlapRefresh {
  run: { id: string; status: string; month: number; year: number } | null
  reviewRequired: boolean
  reviewCleared: boolean
  data: {
    overlapReviewRequired: boolean
    overlapPayrollRunId: string | null
    overlapReviewNote?: null
    overlapReviewedAt?: null
    overlapReviewedById?: null
  }
}

/**
 * Resolves the PayrollRun (if any) covering the exit month, in the company
 * timezone, and voids any earlier review when the overlapping run changes or
 * disappears. A review is only ever valid for the exact run it reviewed.
 */
export async function refreshOverlapState(
  tx: Prisma.TransactionClient,
  row: OverlapCaseRecord
): Promise<OverlapRefresh> {
  const period = exitMonthPayrollPeriod(row.exitDate, row.company.timezone || 'Asia/Kolkata')
  const run = await tx.payrollRun.findUnique({
    where: {
      companyId_month_year: {
        companyId: row.companyId,
        month: period.month,
        year: period.year,
      },
    },
    select: { id: true, status: true, month: true, year: true },
  })

  const reviewRequired = run !== null
  const runChanged = (run?.id ?? null) !== row.overlapPayrollRunId
  const hasReview = row.overlapReviewedAt !== null || row.overlapReviewedById !== null || row.overlapReviewNote !== null
  const reviewCleared = hasReview && (run === null || runChanged)

  const data: OverlapRefresh['data'] = {
    overlapReviewRequired: reviewRequired,
    overlapPayrollRunId: run?.id ?? null,
  }
  if (reviewCleared) {
    data.overlapReviewNote = null
    data.overlapReviewedAt = null
    data.overlapReviewedById = null
  }

  return { run, reviewRequired, reviewCleared, data }
}

/**
 * Recomputes settlement totals from the stored final-salary snapshot plus manual
 * lines. The snapshot is only counted when no exit-month payroll run exists, so
 * the same salary can never be paid twice. Must run inside the caller's
 * transaction and be applied on every mutation and every status transition.
 */
export async function recalculateCaseTotals(
  tx: Prisma.TransactionClient,
  row: OverlapCaseRecord & {
    finalNet: Prisma.Decimal | null
    salaryComputedAt: Date | null
    status?: string
    finalSalaryIncluded?: boolean
  }
): Promise<{
  totalAdditions: Prisma.Decimal
  totalDeductions: Prisma.Decimal
  netPayable: Prisma.Decimal
  recoverableBalance: Prisma.Decimal
  finalSalaryIncluded: boolean
  overlapReviewRequired: boolean
  overlapPayrollRunId: string | null
  overlapReviewedAt: Date | null
  overlapReviewedById: string | null
}> {
  const overlap = await refreshOverlapState(tx, row)
  const lineItems = await tx.fullAndFinalLineItem.findMany({
    where: { caseId: row.id },
    select: { type: true, amount: true },
  })

  // Once a case is APPROVED with finalSalaryIncluded=false, deleting the
  // overlapping PayrollRun before PAID must not silently inflate netPayable.
  const lockFinalSalaryExclusion =
    row.status === FULL_AND_FINAL_STATUS.APPROVED && row.finalSalaryIncluded === false
  const finalSalaryIncluded = lockFinalSalaryExclusion
    ? false
    : isFinalSalaryIncludedByOverlap({
        salaryComputedAt: row.salaryComputedAt,
        overlapReviewRequired: overlap.reviewRequired,
      })

  const totals = computeFullAndFinalTotals(
    finalSalaryIncluded ? row.finalNet : null,
    lineItems
  )

  const data = {
    ...overlap.data,
    finalSalaryIncluded,
    ...totals,
  }

  await tx.fullAndFinalCase.update({
    where: { id: row.id },
    data,
  })

  return {
    ...data,
    overlapReviewedAt: overlap.reviewCleared ? null : row.overlapReviewedAt,
    overlapReviewedById: overlap.reviewCleared ? null : row.overlapReviewedById,
  }
}

/**
 * Financial edits are allowed only before approval. APPROVED and PAID cases are
 * immutable snapshots of what was authorised and paid.
 */
export function assertCaseFinanciallyEditable(status: string): void {
  if (status !== FULL_AND_FINAL_STATUS.DRAFT && status !== FULL_AND_FINAL_STATUS.PREPARED) {
    throw new ApiError(400, `Settlement case is ${status} and can no longer be changed`)
  }
}

export function assertCaseNotPaid(status: string): void {
  if (status === FULL_AND_FINAL_STATUS.PAID) {
    throw new ApiError(400, 'Paid settlement cases are immutable')
  }
}
