import { Prisma } from '@prisma/client'
import { ApiError } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { getWorkingDaysInRange } from '@/lib/calendar'
import { AUDIT_ACTIONS, PAYROLL_STATUS } from '@/lib/constants'
import { lockPayrollRunRow } from '@/lib/attendance/lock'
import { isEmployedDuring } from '@/lib/payroll/eligibility'
import { computePayslip, PayrollCalculationError } from '@/lib/payroll/engine'
import { loadAttendanceSummary, loadTdsContext } from '@/lib/payroll/inputs'
import { parseEarningsBreakdown } from '@/lib/payroll/money'
import { resolveCompanyPayRuleForPeriod } from '@/lib/payroll/policy'

const ZERO = new Prisma.Decimal('0.00')

export interface DraftRecalcRun {
  id: string
  companyId: string
  month: number
  year: number
  status: string
}

export interface DraftRecalcResult {
  recalculated: boolean
  reason?: 'NON_DRAFT_RUN' | 'NO_LINE' | 'MANUAL_LINE' | 'NOT_EMPLOYED'
  lineId?: string
  gross?: Prisma.Decimal
  deductions?: Prisma.Decimal
  statutory?: Prisma.Decimal
  tds?: Prisma.Decimal
  net?: Prisma.Decimal
}

export function isManualPayrollLine(line: {
  isManual?: boolean | null
  componentBreakdown?: string | null
}): boolean {
  if (line.isManual) return true
  if (!line.componentBreakdown) return false
  try {
    const parsed = JSON.parse(line.componentBreakdown) as { isManual?: unknown }
    return parsed?.isManual === true
  } catch {
    return false
  }
}

export interface AppliedAdjustmentSummary {
  additions: Prisma.Decimal
  deductions: Prisma.Decimal
  items: Array<{ id: string; type: string; reason: string; amount: string }>
}

/**
 * Computes total additions/deductions from a list of PayrollAdjustment rows
 * using Decimal arithmetic, deduplicated by adjustment ID.
 */
export function summarizeAdjustments(
  adjustments: ReadonlyArray<{
    id: string
    type: string
    reason: string
    amount: Prisma.Decimal | string | number
  }>
): AppliedAdjustmentSummary {
  const seen = new Set<string>()
  let additions = ZERO
  let deductions = ZERO
  const items: Array<{ id: string; type: string; reason: string; amount: string }> = []

  for (const adj of adjustments) {
    if (seen.has(adj.id)) continue
    seen.add(adj.id)
    const adjAmt = new Prisma.Decimal(adj.amount.toString())
    if (adj.type === 'ADDITION') {
      additions = additions.add(adjAmt)
    } else if (adj.type === 'DEDUCTION') {
      deductions = deductions.add(adjAmt)
    }
    items.push({
      id: adj.id,
      type: adj.type,
      reason: adj.reason,
      amount: adjAmt.toString(),
    })
  }

  return { additions, deductions, items }
}

/**
 * Recalculates a single employee's PayrollLine, AttendanceSummary, PayrollRun totals,
 * and unambiguous non-PAID legacy Payroll row inside an existing transaction.
 *
 * Strictly scoped to DRAFT runs. Never mutates LOCKED, PROCESSED, or PAID payroll.
 * Throws ApiError on calculation failures so the caller's transaction rolls back atomically.
 */
