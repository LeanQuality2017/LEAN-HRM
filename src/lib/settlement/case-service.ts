import { Prisma, type PrismaClient } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, FULL_AND_FINAL_STATUS } from '@/lib/constants'
import { resolveLegacyCompanyScope } from '@/lib/payroll/eligibility'
import { computeFullAndFinalTotals } from './totals'
import { exitMonthPayrollPeriod } from './period'
import { isFinalSalaryIncludedByOverlap } from './state'

type OverlapDbClient = Prisma.TransactionClient | PrismaClient

export const EDITABLE_SETTLEMENT_STATUSES = [
  FULL_AND_FINAL_STATUS.DRAFT,
  FULL_AND_FINAL_STATUS.PREPARED,
] as const

export const ACTIVE_SETTLEMENT_STATUSES = [
  FULL_AND_FINAL_STATUS.DRAFT,
  FULL_AND_FINAL_STATUS.PREPARED,
  FULL_AND_FINAL_STATUS.APPROVED,
] as const

export interface LockedFullAndFinalCaseRow {
  id: string
  companyId: string
  employeeId: string
  status: string
}

/**
 * Acquires a PostgreSQL FOR UPDATE row lock on a FullAndFinalCase inside an active transaction.
 * Callers MUST acquire lockEmployeeLifecycle(tx, employeeId) FIRST to maintain deterministic
 * global lock ordering across lifecycle, settlement, and payroll operations.
 */
export async function lockFullAndFinalCaseRow(
  tx: Prisma.TransactionClient,
  caseId: string
): Promise<LockedFullAndFinalCaseRow | null> {
  const rows = await tx.$queryRaw<LockedFullAndFinalCaseRow[]>`
    SELECT id, "companyId", "employeeId", status
    FROM "FullAndFinalCase"
    WHERE id = ${caseId}
    FOR UPDATE
  `
  return rows[0] ?? null
}

export interface OverlapCaseRecord {
  id: string
  companyId: string
  employeeId: string
  exitDate: Date
  overlapPayrollRunId: string | null
  overlapReviewNote: string | null
  overlapReviewedAt: Date | null
  overlapReviewedById: string | null
  company: { timezone: string }
}

export interface LegacyPayrollOverlap {
  id: string
  status: string
  month: number
  year: number
}

