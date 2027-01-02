import { Prisma } from '@prisma/client'
import { getWorkingDaysInRange } from '@/lib/calendar'
import { computePayslip, PayrollCalculationError, type PayrollLineDraft } from '@/lib/payroll/engine'
import { isEmployedDuring } from '@/lib/payroll/eligibility'
import { loadAttendanceSummary, loadTdsContext } from '@/lib/payroll/inputs'
import { toDecimal } from '@/lib/shared/money'
import { resolveStructure } from '@/lib/payroll/salary'
import { resolveCompanyPayRuleForPeriod } from '@/lib/payroll/policy'
import { exitMonthPayrollPeriod } from './period'

/**
 * Raised when the final-period salary cannot be derived from the configured
 * payroll rules. Messages are deliberately amount-free so they can be stored on
 * the case and shown to HR.
 */
export class SettlementBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SettlementBlockedError'
  }
}

export type FinalSalaryEmployee = Prisma.EmployeeGetPayload<{
  include: {
    assignments: {
      select: { companyId: true; isActive: true; joinedAt: true; endedAt: true }
    }
    salaryStructures: { include: { components: true } }
    salaryRevisions: true
    statutoryProfile: true
  }
}>

export interface FinalSalaryResult {
  draft: PayrollLineDraft
  month: number
  year: number
}

/**
 * Computes the exit-month salary snapshot using ONLY the existing payroll engine
 * (CompanyPayRule + computePayslip). There is no second salary formula and no
 * automatic notice pay, gratuity, bonus, loan/asset recovery or tax logic.
 */
export async function computeFinalPeriodSalary(
  tx: Prisma.TransactionClient,
  params: {
    caseId: string
    company: { id: string; timezone: string }
    employee: FinalSalaryEmployee
    exitDate: Date
  }
): Promise<FinalSalaryResult> {
  const { caseId, company, employee, exitDate } = params
  const period = exitMonthPayrollPeriod(exitDate, company.timezone || 'Asia/Kolkata')
  const { month, year } = period

  const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
  const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))
  const monthEndDay = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0))

  const targetAssignment = employee.assignments.find((a) => a.companyId === company.id)
  const effectiveJoinedAt = targetAssignment?.joinedAt ?? employee.joinedAt
  const effectiveStatus =
    targetAssignment?.endedAt != null ||
    (employee.assignments.length > 1 && targetAssignment?.isActive && employee.status === 'INACTIVE')
      ? 'ACTIVE'
      : employee.status

  if (
    !isEmployedDuring(
      { joinedAt: effectiveJoinedAt, exitDate, status: effectiveStatus },
      monthStart,
      monthEnd
    )
  ) {
    throw new SettlementBlockedError('Employee was not employed during the exit month')
  }

  const resolvedPayRule = await resolveCompanyPayRuleForPeriod(tx, company.id, year, month)
  if (!resolvedPayRule) {
    throw new SettlementBlockedError('Company pay rule is not configured')
  }
  const payRule = resolvedPayRule.raw

  const hasStructure = employee.salaryStructures.length > 0
  if (!hasStructure && toDecimal(employee.baseSalary).lessThanOrEqualTo(0)) {
    throw new SettlementBlockedError('Salary structure is not configured for this employee')
  }

  // Never let a missing/zero-effective structure silently settle as zero.
  const resolved = resolveStructure(employee, month, year, { companyId: company.id })
  if (resolved.gross.isZero()) {
    throw new SettlementBlockedError('Salary structure is not configured for this employee')
  }
  if (resolved.hasAmbiguousOverlap) {
    throw new SettlementBlockedError('Ambiguous overlapping salary structures configured for this employee')
  }
  if (resolved.hasAmbiguousLegacyOwnership) {
    throw new SettlementBlockedError(
      'Ambiguous legacy salary ownership for shared employee: approve a company-scoped salary structure before settlement'
    )
  }

  const timeZone = resolvedPayRule.timezone || company.timezone || 'Asia/Kolkata'

  const summary = await loadAttendanceSummary(tx, {
    employeeId: employee.id,
    companyId: company.id,
    monthStart,
    monthEnd,
    timeZone,
    joinedAt: effectiveJoinedAt,
    exitDate,
  })

  const { previousTdsDeducted, declaredDeductions } = await loadTdsContext(tx, {
    employeeId: employee.id,
    companyId: company.id,
    month,
    year,
    declarations: employee.statutoryProfile?.declarations,
  })

  const workingDaysRes = await getWorkingDaysInRange(company.id, monthStart, monthEndDay, tx)

  try {
    const draft = computePayslip({
      runId: `full-and-final:${caseId}`,
      companyId: company.id,
      month,
      year,
      timeZone,
      employee: {
        ...employee,
        joinedAt: effectiveJoinedAt,
        // The exit month is prorated from the settlement's last working date.
        exitDate,
      },
      payRule,
      summary,
      previousTdsDeducted,
      declaredDeductions,
      totalWorkingDays: workingDaysRes.totalWorkingDays,
    })

    return { draft, month, year }
  } catch (err) {
    if (err instanceof PayrollCalculationError) {
      const message = err.message.toLowerCase()
      if (message.includes('tds regime')) {
        throw new SettlementBlockedError('TDS regime is not configured for this employee')
      }
      if (message.includes('negative net')) {
        throw new SettlementBlockedError(
          'Final-period salary could not be computed because deductions exceed earnings'
        )
      }
      throw new SettlementBlockedError(
        'Final-period salary could not be computed with the configured pay rules'
      )
    }
    throw err
  }
}