export async function recalculateDraftEmployeeLine(
  tx: Prisma.TransactionClient,
  params: {
    run: DraftRecalcRun
    employeeId: string
    userId: string
    trigger?: string
  }
): Promise<DraftRecalcResult> {
  const { employeeId, userId, trigger } = params

  // Always lock and re-read the authoritative PayrollRun row inside the transaction;
  // never trust a caller-supplied pre-transaction status snapshot.
  const lockedRun = await lockPayrollRunRow(tx, params.run.id)
  if (!lockedRun || lockedRun.status !== PAYROLL_STATUS.DRAFT) {
    return { recalculated: false, reason: 'NON_DRAFT_RUN' }
  }
  const run = lockedRun

  const existingLine = await tx.payrollLine.findUnique({
    where: {
      runId_employeeId: {
        runId: run.id,
        employeeId,
      },
    },
  })
  if (!existingLine) {
    return { recalculated: false, reason: 'NO_LINE' }
  }

  if (isManualPayrollLine(existingLine)) {
    return { recalculated: false, reason: 'MANUAL_LINE' }
  }

  const comp = await tx.company.findUnique({
    where: { id: run.companyId },
    select: { id: true, timezone: true },
  })
  if (!comp) {
    throw new ApiError(404, 'Company not found')
  }
  const resolvedPayRule = await resolveCompanyPayRuleForPeriod(
    tx,
    run.companyId,
    run.year,
    run.month
  )
  if (!resolvedPayRule) {
    throw new ApiError(400, 'Company pay rule is not configured')
  }

  const employee = await tx.employee.findUnique({
    where: { id: employeeId },
    include: {
      user: { select: { name: true, email: true } },
      assignments: { select: { companyId: true } },
      salaryStructures: {
        include: { components: true },
        orderBy: { effectiveFrom: 'desc' },
      },
      salaryRevisions: { orderBy: { effectiveFrom: 'desc' } },
      statutoryProfile: true,
    },
  })
  if (!employee || !employee.assignments.some((a) => a.companyId === run.companyId)) {
    throw new ApiError(403, 'Forbidden: employee is not assigned to this payroll company')
  }

  const monthStart = new Date(Date.UTC(run.year, run.month - 1, 1, 0, 0, 0, 0))
  const monthEnd = new Date(Date.UTC(run.year, run.month, 0, 23, 59, 59, 999))
  const monthEndDay = new Date(Date.UTC(run.year, run.month, 0, 0, 0, 0, 0))

  if (!isEmployedDuring(employee, monthStart, monthEnd)) {
    return { recalculated: false, reason: 'NOT_EMPLOYED' }
  }

  const workingDaysRes = await getWorkingDaysInRange(run.companyId, monthStart, monthEndDay, tx)
  const timeZone = resolvedPayRule.timezone || comp.timezone || 'Asia/Kolkata'

  let attendanceCounts: Awaited<ReturnType<typeof loadAttendanceSummary>>
  try {
    attendanceCounts = await loadAttendanceSummary(tx, {
      employeeId: employee.id,
      companyId: run.companyId,
      monthStart,
      monthEnd,
      timeZone,
      joinedAt: employee.joinedAt,
      exitDate: employee.exitDate,
    })
  } catch (err) {
    if (err instanceof PayrollCalculationError) {
      throw new ApiError(400, `Draft payroll recalculation failed: ${err.message}`)
    }
    throw err
  }

  const summary = await tx.attendanceSummary.upsert({
    where: {
      employeeId_companyId_month_year: {
        employeeId: employee.id,
        companyId: run.companyId,
        month: run.month,
        year: run.year,
      },
    },
    create: {
      employeeId: employee.id,
      companyId: run.companyId,
      month: run.month,
      year: run.year,
      presentDays: attendanceCounts.presentDays,
      lopDays: attendanceCounts.lopDays,
      otHours: attendanceCounts.otHours,
    },
    update: {
      presentDays: attendanceCounts.presentDays,
      lopDays: attendanceCounts.lopDays,
      otHours: attendanceCounts.otHours,
    },
  })

  const { previousTdsDeducted, declaredDeductions } = await loadTdsContext(tx, {
    employeeId: employee.id,
    companyId: run.companyId,
    month: run.month,
    year: run.year,
    declarations: employee.statutoryProfile?.declarations,
    excludeRunId: run.id,
  })

  let draft: ReturnType<typeof computePayslip>
  try {
    draft = computePayslip({
      runId: run.id,
      companyId: run.companyId,
      month: run.month,
      year: run.year,
      employee,
      payRule: resolvedPayRule.raw,
      summary,
      previousTdsDeducted,
      declaredDeductions,
      totalWorkingDays: workingDaysRes.totalWorkingDays,
    })
  } catch (err) {
    if (err instanceof PayrollCalculationError) {
      throw new ApiError(400, `Draft payroll recalculation failed: ${err.message}`)
    }
    throw err
  }

  // Preserve adjustments already applied to this draft run without duplicating or dropping them
  const appliedAdjustments = await tx.payrollAdjustment.findMany({
    where: {
      companyId: run.companyId,
      employeeId: employee.id,
      status: 'APPLIED',
      appliedRunId: run.id,
    },
  })
  const adjSummary = summarizeAdjustments(appliedAdjustments)

  const finalGross = draft.gross.add(adjSummary.additions)
  const finalDeductions = draft.deductions.add(adjSummary.deductions)
  const finalNet = finalGross.sub(finalDeductions)

  if (finalNet.isNegative()) {
    throw new ApiError(
      400,
      `Draft payroll recalculation failed: negative net salary for employee ${employee.employeeCode} (Net: ₹${finalNet.toString()})`
    )
  }

  let finalComponentBreakdown = draft.componentBreakdown
  if (adjSummary.items.length > 0) {
    const parsed = JSON.parse(draft.componentBreakdown) as Record<string, unknown>
    parsed.adjustments = adjSummary.items
    finalComponentBreakdown = JSON.stringify(parsed)
  }

  const updatedLine = await tx.payrollLine.update({
    where: {
      runId_employeeId: {
        runId: run.id,
        employeeId: employee.id,
      },
    },
    data: {
      gross: finalGross,
      deductions: finalDeductions,
      statutory: draft.statutory,
      tds: draft.tds,
      net: finalNet,
      daysPaid: draft.daysPaid,
      lopDays: draft.lopDays,
      componentBreakdown: finalComponentBreakdown,
    },
  })

  // Keep unambiguous, non-PAID legacy Payroll row in sync using authoritative BASIC breakdown
  const otherCompanyLine = await tx.payrollLine.findFirst({
    where: {
      employeeId: employee.id,
      run: {
        companyId: { not: run.companyId },
        month: run.month,
        year: run.year,
      },
    },
    select: { id: true },
  })
  const existingLegacy = await tx.payroll.findUnique({
    where: {
      employeeId_month_year: {
        employeeId: employee.id,
        month: run.month,
        year: run.year,
      },
    },
    select: { id: true, status: true },
  })

  if (existingLegacy && !otherCompanyLine && existingLegacy.status !== PAYROLL_STATUS.PAID) {
    const parsedLegacy = parseEarningsBreakdown(finalComponentBreakdown)
    const basicAmount =
      parsedLegacy.basic !== null ? new Prisma.Decimal(parsedLegacy.basic) : ZERO
    const allowancesAmount = finalGross.sub(basicAmount)
    await tx.payroll.update({
      where: { id: existingLegacy.id },
      data: {
        basic: basicAmount,
        allowances: allowancesAmount,
        deductions: finalDeductions,
        netPay: finalNet,
      },
    })
  }

  const lineAggregates = await tx.payrollLine.aggregate({
    where: { runId: run.id },
    _sum: {
      gross: true,
      deductions: true,
      statutory: true,
      net: true,
    },
  })

  await tx.payrollRun.update({
    where: { id: run.id },
    data: {
      totalGross: lineAggregates?._sum?.gross ?? ZERO,
      totalDeductions: lineAggregates?._sum?.deductions ?? ZERO,
      totalStatutory: lineAggregates?._sum?.statutory ?? ZERO,
      totalNet: lineAggregates?._sum?.net ?? ZERO,
    },
  })

  await logAudit(tx, userId, AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT, 'PayrollLine', updatedLine.id, {
    trigger: trigger ?? 'DRAFT_RECALCULATE',
    runId: run.id,
    companyId: run.companyId,
    employeeId: employee.id,
    month: run.month,
    year: run.year,
    before: {
      gross: existingLine.gross.toFixed(2),
      deductions: existingLine.deductions.toFixed(2),
      statutory: existingLine.statutory.toFixed(2),
      tds: existingLine.tds != null ? existingLine.tds.toFixed(2) : null,
      net: existingLine.net.toFixed(2),
      daysPaid: existingLine.daysPaid.toFixed(2),
      lopDays: existingLine.lopDays.toFixed(2),
    },
    after: {
      gross: finalGross.toFixed(2),
      deductions: finalDeductions.toFixed(2),
      statutory: draft.statutory.toFixed(2),
      tds: draft.tds.toFixed(2),
      net: finalNet.toFixed(2),
      daysPaid: draft.daysPaid.toFixed(2),
      lopDays: draft.lopDays.toFixed(2),
    },
    preservedAdjustments: adjSummary.items.length,
  })

  return {
    recalculated: true,
    lineId: updatedLine.id,
    gross: finalGross,
    deductions: finalDeductions,
    statutory: draft.statutory,
    tds: draft.tds,
    net: finalNet,
  }
}