export interface OverlapRefresh {
  run: { id: string; status: string; month: number; year: number } | null
  legacyPayroll: LegacyPayrollOverlap | null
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
 * Resolves the canonical PayrollRun OR unambiguous standalone legacy Payroll
 * covering the exit month (in the company timezone). Voids any earlier review
 * when the overlapping run changes or when overlap disappears.
 *
 * - When a canonical PayrollRun exists for (companyId, month, year), it owns
 *   the overlap and any legacy Payroll mirror is NOT double-counted.
 * - When no PayrollRun exists for this company and a legacy Payroll row exists
 *   for (employeeId, month, year):
 *   - If another company has an exact canonical PayrollRun mirror with no
 *     legacy payment/edit audit stamped for this company, it is ignored as that
 *     other company's mirror.
 *   - If ownership is ambiguous (divergent mirror, multiple other-company runs,
 *     or multi-company standalone legacy row), fails closed with 409.
 *   - If unambiguously owned by this company, triggers overlap review and
 *     excludes final salary so the same month cannot be paid twice.
 */
export async function refreshOverlapState(
  tx: OverlapDbClient,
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

  let legacyPayroll: LegacyPayrollOverlap | null = null
  if (!run) {
    const legacyRow = await tx.payroll.findUnique({
      where: {
        employeeId_month_year: {
          employeeId: row.employeeId,
          month: period.month,
          year: period.year,
        },
      },
      select: {
        id: true,
        status: true,
        month: true,
        year: true,
        basic: true,
        allowances: true,
        deductions: true,
        netPay: true,
      },
    })

    if (legacyRow) {
      const [employee, otherCompanyLines] = await Promise.all([
        tx.employee.findUnique({
          where: { id: row.employeeId },
          select: {
            joinedAt: true,
            exitDate: true,
            status: true,
            assignments: {
              select: {
                companyId: true,
                isActive: true,
                isPrimary: true,
                joinedAt: true,
                endedAt: true,
              },
            },
          },
        }),
        tx.payrollLine.findMany({
          where: {
            employeeId: row.employeeId,
            run: {
              companyId: { not: row.companyId },
              month: period.month,
              year: period.year,
            },
          },
          select: {
            gross: true,
            deductions: true,
            net: true,
            run: { select: { id: true, companyId: true, status: true } },
          },
        }),
      ])

      if (!employee) {
        throw new ApiError(404, 'Employee not found')
      }

      if (otherCompanyLines.length === 1) {
        const other = otherCompanyLines[0]
        const legacyGross = legacyRow.basic.add(legacyRow.allowances)
        const isExactMirror =
          legacyRow.status === other.run.status &&
          legacyGross.equals(other.gross) &&
          legacyRow.deductions.equals(other.deductions) &&
          legacyRow.netPay.equals(other.net)

        const compALegacyAudit = await tx.auditLog.findFirst({
          where: {
            entity: 'Payroll',
            entityId: legacyRow.id,
            companyId: row.companyId,
            action: { in: [AUDIT_ACTIONS.PAYROLL_PAY, AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT] },
          },
          select: { id: true },
        })

        if (!isExactMirror || compALegacyAudit) {
          throw new ApiError(
            409,
            'Ambiguous legacy payroll ownership for this period: reconcile the standalone payroll record before proceeding with settlement'
          )
        }
        // Unambiguously another company's canonical PayrollRun mirror; not this company's overlap.
      } else if (otherCompanyLines.length > 1) {
        throw new ApiError(
          409,
          'Ambiguous legacy payroll ownership for this period: reconcile the standalone payroll record before proceeding with settlement'
        )
      } else {
        const scope = resolveLegacyCompanyScope(employee.assignments, employee, {
          year: period.year,
          month: period.month,
        })
        if (scope.isAmbiguous || !scope.targetCompanyId || scope.targetCompanyId !== row.companyId) {
          throw new ApiError(
            409,
            'Ambiguous legacy payroll ownership for this period: reconcile the standalone payroll record before proceeding with settlement'
          )
        }
        legacyPayroll = {
          id: legacyRow.id,
          status: legacyRow.status,
          month: legacyRow.month,
          year: legacyRow.year,
        }
      }
    }
  }

  const reviewRequired = run !== null || legacyPayroll !== null
  const runChanged = (run?.id ?? null) !== row.overlapPayrollRunId
  const hasReview =
    row.overlapReviewedAt !== null ||
    row.overlapReviewedById !== null ||
    row.overlapReviewNote !== null
  const reviewCleared = hasReview && (!reviewRequired || runChanged)

  const data: OverlapRefresh['data'] = {
    overlapReviewRequired: reviewRequired,
    overlapPayrollRunId: run?.id ?? null,
  }
  if (reviewCleared) {
    data.overlapReviewNote = null
    data.overlapReviewedAt = null
    data.overlapReviewedById = null
  }

  return { run, legacyPayroll, reviewRequired, reviewCleared, data }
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
  },
  options?: { allowedStatuses?: ReadonlyArray<string> }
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

  if (options?.allowedStatuses && options.allowedStatuses.length > 0) {
    const upd = await tx.fullAndFinalCase.updateMany({
      where: { id: row.id, status: { in: [...options.allowedStatuses] } },
      data,
    })
    if (upd.count === 0) {
      throw new ApiError(409, 'Settlement case status changed concurrently. Refresh and try again.')
    }
  } else {
    await tx.fullAndFinalCase.update({
      where: { id: row.id },
      data,
    })
  }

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
