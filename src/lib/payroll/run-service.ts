import { Prisma, PrismaClient, type Payroll, type PayrollLine, type PayrollRun } from '@prisma/client'
import { lockPayrollPeriod, lockPayrollRunRow } from '@/lib/attendance/lock'
import { db } from '@/lib/db'
import { ApiError, assertCompanyInScope, type AuthContext } from '@/lib/api-auth'
import { logAudit } from '@/lib/audit'
import { getWorkingDaysInRange } from '@/lib/calendar'
import {
  AUDIT_ACTIONS,
  FULL_AND_FINAL_STATUS,
  PAYROLL_STATUS,
  PAYROLL_STATUSES,
  ROLES,
} from '@/lib/constants'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { redactErrorForLog } from '@/lib/log-safe'
import { sendPayslipReadyEmail } from '@/lib/mail'
import {
  computeLop,
  computePayslip,
  type CompanyPayRuleInput,
  PayrollCalculationError,
  type PayrollLineDraft,
  parseEarningsBreakdown,
  resolveCompanyPayRuleForPeriod,
  serializeMoney,
  toDecimal,
} from '@/lib/payroll'
import {
  classifyExitPayrollImpact,
  hasBackdatedExitReviewAudit,
} from '@/lib/payroll/backdated-exit'
import {
  isEmployedDuring,
  resolveCompanyEmploymentRecord,
  resolveLegacyCompanyScope,
  type CompanyEmployeeEligibilityRecord,
} from '@/lib/payroll/eligibility'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import {
  loadBatchAttendanceInputs,
  loadBatchPriorTdsByEmployee,
  parseDeclaredDeductions,
  summarizeAttendance,
} from '@/lib/payroll/inputs'
import { comparePayrollComponentBreakdown } from '@/lib/payroll/integrity'
import { isManualPayrollLine, summarizeAdjustments } from '@/lib/payroll/recalculate-draft'
import { validateAdjacentStatusTransition } from '@/lib/payroll/state-machine'
import { DEFAULT_TIMEZONE, normalizeDateKey, toZonedParts } from '@/lib/shared/timezone'

type PrismaDbClient = PrismaClient | Prisma.TransactionClient

export interface PayrollRunWithLines extends PayrollRun {
  lines: PayrollLine[]
}

export interface PayrollTransitionInput {
  status?: string
  paymentMode?: string
  paymentReference?: string
  basic?: number | string
  allowances?: number | string
  deductions?: number | string
  gross?: number | string
  net?: number | string
}

/**
 * Verifies that the target payroll month has fully ended in the company's timezone.
 * Returns the resolved timezone string.
 */
export async function assertPayrollMonthEnded(
  companyId: string | null | undefined,
  month: number,
  year: number,
  client: PrismaDbClient = db
): Promise<string> {
  let tz = 'Asia/Kolkata'
  if (companyId) {
    const comp = await client.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    })
    if (!comp) {
      throw new ApiError(404, 'Company not found')
    }
    tz = comp.timezone || 'Asia/Kolkata'
  }

  const nowZoned = toZonedParts(new Date().toISOString(), tz)
  const isEnded = nowZoned.year > year || (nowZoned.year === year && nowZoned.month > month)
  if (!isEnded) {
    throw new ApiError(400, 'Month not yet ended')
  }
  return tz
}

const ASSIGNMENT_LOCK_TIMEOUT = '5000ms'

function toNullableDate(value: Date | string | null | undefined): Date | null {
  if (value == null) return null
  return value instanceof Date ? value : new Date(value)
}

async function ensureBoundedLockTimeout(tx: Prisma.TransactionClient): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ lockTimeout: string }>>`
    SELECT current_setting('lock_timeout') AS "lockTimeout"
  `
  if (rows[0]?.lockTimeout === '0') {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${ASSIGNMENT_LOCK_TIMEOUT}, true)`
  }
}

/**
 * Locks company assignment rows FOR SHARE in deterministic (employeeId, id) order
 * so concurrent exits wait or commit cleanly before payroll evaluates eligibility.
 */
export async function lockCompanyAssignmentsForShare(
  tx: Prisma.TransactionClient,
  companyId: string,
  employeeIds?: ReadonlyArray<string>
): Promise<void> {
  await ensureBoundedLockTimeout(tx)
  if (employeeIds) {
    if (employeeIds.length === 0) return
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "EmployeeCompanyAssignment"
      WHERE "companyId" = ${companyId}
        AND "employeeId" = ANY(${[...employeeIds]}::text[])
      ORDER BY "employeeId" ASC, "id" ASC
      FOR SHARE
    `
    return
  }
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "EmployeeCompanyAssignment"
    WHERE "companyId" = ${companyId}
    ORDER BY "employeeId" ASC, "id" ASC
    FOR SHARE
  `
}

/**
 * Locks all assignment rows for one employee FOR SHARE in deterministic order
 * before locking legacy Payroll / PayrollRun rows (prevents AB-BA deadlocks with exits).
 */
async function lockEmployeeAssignmentsForShare(
  tx: Prisma.TransactionClient,
  employeeId: string
): Promise<void> {
  await ensureBoundedLockTimeout(tx)
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "EmployeeCompanyAssignment"
    WHERE "employeeId" = ${employeeId}
    ORDER BY "companyId" ASC, "id" ASC
    FOR SHARE
  `
}

function resolveEffectiveEmployeeForCompany<
  T extends CompanyEmployeeEligibilityRecord & { joinedAt: Date; exitDate: Date | null }
>(employee: T, companyId: string, monthStart: Date, monthEnd: Date): T | null {
  const resolved = resolveCompanyEmploymentRecord(employee, companyId)
  if (!resolved || !isEmployedDuring(resolved, monthStart, monthEnd)) {
    return null
  }
  return {
    ...employee,
    joinedAt: toNullableDate(resolved.joinedAt) ?? employee.joinedAt,
    exitDate: toNullableDate(resolved.exitDate),
  }
}

/**
 * Generates a DRAFT PayrollRun for a company/month/year inside one atomic transaction.
 */
export async function generatePayrollRun(params: {
  auth: AuthContext
  scopedIds: string[] | null
  companyId?: string
  month: number
  year: number
}): Promise<{
  run: PayrollRun
  linesCreated: number
  skipped: Array<{ employeeId: string; employeeCode: string; employeeName: string; reason: string }>
}> {
  const { auth, scopedIds, month, year } = params

  let targetCompanyId = params.companyId
  if (!targetCompanyId) {
    if (scopedIds && scopedIds.length === 1) {
      targetCompanyId = scopedIds[0]
    } else {
      const company = await db.company.findFirst({
        where: scopedIds ? { id: { in: scopedIds }, isActive: true } : { isActive: true },
        select: { id: true },
      })
      if (!company) {
        throw new ApiError(400, 'companyId is required to generate a payroll run')
      }
      targetCompanyId = company.id
    }
  }

  const tz = await assertPayrollMonthEnded(targetCompanyId, month, year, db)

  const existingRun = await db.payrollRun.findUnique({
    where: {
      companyId_month_year: {
        companyId: targetCompanyId,
        month,
        year,
      },
    },
    select: {
      id: true,
      status: true,
    },
  })

  if (existingRun) {
    const message =
      existingRun.status === PAYROLL_STATUS.DRAFT
        ? 'A draft payroll run already exists for this company and period. Recalculate or update the existing draft instead of generating a duplicate.'
        : `Payroll run already exists for this company and period in ${existingRun.status} status and cannot be regenerated`
    throw new ApiError(409, message, {
      code: 'PAYROLL_RUN_EXISTS',
      existingRunId: existingRun.id,
      status: existingRun.status,
    })
  }

  const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
  const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))

  return db.$transaction(async (tx) => {
    // Global lock order: lockPayrollPeriod -> assignments FOR SHARE -> PayrollRun -> PayrollAdjustment -> Payroll
    await lockPayrollPeriod(tx, targetCompanyId, year, month)
    await lockCompanyAssignmentsForShare(tx, targetCompanyId)

    const rawEmployees = await tx.employee.findMany({
      where: {
        assignments: { some: { companyId: targetCompanyId } },
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
        OR: [
          { status: 'ACTIVE' },
          { exitDate: { gte: monthStart } },
          { assignments: { some: { companyId: targetCompanyId, endedAt: { gte: monthStart } } } },
        ],
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
        assignments: {
          select: { companyId: true, isActive: true, joinedAt: true, endedAt: true },
        },
        salaryStructures: {
          include: { components: true },
          orderBy: { effectiveFrom: 'desc' },
        },
        salaryRevisions: {
          orderBy: { effectiveFrom: 'desc' },
        },
        statutoryProfile: true,
      },
    })

    const employees = rawEmployees
      .map((e) => resolveEffectiveEmployeeForCompany(e, targetCompanyId, monthStart, monthEnd))
      .filter((e): e is (typeof rawEmployees)[number] => e !== null)
    if (!employees.length) {
      throw new ApiError(400, 'No active employees in scope for this company')
    }

    const monthEndDay = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0))
    const [resolvedPayRule, settledCases] = await Promise.all([
      resolveCompanyPayRuleForPeriod(tx, targetCompanyId, year, month),
      tx.fullAndFinalCase
        ? tx.fullAndFinalCase.findMany({
            where: {
              companyId: targetCompanyId,
              salaryMonth: month,
              salaryYear: year,
              finalSalaryIncluded: true,
              status: { in: [FULL_AND_FINAL_STATUS.APPROVED, FULL_AND_FINAL_STATUS.PAID] },
            },
            select: { employeeId: true },
          })
        : Promise.resolve([]),
    ])

    if (!resolvedPayRule) {
      throw new ApiError(400, 'Company pay rule is not configured')
    }
    const payRule = resolvedPayRule.raw

    const settledEmployeeIds = new Set(settledCases.map((c) => c.employeeId))
    const eligibleEmployees = employees.filter((e) => !settledEmployeeIds.has(e.id))
    if (!eligibleEmployees.length) {
      throw new ApiError(400, 'No unsettled active employees in scope for this payroll period')
    }

    const eligibleIds = eligibleEmployees.map((e) => e.id)

    const payrollRun = await tx.payrollRun.create({
      data: {
        companyId: targetCompanyId,
        month,
        year,
        status: PAYROLL_STATUS.DRAFT,
        runById: auth.userId,
        preparedById: auth.userId,
      },
    })

    const workingDaysRes = await getWorkingDaysInRange(targetCompanyId, monthStart, monthEndDay, tx)
    const totalWorkingDaysInMonth = workingDaysRes.totalWorkingDays

    const [
      batchAttendance,
      batchPriorTds,
      allPendingAdjustments,
      existingSummaries,
      otherCompanyLines,
      existingLegacyPayrolls,
    ] = await Promise.all([
      loadBatchAttendanceInputs(tx, {
        companyId: targetCompanyId,
        employeeIds: eligibleIds,
        monthStart,
        monthEnd,
        timeZone: payRule.timezone || tz,
      }),
      loadBatchPriorTdsByEmployee(tx, {
        companyId: targetCompanyId,
        employeeIds: eligibleIds,
        month,
        year,
        excludeRunId: payrollRun.id,
      }),
      tx.payrollAdjustment.findMany({
        where: {
          companyId: targetCompanyId,
          employeeId: { in: eligibleIds },
          status: 'PENDING',
          OR: [
            { targetYear: { lt: year } },
            { targetYear: year, targetMonth: { lte: month } },
          ],
        },
      }),
      tx.attendanceSummary.findMany({
        where: {
          companyId: targetCompanyId,
          month,
          year,
          employeeId: { in: eligibleIds },
        },
        select: { id: true, employeeId: true },
      }),
      tx.payrollLine.findMany({
        where: {
          employeeId: { in: eligibleIds },
          run: {
            companyId: { not: targetCompanyId },
            month,
            year,
          },
        },
        select: { employeeId: true },
      }),
      tx.payroll.findMany({
        where: {
          employeeId: { in: eligibleIds },
          month,
          year,
        },
        select: { id: true, employeeId: true, status: true },
      }),
    ])

    const pendingAdjByEmp = new Map<string, typeof allPendingAdjustments>()
    for (const adj of allPendingAdjustments) {
      const list = pendingAdjByEmp.get(adj.employeeId) ?? []
      list.push(adj)
      pendingAdjByEmp.set(adj.employeeId, list)
    }
    const existingSummaryByEmp = new Map<string, string>()
    for (const s of existingSummaries) {
      existingSummaryByEmp.set(s.employeeId, s.id)
    }
    const otherCompanyEmpSet = new Set(otherCompanyLines.map((l) => l.employeeId))
    const existingLegacyByEmp = new Map<string, { id: string; employeeId: string; status: string }>()
    for (const p of existingLegacyPayrolls) {
      existingLegacyByEmp.set(p.employeeId, p)
    }

    let totalGross = new Prisma.Decimal('0.00')
    let totalDeductions = new Prisma.Decimal('0.00')
    let totalStatutory = new Prisma.Decimal('0.00')
    let totalNet = new Prisma.Decimal('0.00')

    const skippedEmployees: Array<{
      employeeId: string
      employeeCode: string
      employeeName: string
      reason: string
    }> = employees
      .filter((e) => settledEmployeeIds.has(e.id))
      .map((e) => ({
        employeeId: e.id,
        employeeCode: e.employeeCode,
        employeeName: e.user?.name || e.employeeCode,
        reason: 'Exit-month salary already settled via Full & Final',
      }))
    const negativeNetErrors: Array<{
      employeeId: string
      employeeCode: string
      error: string
    }> = []

    const summariesToCreate: Prisma.AttendanceSummaryCreateManyInput[] = []
    const summariesToUpdate: Array<{
      id: string
      presentDays: Prisma.Decimal
      lopDays: Prisma.Decimal
      otHours: Prisma.Decimal
    }> = []
    const linesToCreate: Prisma.PayrollLineCreateManyInput[] = []
    const claimedAdjustmentIds: string[] = []
    const claimedLatePunchIds: string[] = []
    const legacyToCreate: Prisma.PayrollCreateManyInput[] = []
    const legacyToUpdate: Array<{
      id: string
      basic: Prisma.Decimal
      allowances: Prisma.Decimal
      deductions: Prisma.Decimal
      netPay: Prisma.Decimal
    }> = []

    for (const emp of eligibleEmployees) {
      let attendanceCounts: ReturnType<typeof summarizeAttendance>
      try {
        attendanceCounts = summarizeAttendance(
          batchAttendance.attendancesByEmployee.get(emp.id) ?? [],
          batchAttendance.leavesByEmployee.get(emp.id) ?? [],
          {
            periodStart: monthStart,
            periodEnd: monthEnd,
            companyId: targetCompanyId,
            timeZone: payRule.timezone || tz,
            joinedAt: emp.joinedAt,
            exitDate: emp.exitDate,
            applyLateMarkDeduction: true,
          }
        )
      } catch (err) {
        if (err instanceof PayrollCalculationError) {
          console.warn(`[PAYROLL_SKIP] Employee ${emp.id} skipped:`, redactErrorForLog(err))
          skippedEmployees.push({
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.user?.name || 'Unknown',
            reason: err.message,
          })
          continue
        }
        throw err
      }

      const existingSummaryId = existingSummaryByEmp.get(emp.id)
      if (existingSummaryId) {
        summariesToUpdate.push({
          id: existingSummaryId,
          presentDays: attendanceCounts.presentDays,
          lopDays: attendanceCounts.lopDays,
          otHours: attendanceCounts.otHours,
        })
      } else {
        summariesToCreate.push({
          employeeId: emp.id,
          companyId: targetCompanyId,
          month,
          year,
          presentDays: attendanceCounts.presentDays,
          lopDays: attendanceCounts.lopDays,
          otHours: attendanceCounts.otHours,
        })
      }

      const previousTdsDeducted = batchPriorTds.get(emp.id) ?? new Prisma.Decimal('0.00')
      const declaredDeductions = parseDeclaredDeductions(emp.statutoryProfile?.declarations)

      let draft: PayrollLineDraft
      try {
        draft = computePayslip({
          runId: payrollRun.id,
          companyId: targetCompanyId,
          month,
          year,
          timeZone: payRule.timezone || tz,
          employee: emp,
          payRule,
          summary: attendanceCounts,
          previousTdsDeducted,
          declaredDeductions,
          totalWorkingDays: totalWorkingDaysInMonth,
        })
      } catch (err) {
        if (err instanceof PayrollCalculationError) {
          if (err.message.toLowerCase().includes('negative net')) {
            negativeNetErrors.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              error: err.message,
            })
            continue
          }
          console.warn(`[PAYROLL_SKIP] Employee ${emp.id} skipped:`, redactErrorForLog(err))
          skippedEmployees.push({
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.user?.name || 'Unknown',
            reason: err.message,
          })
          continue
        }
        throw err
      }

      const pendingAdjustments = pendingAdjByEmp.get(emp.id) ?? []
      const adjSummary = summarizeAdjustments(pendingAdjustments)
      const finalGross = draft.gross.add(adjSummary.additions)
      const finalDeductions = draft.deductions.add(adjSummary.deductions)
      const finalNet = finalGross.sub(finalDeductions)

      if (finalNet.isNegative()) {
        negativeNetErrors.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          error: `Negative net salary for employee ${emp.employeeCode} after applying adjustments (Net: ₹${finalNet.toString()})`,
        })
        continue
      }

      let finalComponentBreakdown = draft.componentBreakdown
      if (adjSummary.items.length > 0) {
        try {
          const parsed = JSON.parse(draft.componentBreakdown) as Record<string, unknown>
          parsed.adjustments = adjSummary.items
          finalComponentBreakdown = JSON.stringify(parsed)
        } catch {
          // Keep unchanged if json parse fails
        }
      }

      linesToCreate.push({
        runId: payrollRun.id,
        employeeId: emp.id,
        gross: finalGross,
        deductions: finalDeductions,
        statutory: draft.statutory,
        tds: draft.tds,
        net: finalNet,
        daysPaid: draft.daysPaid,
        lopDays: draft.lopDays,
        componentBreakdown: finalComponentBreakdown,
      })

      for (const adj of pendingAdjustments) {
        claimedAdjustmentIds.push(adj.id)
        if (adj.sourceLatePunchId) {
          claimedLatePunchIds.push(adj.sourceLatePunchId)
        }
      }

      // Queue legacy Payroll record sync for backwards compatibility
      const parsedLegacy = parseEarningsBreakdown(finalComponentBreakdown)
      const basicAmount =
        parsedLegacy.basic !== null ? new Prisma.Decimal(parsedLegacy.basic) : new Prisma.Decimal('0.00')
      const allowancesAmount = finalGross.sub(basicAmount)

      const existingLegacy = existingLegacyByEmp.get(emp.id)
      if (!existingLegacy) {
        legacyToCreate.push({
          employeeId: emp.id,
          month,
          year,
          basic: basicAmount,
          allowances: allowancesAmount,
          deductions: finalDeductions,
          netPay: finalNet,
          status: PAYROLL_STATUS.DRAFT,
          generatedById: auth.userId,
        })
      } else if (!otherCompanyEmpSet.has(emp.id) && existingLegacy.status !== PAYROLL_STATUS.PAID) {
        legacyToUpdate.push({
          id: existingLegacy.id,
          basic: basicAmount,
          allowances: allowancesAmount,
          deductions: finalDeductions,
          netPay: finalNet,
        })
      }

      totalGross = totalGross.add(finalGross)
      totalDeductions = totalDeductions.add(finalDeductions)
      totalStatutory = totalStatutory.add(draft.statutory)
      totalNet = totalNet.add(finalNet)
    }

    if (negativeNetErrors.length > 0) {
      throw new ApiError(400, 'Calculation errors: negative net pay detected', {
        ok: false,
        errors: negativeNetErrors,
      })
    }

    if (summariesToCreate.length > 0) {
      await tx.attendanceSummary.createMany({ data: summariesToCreate })
    }
    for (const upd of summariesToUpdate) {
      await tx.attendanceSummary.update({
        where: { id: upd.id },
        data: {
          presentDays: upd.presentDays,
          lopDays: upd.lopDays,
          otHours: upd.otHours,
        },
      })
    }

    if (linesToCreate.length > 0) {
      await tx.payrollLine.createMany({ data: linesToCreate })
    }

    if (claimedAdjustmentIds.length > 0) {
      const claimedAdjustments = await tx.payrollAdjustment.updateMany({
        where: {
          id: { in: claimedAdjustmentIds },
          status: 'PENDING',
        },
        data: {
          status: 'APPLIED',
          appliedAt: new Date(),
          appliedRunId: payrollRun.id,
        },
      })
      if (claimedAdjustments.count !== claimedAdjustmentIds.length) {
        throw new ApiError(
          409,
          'One or more pending payroll adjustments were concurrently modified or dropped; please retry'
        )
      }
      if (claimedLatePunchIds.length > 0) {
        await tx.latePunchQueue.updateMany({
          where: { id: { in: claimedLatePunchIds } },
          data: { status: 'APPLIED' },
        })
      }
    }

    if (legacyToCreate.length > 0) {
      await tx.payroll.createMany({ data: legacyToCreate })
    }
    for (const upd of legacyToUpdate) {
      await tx.payroll.update({
        where: { id: upd.id },
        data: {
          basic: upd.basic,
          allowances: upd.allowances,
          deductions: upd.deductions,
          netPay: upd.netPay,
          status: PAYROLL_STATUS.DRAFT,
          generatedById: auth.userId,
        },
      })
    }

    const createdLinesCount = linesToCreate.length

    const updatedRun = await tx.payrollRun.update({
      where: { id: payrollRun.id },
      data: {
        totalGross,
        totalDeductions,
        totalStatutory,
        totalNet,
      },
    })

    await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_GENERATE, 'PayrollRun', payrollRun.id, {
      companyId: targetCompanyId,
      month,
      year,
      linesCount: createdLinesCount,
      totalGross: totalGross.toString(),
      totalNet: totalNet.toString(),
      ...(skippedEmployees.length > 0 ? { skipped: skippedEmployees } : {}),
    })

    return {
      run: updatedRun,
      linesCreated: createdLinesCount,
      skipped: skippedEmployees,
    }
  })
}

export interface DraftRunRecalculateResult {
  run: PayrollRun
  recalculatedCount: number
  createdCount: number
  removedCount: number
  manualLinesPreserved: number
  manualEmployeeCodes: string[]
  claimedAdjustmentsCount: number
  releasedAdjustmentsCount: number
  skipped: Array<{ employeeId: string; employeeCode: string; employeeName: string; reason: string }>
}

/**
 * Recalculates an entire DRAFT PayrollRun inside one atomic transaction.
 *
 * - Strictly DRAFT-only: rejects LOCKED, PROCESSED, and PAID runs with 409.
 * - Acquires locks in global order: EmployeeCompanyAssignment FOR SHARE -> PayrollRun FOR UPDATE
 *   -> PayrollAdjustment (id ASC) -> PayrollLine -> Payroll.
 * - Preserves authorized manual overrides untouched (never overwrites, deletes, or claims new adjustments).
 * - Removes ineligible/settled/owner-excluded non-manual lines and releases their APPLIED adjustments.
 * - Applies existing APPLIED + eligible PENDING adjustments exactly once (deduped by ID).
 * - Recomputes authoritative PayrollRun totals and unambiguous non-PAID legacy Payroll rows.
 */
export async function recalculateDraftPayrollRun(params: {
  auth: AuthContext
  scopedIds: string[] | null
  runId: string
}): Promise<DraftRunRecalculateResult> {
  const { auth, scopedIds, runId } = params

  const preRun = await db.payrollRun.findUnique({
    where: { id: runId },
    select: { id: true, companyId: true, month: true, year: true, status: true },
  })
  if (!preRun) {
    throw new ApiError(404, 'Payroll run not found')
  }
  assertCompanyInScope(preRun.companyId, scopedIds)

  if (preRun.status === PAYROLL_STATUS.PAID) {
    throw new ApiError(409, 'Paid payroll records are immutable and cannot be recalculated')
  }
  if (preRun.status !== PAYROLL_STATUS.DRAFT) {
    throw new ApiError(
      409,
      `Cannot recalculate payroll run in ${preRun.status} status; only DRAFT runs can be recalculated`
    )
  }

  return db.$transaction(async (tx) => {
    // Global lock order: lockPayrollPeriod -> assignments FOR SHARE -> PayrollRun FOR UPDATE
    await lockPayrollPeriod(tx, preRun.companyId, preRun.year, preRun.month)
    await lockCompanyAssignmentsForShare(tx, preRun.companyId)

    const lockedRows = await tx.$queryRaw<
      Array<{ id: string; companyId: string; month: number; year: number; status: string }>
    >`
      SELECT id, "companyId", month, year, status
      FROM "PayrollRun"
      WHERE id = ${runId}
      FOR UPDATE
    `
    const lockedRunMeta = lockedRows[0] ?? null
    if (!lockedRunMeta) {
      throw new ApiError(404, 'Payroll run not found')
    }
    assertCompanyInScope(lockedRunMeta.companyId, scopedIds)
    if (lockedRunMeta.companyId !== preRun.companyId) {
      throw new ApiError(409, 'Payroll run company changed concurrently; please retry')
    }
    if (lockedRunMeta.status === PAYROLL_STATUS.PAID) {
      throw new ApiError(409, 'Paid payroll records are immutable and cannot be recalculated')
    }
    if (lockedRunMeta.status !== PAYROLL_STATUS.DRAFT) {
      throw new ApiError(
        409,
        `Cannot recalculate payroll run in ${lockedRunMeta.status} status; only DRAFT runs can be recalculated`
      )
    }

    const beforeRun = await tx.payrollRun.findUnique({ where: { id: runId } })
    if (!beforeRun) {
      throw new ApiError(404, 'Payroll run not found')
    }

    const { companyId: targetCompanyId, month, year } = beforeRun
    const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))
    const monthEndDay = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0))

    const comp = await tx.company.findUnique({
      where: { id: targetCompanyId },
      select: { id: true, timezone: true },
    })
    if (!comp) {
      throw new ApiError(404, 'Company not found')
    }

    const [resolvedPayRule, settledCases, existingLines] = await Promise.all([
      resolveCompanyPayRuleForPeriod(tx, targetCompanyId, year, month),
      tx.fullAndFinalCase
        ? tx.fullAndFinalCase.findMany({
            where: {
              companyId: targetCompanyId,
              salaryMonth: month,
              salaryYear: year,
              finalSalaryIncluded: true,
              status: { in: [FULL_AND_FINAL_STATUS.APPROVED, FULL_AND_FINAL_STATUS.PAID] },
            },
            select: { employeeId: true },
          })
        : Promise.resolve([]),
      tx.payrollLine.findMany({
        where: { runId: beforeRun.id },
        orderBy: { id: 'asc' },
      }),
    ])

    if (!resolvedPayRule) {
      throw new ApiError(400, 'Company pay rule is not configured')
    }
    const payRule = resolvedPayRule.raw
    const tz = resolvedPayRule.timezone || comp.timezone || DEFAULT_TIMEZONE

    const settledEmployeeIds = new Set(settledCases.map((c) => c.employeeId))
    const existingLineByEmp = new Map<string, PayrollLine>()
    for (const line of existingLines) {
      existingLineByEmp.set(line.employeeId, line)
    }

    const rawCandidates = await tx.employee.findMany({
      where: {
        assignments: { some: { companyId: targetCompanyId } },
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
        OR: [
          { status: 'ACTIVE' },
          { exitDate: { gte: monthStart } },
          { assignments: { some: { companyId: targetCompanyId, endedAt: { gte: monthStart } } } },
        ],
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
        assignments: {
          select: { companyId: true, isActive: true, joinedAt: true, endedAt: true },
        },
        salaryStructures: {
          include: { components: true },
          orderBy: { effectiveFrom: 'desc' },
        },
        salaryRevisions: {
          orderBy: { effectiveFrom: 'desc' },
        },
        statutoryProfile: true,
      },
    })

    const candidateByEmpId = new Map<string, (typeof rawCandidates)[number]>()
    for (const emp of rawCandidates) {
      candidateByEmpId.set(emp.id, emp)
    }

    const eligibleEmployees: Array<(typeof rawCandidates)[number]> = []
    for (const emp of rawCandidates) {
      const effective = resolveEffectiveEmployeeForCompany(emp, targetCompanyId, monthStart, monthEnd)
      if (!effective) continue
      if (settledEmployeeIds.has(emp.id)) continue
      eligibleEmployees.push(effective)
    }
    const eligibleEmpIdSet = new Set(eligibleEmployees.map((e) => e.id))

    const manualEmployeeCodes: string[] = []
    const manualEmpIdSet = new Set<string>()
    const lineIdsToDelete: string[] = []
    const removedEmpIds: string[] = []

    const missingMetaEmpIds = existingLines
      .map((l) => l.employeeId)
      .filter((empId) => !candidateByEmpId.has(empId))
    const missingMetaEmployees =
      missingMetaEmpIds.length > 0
        ? await tx.employee.findMany({
            where: { id: { in: missingMetaEmpIds } },
            select: { id: true, employeeCode: true },
          })
        : []
    const empCodeById = new Map<string, string>()
    for (const e of rawCandidates) empCodeById.set(e.id, e.employeeCode)
    for (const e of missingMetaEmployees) empCodeById.set(e.id, e.employeeCode)

    for (const line of existingLines) {
      if (isManualPayrollLine(line)) {
        manualEmpIdSet.add(line.employeeId)
        manualEmployeeCodes.push(empCodeById.get(line.employeeId) ?? line.employeeId)
        continue
      }
      if (!eligibleEmpIdSet.has(line.employeeId)) {
        lineIdsToDelete.push(line.id)
        removedEmpIds.push(line.employeeId)
      }
    }

    const targetEmployees = eligibleEmployees.filter((e) => !manualEmpIdSet.has(e.id))
    const targetIds = targetEmployees.map((e) => e.id)

    const workingDaysRes =
      targetIds.length > 0 ? await getWorkingDaysInRange(targetCompanyId, monthStart, monthEndDay, tx) : { totalWorkingDays: 0 }
    const totalWorkingDaysInMonth = workingDaysRes.totalWorkingDays

    const [
      batchAttendance,
      batchPriorTds,
      appliedAdjs,
      pendingAdjs,
      existingSummaries,
      otherCompanyLines,
      existingLegacyPayrolls,
      removedAppliedAdjs,
    ] = await Promise.all([
      targetIds.length > 0
        ? loadBatchAttendanceInputs(tx, {
            companyId: targetCompanyId,
            employeeIds: targetIds,
            monthStart,
            monthEnd,
            timeZone: tz,
          })
        : Promise.resolve({ attendancesByEmployee: new Map(), leavesByEmployee: new Map() }),
      targetIds.length > 0
        ? loadBatchPriorTdsByEmployee(tx, {
            companyId: targetCompanyId,
            employeeIds: targetIds,
            month,
            year,
            excludeRunId: beforeRun.id,
          })
        : Promise.resolve(new Map<string, Prisma.Decimal>()),
      targetIds.length > 0
        ? tx.payrollAdjustment.findMany({
            where: {
              companyId: targetCompanyId,
              employeeId: { in: targetIds },
              status: 'APPLIED',
              appliedRunId: beforeRun.id,
            },
            orderBy: { id: 'asc' },
          })
        : Promise.resolve([]),
      targetIds.length > 0
        ? tx.payrollAdjustment.findMany({
            where: {
              companyId: targetCompanyId,
              employeeId: { in: targetIds },
              status: 'PENDING',
              OR: [
                { targetYear: { lt: year } },
                { targetYear: year, targetMonth: { lte: month } },
              ],
            },
            orderBy: { id: 'asc' },
          })
        : Promise.resolve([]),
      targetIds.length > 0
        ? tx.attendanceSummary.findMany({
            where: {
              companyId: targetCompanyId,
              month,
              year,
              employeeId: { in: targetIds },
            },
            select: { id: true, employeeId: true },
          })
        : Promise.resolve([]),
      targetIds.length > 0
        ? tx.payrollLine.findMany({
            where: {
              employeeId: { in: targetIds },
              run: {
                companyId: { not: targetCompanyId },
                month,
                year,
              },
            },
            select: { employeeId: true },
          })
        : Promise.resolve([]),
      targetIds.length > 0
        ? tx.payroll.findMany({
            where: {
              employeeId: { in: targetIds },
              month,
              year,
            },
            select: { id: true, employeeId: true, status: true },
          })
        : Promise.resolve([]),
      removedEmpIds.length > 0
        ? tx.payrollAdjustment.findMany({
            where: {
              companyId: targetCompanyId,
              employeeId: { in: removedEmpIds },
              status: 'APPLIED',
              appliedRunId: beforeRun.id,
            },
            orderBy: { id: 'asc' },
            select: { id: true, sourceLatePunchId: true },
          })
        : Promise.resolve([]),
    ])

    const appliedByEmp = new Map<string, typeof appliedAdjs>()
    for (const adj of appliedAdjs) {
      const list = appliedByEmp.get(adj.employeeId) ?? []
      list.push(adj)
      appliedByEmp.set(adj.employeeId, list)
    }
    const pendingByEmp = new Map<string, typeof pendingAdjs>()
    for (const adj of pendingAdjs) {
      const list = pendingByEmp.get(adj.employeeId) ?? []
      list.push(adj)
      pendingByEmp.set(adj.employeeId, list)
    }
    const existingSummaryByEmp = new Map<string, string>()
    for (const s of existingSummaries) existingSummaryByEmp.set(s.employeeId, s.id)
    const otherCompanyEmpSet = new Set(otherCompanyLines.map((l) => l.employeeId))
    const existingLegacyByEmp = new Map<string, { id: string; employeeId: string; status: string }>()
    for (const p of existingLegacyPayrolls) existingLegacyByEmp.set(p.employeeId, p)

    const skippedEmployees: Array<{
      employeeId: string
      employeeCode: string
      employeeName: string
      reason: string
    }> = []
    const calcErrors: Array<{ employeeId: string; employeeCode: string; error: string }> = []
    const negativeNetErrors: Array<{ employeeId: string; employeeCode: string; error: string }> = []

    const summariesToCreate: Prisma.AttendanceSummaryCreateManyInput[] = []
    const summariesToUpdate: Array<{
      id: string
      presentDays: Prisma.Decimal
      lopDays: Prisma.Decimal
      otHours: Prisma.Decimal
    }> = []
    const linesToCreate: Prisma.PayrollLineCreateManyInput[] = []
    const linesToUpdate: Array<{
      id: string
      gross: Prisma.Decimal
      deductions: Prisma.Decimal
      statutory: Prisma.Decimal
      tds: Prisma.Decimal
      net: Prisma.Decimal
      daysPaid: Prisma.Decimal
      lopDays: Prisma.Decimal
      componentBreakdown: string
    }> = []
    const claimedAdjustmentIds: string[] = []
    const claimedLatePunchIds: string[] = []
    const legacyToCreate: Prisma.PayrollCreateManyInput[] = []
    const legacyToUpdate: Array<{
      id: string
      basic: Prisma.Decimal
      allowances: Prisma.Decimal
      deductions: Prisma.Decimal
      netPay: Prisma.Decimal
    }> = []

    for (const emp of targetEmployees) {
      const existingLine = existingLineByEmp.get(emp.id)
      let attendanceCounts: ReturnType<typeof summarizeAttendance>
      try {
        attendanceCounts = summarizeAttendance(
          batchAttendance.attendancesByEmployee.get(emp.id) ?? [],
          batchAttendance.leavesByEmployee.get(emp.id) ?? [],
          {
            periodStart: monthStart,
            periodEnd: monthEnd,
            companyId: targetCompanyId,
            timeZone: tz,
            joinedAt: emp.joinedAt,
            exitDate: emp.exitDate,
            applyLateMarkDeduction: true,
          }
        )
      } catch (err) {
        if (err instanceof PayrollCalculationError) {
          if (existingLine) {
            calcErrors.push({ employeeId: emp.id, employeeCode: emp.employeeCode, error: err.message })
          } else {
            skippedEmployees.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: emp.user?.name || 'Unknown',
              reason: err.message,
            })
          }
          continue
        }
        throw err
      }

      const previousTdsDeducted = batchPriorTds.get(emp.id) ?? new Prisma.Decimal('0.00')
      const declaredDeductions = parseDeclaredDeductions(emp.statutoryProfile?.declarations)

      let draft: PayrollLineDraft
      try {
        draft = computePayslip({
          runId: beforeRun.id,
          companyId: targetCompanyId,
          month,
          year,
          timeZone: tz,
          employee: emp,
          payRule,
          summary: attendanceCounts,
          previousTdsDeducted,
          declaredDeductions,
          totalWorkingDays: totalWorkingDaysInMonth,
        })
      } catch (err) {
        if (err instanceof PayrollCalculationError) {
          if (err.message.toLowerCase().includes('negative net')) {
            negativeNetErrors.push({ employeeId: emp.id, employeeCode: emp.employeeCode, error: err.message })
          } else if (existingLine) {
            calcErrors.push({ employeeId: emp.id, employeeCode: emp.employeeCode, error: err.message })
          } else {
            skippedEmployees.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: emp.user?.name || 'Unknown',
              reason: err.message,
            })
          }
          continue
        }
        throw err
      }

      const empAppliedAdjs = appliedByEmp.get(emp.id) ?? []
      const empPendingAdjs = pendingByEmp.get(emp.id) ?? []
      const adjSummary = summarizeAdjustments([...empAppliedAdjs, ...empPendingAdjs])
      const finalGross = draft.gross.add(adjSummary.additions)
      const finalDeductions = draft.deductions.add(adjSummary.deductions)
      const finalNet = finalGross.sub(finalDeductions)

      if (finalNet.isNegative()) {
        negativeNetErrors.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          error: `Negative net salary for employee ${emp.employeeCode} after applying adjustments (Net: ₹${finalNet.toString()})`,
        })
        continue
      }

      let finalComponentBreakdown = draft.componentBreakdown
      if (adjSummary.items.length > 0) {
        const parsed = JSON.parse(draft.componentBreakdown) as Record<string, unknown>
        parsed.adjustments = adjSummary.items
        finalComponentBreakdown = JSON.stringify(parsed)
      }

      const existingSummaryId = existingSummaryByEmp.get(emp.id)
      if (existingSummaryId) {
        summariesToUpdate.push({
          id: existingSummaryId,
          presentDays: attendanceCounts.presentDays,
          lopDays: attendanceCounts.lopDays,
          otHours: attendanceCounts.otHours,
        })
      } else {
        summariesToCreate.push({
          employeeId: emp.id,
          companyId: targetCompanyId,
          month,
          year,
          presentDays: attendanceCounts.presentDays,
          lopDays: attendanceCounts.lopDays,
          otHours: attendanceCounts.otHours,
        })
      }

      if (existingLine) {
        linesToUpdate.push({
          id: existingLine.id,
          gross: finalGross,
          deductions: finalDeductions,
          statutory: draft.statutory,
          tds: draft.tds,
          net: finalNet,
          daysPaid: draft.daysPaid,
          lopDays: draft.lopDays,
          componentBreakdown: finalComponentBreakdown,
        })
      } else {
        linesToCreate.push({
          runId: beforeRun.id,
          employeeId: emp.id,
          gross: finalGross,
          deductions: finalDeductions,
          statutory: draft.statutory,
          tds: draft.tds,
          net: finalNet,
          daysPaid: draft.daysPaid,
          lopDays: draft.lopDays,
          componentBreakdown: finalComponentBreakdown,
        })
      }

      for (const adj of empPendingAdjs) {
        claimedAdjustmentIds.push(adj.id)
        if (adj.sourceLatePunchId) {
          claimedLatePunchIds.push(adj.sourceLatePunchId)
        }
      }

      const parsedLegacy = parseEarningsBreakdown(finalComponentBreakdown, {
        isManual: false,
        gross: finalGross,
      })
      const basicAmount =
        parsedLegacy.basic !== null ? new Prisma.Decimal(parsedLegacy.basic) : new Prisma.Decimal('0.00')
      const allowancesAmount = finalGross.sub(basicAmount)

      const existingLegacy = existingLegacyByEmp.get(emp.id)
      if (!existingLegacy) {
        legacyToCreate.push({
          employeeId: emp.id,
          month,
          year,
          basic: basicAmount,
          allowances: allowancesAmount,
          deductions: finalDeductions,
          netPay: finalNet,
          status: PAYROLL_STATUS.DRAFT,
          generatedById: auth.userId,
        })
      } else if (!otherCompanyEmpSet.has(emp.id) && existingLegacy.status !== PAYROLL_STATUS.PAID) {
        legacyToUpdate.push({
          id: existingLegacy.id,
          basic: basicAmount,
          allowances: allowancesAmount,
          deductions: finalDeductions,
          netPay: finalNet,
        })
      }
    }

    if (negativeNetErrors.length > 0) {
      throw new ApiError(400, 'Calculation errors: negative net pay detected', {
        ok: false,
        errors: negativeNetErrors,
      })
    }
    if (calcErrors.length > 0) {
      throw new ApiError(400, 'Calculation errors: ' + calcErrors.map((e) => e.error).join('; '), {
        ok: false,
        errors: calcErrors,
      })
    }

    // Lock all adjustments we are about to release or claim in deterministic ascending ID order
    const releasedAdjustmentIds = removedAppliedAdjs.map((a) => a.id)
    const releasedLatePunchIds = Array.from(
      new Set(
        removedAppliedAdjs
          .map((a) => a.sourceLatePunchId)
          .filter((lpId): lpId is string => Boolean(lpId))
      )
    )
    const allAdjIdsToLock = Array.from(new Set([...releasedAdjustmentIds, ...claimedAdjustmentIds])).sort()
    if (allAdjIdsToLock.length > 0) {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM "PayrollAdjustment"
        WHERE "companyId" = ${targetCompanyId}
          AND id = ANY(${allAdjIdsToLock}::text[])
        ORDER BY id ASC
        FOR UPDATE
      `
    }

    if (summariesToCreate.length > 0) {
      await tx.attendanceSummary.createMany({ data: summariesToCreate })
    }
    for (const upd of summariesToUpdate) {
      await tx.attendanceSummary.update({
        where: { id: upd.id },
        data: {
          presentDays: upd.presentDays,
          lopDays: upd.lopDays,
          otHours: upd.otHours,
        },
      })
    }

    if (lineIdsToDelete.length > 0) {
      await tx.payrollLine.deleteMany({
        where: { id: { in: lineIdsToDelete }, runId: beforeRun.id, isManual: false },
      })
    }

    if (releasedAdjustmentIds.length > 0) {
      const releasedRes = await tx.payrollAdjustment.updateMany({
        where: {
          id: { in: releasedAdjustmentIds },
          companyId: targetCompanyId,
          appliedRunId: beforeRun.id,
          status: 'APPLIED',
        },
        data: {
          status: 'PENDING',
          appliedRunId: null,
          appliedAt: null,
        },
      })
      if (releasedRes.count !== releasedAdjustmentIds.length) {
        throw new ApiError(409, 'Payroll adjustments were concurrently modified during recalculation; please retry')
      }
      if (releasedLatePunchIds.length > 0) {
        await tx.latePunchQueue.updateMany({
          where: {
            id: { in: releasedLatePunchIds },
            companyId: targetCompanyId,
            status: 'APPLIED',
          },
          data: { status: 'APPROVED' },
        })
      }
    }

    for (const upd of linesToUpdate) {
      await tx.payrollLine.update({
        where: { id: upd.id },
        data: {
          gross: upd.gross,
          deductions: upd.deductions,
          statutory: upd.statutory,
          tds: upd.tds,
          net: upd.net,
          daysPaid: upd.daysPaid,
          lopDays: upd.lopDays,
          componentBreakdown: upd.componentBreakdown,
        },
      })
    }

    if (linesToCreate.length > 0) {
      await tx.payrollLine.createMany({ data: linesToCreate })
    }

    if (claimedAdjustmentIds.length > 0) {
      const uniqueClaimedIds = Array.from(new Set(claimedAdjustmentIds))
      const claimedRes = await tx.payrollAdjustment.updateMany({
        where: {
          id: { in: uniqueClaimedIds },
          companyId: targetCompanyId,
          status: 'PENDING',
        },
        data: {
          status: 'APPLIED',
          appliedAt: new Date(),
          appliedRunId: beforeRun.id,
        },
      })
      if (claimedRes.count !== uniqueClaimedIds.length) {
        throw new ApiError(
          409,
          'One or more pending payroll adjustments were concurrently modified or dropped; please retry'
        )
      }
      if (claimedLatePunchIds.length > 0) {
        await tx.latePunchQueue.updateMany({
          where: {
            id: { in: Array.from(new Set(claimedLatePunchIds)) },
            companyId: targetCompanyId,
            status: 'APPROVED',
          },
          data: { status: 'APPLIED' },
        })
      }
    }

    if (legacyToCreate.length > 0) {
      await tx.payroll.createMany({ data: legacyToCreate })
    }
    for (const upd of legacyToUpdate) {
      await tx.payroll.update({
        where: { id: upd.id },
        data: {
          basic: upd.basic,
          allowances: upd.allowances,
          deductions: upd.deductions,
          netPay: upd.netPay,
          status: PAYROLL_STATUS.DRAFT,
          generatedById: auth.userId,
        },
      })
    }

    const lineAggregates = await tx.payrollLine.aggregate({
      where: { runId: beforeRun.id },
      _sum: {
        gross: true,
        deductions: true,
        statutory: true,
        net: true,
      },
    })

    const zero = new Prisma.Decimal('0.00')
    const updatedRun = await tx.payrollRun.update({
      where: { id: beforeRun.id },
      data: {
        totalGross: lineAggregates._sum.gross ?? zero,
        totalDeductions: lineAggregates._sum.deductions ?? zero,
        totalStatutory: lineAggregates._sum.statutory ?? zero,
        totalNet: lineAggregates._sum.net ?? zero,
      },
    })

    await logAudit(
      tx,
      auth.userId,
      AUDIT_ACTIONS.PAYROLL_RECALCULATE,
      'PayrollRun',
      beforeRun.id,
      {
        companyId: targetCompanyId,
        month,
        year,
        recalculatedCount: linesToUpdate.length,
        createdCount: linesToCreate.length,
        removedCount: lineIdsToDelete.length,
        manualLinesPreserved: manualEmployeeCodes.length,
        claimedAdjustmentsCount: Array.from(new Set(claimedAdjustmentIds)).length,
        releasedAdjustmentsCount: releasedAdjustmentIds.length,
        skippedCount: skippedEmployees.length,
        beforeTotals: {
          totalGross: serializeMoney(beforeRun.totalGross),
          totalDeductions: serializeMoney(beforeRun.totalDeductions),
          totalStatutory: serializeMoney(beforeRun.totalStatutory),
          totalNet: serializeMoney(beforeRun.totalNet),
        },
        afterTotals: {
          totalGross: serializeMoney(updatedRun.totalGross),
          totalDeductions: serializeMoney(updatedRun.totalDeductions),
          totalStatutory: serializeMoney(updatedRun.totalStatutory),
          totalNet: serializeMoney(updatedRun.totalNet),
        },
      },
      { companyId: targetCompanyId }
    )

    return {
      run: updatedRun,
      recalculatedCount: linesToUpdate.length,
      createdCount: linesToCreate.length,
      removedCount: lineIdsToDelete.length,
      manualLinesPreserved: manualEmployeeCodes.length,
      manualEmployeeCodes,
      claimedAdjustmentsCount: Array.from(new Set(claimedAdjustmentIds)).length,
      releasedAdjustmentsCount: releasedAdjustmentIds.length,
      skipped: skippedEmployees,
    }
  })
}

/**
 * Transitions a V2 PayrollRun through adjacent statuses (DRAFT -> LOCKED -> PROCESSED -> PAID).
 */
export async function transitionPayrollRun(params: {
  auth: AuthContext
  existingRun: PayrollRunWithLines
  body: PayrollTransitionInput
}): Promise<{
  updatedRun: PayrollRun
  manualEmployeeCodes: string[]
}> {
  const { auth, existingRun, body } = params

  if (existingRun.status === PAYROLL_STATUS.PAID) {
    throw new ApiError(400, 'Paid payroll records are immutable')
  }

  if (body.status !== undefined) {
    if (!(PAYROLL_STATUSES as readonly string[]).includes(body.status)) {
      throw new ApiError(400, 'Invalid payroll status')
    }
    validateAdjacentStatusTransition(existingRun.status, body.status)
  }

  const nextStatus = body.status ?? existingRun.status

  if (nextStatus === PAYROLL_STATUS.PROCESSED && existingRun.status !== PAYROLL_STATUS.PROCESSED) {
    await assertPayrollMonthEnded(existingRun.companyId, existingRun.month, existingRun.year, db)

    const exceptions = await getUnresolvedAttendanceExceptions(
      existingRun.companyId,
      existingRun.month,
      existingRun.year,
      db
    )
    if (exceptions.length > 0) {
      throw new ApiError(400, 'Unresolved attendance exceptions', { ok: false, exceptions })
    }
  }

  let isSoleSuperAdminSelfFinalized = false
  if (nextStatus === PAYROLL_STATUS.PAID) {
    let approverEmpId = auth.employeeId
    if (!approverEmpId) {
      const emp = await db.employee.findUnique({
        where: { userId: auth.userId },
        select: { id: true },
      })
      approverEmpId = emp?.id ?? null
    }
    if (approverEmpId && existingRun.lines.some((l) => l.employeeId === approverEmpId)) {
      throw new ApiError(
        403,
        'Forbidden: approver cannot finalize a payroll run that includes their own employee record'
      )
    }

    if (existingRun.preparedById && existingRun.preparedById === auth.userId) {
      const superAdminCount = await db.user.count({
        where: { role: ROLES.SUPER_ADMIN, isActive: true },
      })
      if (superAdminCount > 1) {
        throw new ApiError(
          403,
          'Forbidden: preparer cannot finalize payroll when multiple Super Admins exist'
        )
      }
      isSoleSuperAdminSelfFinalized = true
    }
  }

  const { updatedRun, paidRecipients, manualEmployeeCodes } = await db.$transaction(async (tx) => {
    // Global lock order: lockPayrollPeriod -> EmployeeCompanyAssignment FOR SHARE -> PayrollRun FOR UPDATE
    // Serializes against Full & Final settlement approval/payment, concurrent exit completion,
    // and concurrent exception resolution / draft recalculation.
    await lockPayrollPeriod(tx, existingRun.companyId, existingRun.year, existingRun.month)
    if (
      nextStatus !== existingRun.status &&
      (nextStatus === PAYROLL_STATUS.LOCKED ||
        nextStatus === PAYROLL_STATUS.PROCESSED ||
        nextStatus === PAYROLL_STATUS.PAID)
    ) {
      await lockCompanyAssignmentsForShare(tx, existingRun.companyId)
    }

    const lockedRow = await lockPayrollRunRow(tx, existingRun.id)
    if (!lockedRow) {
      throw new ApiError(404, 'Payroll run not found')
    }
    if (lockedRow.status === PAYROLL_STATUS.PAID) {
      throw new ApiError(400, 'Paid payroll records are immutable')
    }
    // FIN-49: Idempotent same-status replay (sequential or concurrent identical transition).
    // Returns authoritative stored run without overwriting timestamps, bumping updatedAt,
    // syncing legacy rows, or emitting spurious PAYROLL_MANUAL_EDIT audits.
    if (lockedRow.status === nextStatus) {
      const unchangedRun = await tx.payrollRun.findUniqueOrThrow({ where: { id: existingRun.id } })
      return { updatedRun: unchangedRun, paidRecipients: [], manualEmployeeCodes: [] }
    }
    if (lockedRow.status !== existingRun.status) {
      throw new ApiError(409, 'Payroll run is no longer in ' + existingRun.status + ' status')
    }

    const lockedRun = await tx.payrollRun.updateMany({
      where: {
        id: existingRun.id,
        status: existingRun.status,
      },
      data: {
        status: existingRun.status,
      },
    })
    if (lockedRun.count === 0) {
      throw new ApiError(409, 'Payroll run is no longer in ' + existingRun.status + ' status')
    }

    const freshRun = await tx.payrollRun.findUnique({ where: { id: existingRun.id } })
    if (!freshRun || freshRun.status !== existingRun.status) {
      throw new ApiError(409, 'Payroll run is no longer in ' + existingRun.status + ' status')
    }
    const freshLines = await tx.payrollLine.findMany({ where: { runId: existingRun.id } })
    let survivingLines = freshLines

    // FIN-01: Block finalizing a payroll run as PAID if any included employee already has
    // an APPROVED or PAID Full & Final settlement covering this period.
    if (nextStatus === PAYROLL_STATUS.PAID && freshRun.status === PAYROLL_STATUS.PROCESSED) {
      const settledCases =
        tx.fullAndFinalCase && freshLines.length > 0
          ? await tx.fullAndFinalCase.findMany({
              where: {
                companyId: freshRun.companyId,
                salaryMonth: freshRun.month,
                salaryYear: freshRun.year,
                finalSalaryIncluded: true,
                status: { in: [FULL_AND_FINAL_STATUS.APPROVED, FULL_AND_FINAL_STATUS.PAID] },
                employeeId: { in: freshLines.map((l) => l.employeeId) },
              },
              select: { id: true, employeeId: true, status: true },
            })
          : []
      if (settledCases.length > 0) {
        throw new ApiError(
          409,
          'Cannot mark payroll run PAID: one or more employees are already included in an APPROVED or PAID Full & Final settlement for this period',
          { settledEmployeeIds: settledCases.map((c) => c.employeeId) }
        )
      }

      // FIN-19: Block finalizing PROCESSED -> PAID if any line's employee is no longer eligible
      // or has a backdated mid-month exit whose post-exit unworked days are not reflected.
      if (freshLines.length > 0) {
        const lineEmployeeIds = freshLines.map((l) => l.employeeId)
        const compForPaid = await tx.company.findUnique({
          where: { id: freshRun.companyId },
          include: { payRule: true },
        })
        const periodRule = await resolveCompanyPayRuleForPeriod(
          tx, freshRun.companyId, freshRun.year, freshRun.month
        )
        const tz = periodRule?.timezone || compForPaid?.payRule?.timezone || compForPaid?.timezone || DEFAULT_TIMEZONE
        const monthStart = new Date(Date.UTC(freshRun.year, freshRun.month - 1, 1, 0, 0, 0, 0))
        const monthEnd = new Date(Date.UTC(freshRun.year, freshRun.month, 0, 23, 59, 59, 999))
        const paidEmployees = await tx.employee.findMany({
          where: { id: { in: lineEmployeeIds } },
          include: {
            assignments: {
              select: { companyId: true, isActive: true, joinedAt: true, endedAt: true },
            },
          },
        })
        const paidEmpById = new Map(paidEmployees.map((e) => [e.id, e]))
        const blockedEmployees: Array<{ employeeId: string; employeeCode: string; reason: string }> =
          []

        for (const line of freshLines) {
          const emp = paidEmpById.get(line.employeeId)
          if (!emp) {
            blockedEmployees.push({
              employeeId: line.employeeId,
              employeeCode: line.employeeId,
              reason: 'employment_record_missing',
            })
            continue
          }
          const effective = resolveEffectiveEmployeeForCompany(
            emp,
            freshRun.companyId,
            monthStart,
            monthEnd
          )
          if (!effective) {
            blockedEmployees.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              reason: 'not_employed_in_period',
            })
            continue
          }
          if (isManualPayrollLine(line)) {
            const flagged = await hasBackdatedExitReviewAudit(tx, {
              entity: 'PayrollRun',
              entityId: freshRun.id,
              employeeId: emp.id,
              companyId: freshRun.companyId,
              impactTypes: ['MID_MONTH_EXIT', 'POST_EXIT'],
            })
            if (flagged) {
              blockedEmployees.push({
                employeeId: emp.id,
                employeeCode: emp.employeeCode,
                reason: 'backdated_mid_month_exit_requires_review',
              })
            }
            continue
          }
          // A corrected exit may now be outside this month or cleared entirely.
          const payRuleForPaid: CompanyPayRuleInput = periodRule?.raw ?? compForPaid?.payRule ?? {
            workingDaysBasis: 'CALENDAR',
          }
          const expectedLop = computeLop(
            { presentDays: 0, lopDays: 0, otHours: 0 },
            payRuleForPaid,
            {
              month: freshRun.month,
              year: freshRun.year,
              timeZone: tz,
              employee: {
                joinedAt: effective.joinedAt,
                exitDate: effective.exitDate,
              },
            }
          )
          let storedUnworked: Prisma.Decimal | null = null
          try {
            const parsed = line.componentBreakdown
              ? (JSON.parse(line.componentBreakdown) as { attendance?: { unworkedEmploymentDays?: unknown }; unworkedEmploymentDays?: unknown })
              : null
            const snapshot = parsed?.attendance?.unworkedEmploymentDays ?? parsed?.unworkedEmploymentDays
            if (snapshot != null) {
              storedUnworked = toDecimal(snapshot as Prisma.Decimal | string | number)
            }
          } catch {
            storedUnworked = null
          }
          // Use exact equality when unworkedEmploymentDays snapshot is stored so both
          // overpayment (stored < expected) and forward-adjusted underpayment (stored > expected)
          // block for review; keep >= fallback for line.lopDays because it includes attendance LOP.
          const midMonthExit = effective.exitDate && classifyExitPayrollImpact(
            freshRun.year, freshRun.month, effective.exitDate, tz
          ) === 'MID_MONTH_EXIT'
          const exitReflected =
            storedUnworked !== null
              ? storedUnworked.equals(expectedLop.unworkedEmploymentDays)
              : !midMonthExit || new Prisma.Decimal(line.lopDays.toString()).gte(expectedLop.unworkedEmploymentDays)
          if (!exitReflected) {
            blockedEmployees.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              reason: 'backdated_mid_month_exit_requires_review',
            })
          }
        }

        if (blockedEmployees.length > 0) {
          throw new ApiError(
            409,
            'Cannot mark payroll run PAID: one or more employees have an exit or eligibility change requiring review before payment',
            { ok: false, blockedEmployees }
          )
        }
      }
    }

    let runningGross = freshRun.totalGross
    let runningDeductions = freshRun.totalDeductions
    let runningStatutory = freshRun.totalStatutory
    let runningNet = freshRun.totalNet
    const manualCodes: string[] = []

    if (
      nextStatus === PAYROLL_STATUS.LOCKED &&
      freshRun.status === PAYROLL_STATUS.DRAFT &&
      freshLines.length > 0
    ) {
      const comp = await tx.company.findUnique({
        where: { id: freshRun.companyId },
        include: { payRule: true },
      })
      if (!comp) {
        throw new ApiError(404, 'Company not found')
      }
      const resolvedLockRule = await resolveCompanyPayRuleForPeriod(
        tx,
        freshRun.companyId,
        freshRun.year,
        freshRun.month
      )
      if (!resolvedLockRule && !comp.payRule) {
        throw new ApiError(400, 'Company pay rule is not configured')
      }
      const payRule: CompanyPayRuleInput = resolvedLockRule ? resolvedLockRule.raw : comp.payRule!

      const lineEmployeeIds = freshLines.map((l) => l.employeeId)
      const employees = await tx.employee.findMany({
        where: { id: { in: lineEmployeeIds } },
        include: {
          user: { select: { name: true, email: true } },
          assignments: {
            select: { companyId: true, isActive: true, joinedAt: true, endedAt: true },
          },
          salaryStructures: {
            include: { components: true },
            orderBy: { effectiveFrom: 'desc' },
          },
          salaryRevisions: { orderBy: { effectiveFrom: 'desc' } },
          statutoryProfile: true,
        },
      })

      const monthStart = new Date(Date.UTC(existingRun.year, existingRun.month - 1, 1, 0, 0, 0, 0))
      const monthEnd = new Date(Date.UTC(existingRun.year, existingRun.month, 0, 23, 59, 59, 999))
      const monthEndDay = new Date(Date.UTC(existingRun.year, existingRun.month, 0, 0, 0, 0, 0))

      const activeEmployees = employees
        .map((e) => resolveEffectiveEmployeeForCompany(e, freshRun.companyId, monthStart, monthEnd))
        .filter((e): e is (typeof employees)[number] => e !== null)
      const activeEmpIdSet = new Set(activeEmployees.map((e) => e.id))
      const ineligibleDraftLines = freshLines
        .filter((l) => !activeEmpIdSet.has(l.employeeId))
        .map((l) => {
          const emp = employees.find((e) => e.id === l.employeeId)
          return {
            employeeId: l.employeeId,
            employeeCode: emp?.employeeCode ?? l.employeeId,
            fields: ['employmentEligibility'],
          }
        })
      const totalWorkingDaysInMonth =
        activeEmployees.length > 0
          ? (await getWorkingDaysInRange(existingRun.companyId, monthStart, monthEndDay, tx)).totalWorkingDays
          : 0

      const checkableEmployees = activeEmployees.filter((emp) => {
        const existingLine = freshLines.find((l) => l.employeeId === emp.id)
        return Boolean(existingLine && !isManualPayrollLine(existingLine))
      })
      const checkableIds = checkableEmployees.map((e) => e.id)

      const [lockBatchAtt, lockBatchTds, lockAppliedAdjs, lockPendingAdjs] =
        checkableIds.length > 0
          ? await Promise.all([
              loadBatchAttendanceInputs(tx, {
                companyId: freshRun.companyId,
                employeeIds: checkableIds,
                monthStart,
                monthEnd,
                timeZone: resolvedLockRule?.timezone || comp.payRule?.timezone || comp.timezone || 'Asia/Kolkata',
              }),
              loadBatchPriorTdsByEmployee(tx, {
                companyId: existingRun.companyId,
                employeeIds: checkableIds,
                month: existingRun.month,
                year: existingRun.year,
                excludeRunId: existingRun.id,
              }),
              tx.payrollAdjustment.findMany({
                where: {
                  companyId: existingRun.companyId,
                  employeeId: { in: checkableIds },
                  status: 'APPLIED',
                  appliedRunId: existingRun.id,
                },
              }),
              tx.payrollAdjustment.findMany({
                where: {
                  companyId: existingRun.companyId,
                  employeeId: { in: checkableIds },
                  status: 'PENDING',
                  OR: [
                    { targetYear: { lt: existingRun.year } },
                    { targetYear: existingRun.year, targetMonth: { lte: existingRun.month } },
                  ],
                },
              }),
            ])
          : [
              { attendancesByEmployee: new Map(), leavesByEmployee: new Map() },
              new Map<string, Prisma.Decimal>(),
              [],
              [],
            ]

      const lockAppliedByEmp = new Map<string, typeof lockAppliedAdjs>()
      for (const a of lockAppliedAdjs) {
        const list = lockAppliedByEmp.get(a.employeeId) ?? []
        list.push(a)
        lockAppliedByEmp.set(a.employeeId, list)
      }
      const lockPendingByEmp = new Map<string, typeof lockPendingAdjs>()
      for (const a of lockPendingAdjs) {
        const list = lockPendingByEmp.get(a.employeeId) ?? []
        list.push(a)
        lockPendingByEmp.set(a.employeeId, list)
      }

      const staleLines: Array<{ employeeId: string; employeeCode: string; fields: string[] }> = [
        ...ineligibleDraftLines,
      ]
      const calcErrors: Array<{ employeeId: string; employeeCode: string; error: string }> = []

      for (const emp of checkableEmployees) {
        const existingLine = freshLines.find((l) => l.employeeId === emp.id)!

        let attendanceCounts: ReturnType<typeof summarizeAttendance>
        try {
          attendanceCounts = summarizeAttendance(
            lockBatchAtt.attendancesByEmployee.get(emp.id) ?? [],
            lockBatchAtt.leavesByEmployee.get(emp.id) ?? [],
            {
              periodStart: monthStart,
              periodEnd: monthEnd,
              companyId: freshRun.companyId,
              timeZone: resolvedLockRule?.timezone || comp.payRule?.timezone || comp.timezone || 'Asia/Kolkata',
              joinedAt: emp.joinedAt,
              exitDate: emp.exitDate,
              applyLateMarkDeduction: true,
            }
          )
        } catch (err) {
          if (err instanceof PayrollCalculationError) {
            calcErrors.push({ employeeId: emp.id, employeeCode: emp.employeeCode, error: err.message })
            continue
          }
          throw err
        }

        const previousTdsDeducted = lockBatchTds.get(emp.id) ?? new Prisma.Decimal('0.00')
        const declaredDeductions = parseDeclaredDeductions(emp.statutoryProfile?.declarations)

        let draft: PayrollLineDraft
        try {
          draft = computePayslip({
            runId: existingRun.id,
            companyId: existingRun.companyId,
            month: existingRun.month,
            year: existingRun.year,
            timeZone: resolvedLockRule?.timezone || comp.payRule?.timezone || comp.timezone || DEFAULT_TIMEZONE,
            employee: emp,
            payRule,
            summary: attendanceCounts,
            previousTdsDeducted,
            declaredDeductions,
            totalWorkingDays: totalWorkingDaysInMonth,
          })
        } catch (err) {
          if (err instanceof PayrollCalculationError) {
            calcErrors.push({ employeeId: emp.id, employeeCode: emp.employeeCode, error: err.message })
            continue
          }
          throw err
        }

        const appliedAdjustments = lockAppliedByEmp.get(emp.id) ?? []
        const pendingAdjustments = lockPendingByEmp.get(emp.id) ?? []
        const adjSummary = summarizeAdjustments([...appliedAdjustments, ...pendingAdjustments])
        const finalGross = draft.gross.add(adjSummary.additions)
        const finalDeductions = draft.deductions.add(adjSummary.deductions)
        const finalNet = finalGross.sub(finalDeductions)

        let finalComponentBreakdown = draft.componentBreakdown
        if (adjSummary.items.length > 0) {
          try {
            const parsed = JSON.parse(draft.componentBreakdown) as Record<string, unknown>
            parsed.adjustments = adjSummary.items
            finalComponentBreakdown = JSON.stringify(parsed)
          } catch {
            // Keep unchanged
          }
        }

        const fields = collectDriftedFields(existingLine, {
          gross: finalGross,
          deductions: finalDeductions,
          statutory: draft.statutory,
          tds: draft.tds,
          net: finalNet,
          daysPaid: draft.daysPaid,
          lopDays: draft.lopDays,
          componentBreakdown: finalComponentBreakdown,
        })
        if (fields.length > 0) {
          staleLines.push({ employeeId: emp.id, employeeCode: emp.employeeCode, fields })
        }
      }

      if (calcErrors.length > 0) {
        throw new ApiError(400, 'Calculation errors: ' + calcErrors.map((e) => e.error).join('; '), {
          ok: false,
          errors: calcErrors,
        })
      }

      if (staleLines.length > 0) {
        throw new ApiError(
          409,
          'Draft payroll is out of sync with current attendance or salary inputs; recalculate before locking',
          { ok: false, staleLines }
        )
      }
    }

    if (nextStatus === PAYROLL_STATUS.PROCESSED && freshRun.status !== PAYROLL_STATUS.PROCESSED) {
      const comp = await tx.company.findUnique({
        where: { id: existingRun.companyId },
        include: { payRule: true },
      })
      if (!comp) {
        throw new ApiError(404, 'Company not found')
      }
      const resolvedRecalcRule = await resolveCompanyPayRuleForPeriod(
        tx,
        existingRun.companyId,
        existingRun.year,
        existingRun.month
      )
      if (!resolvedRecalcRule && !comp.payRule) {
        throw new ApiError(400, 'Company pay rule is not configured')
      }
      const payRule: CompanyPayRuleInput = resolvedRecalcRule ? resolvedRecalcRule.raw : comp.payRule!

      const lineEmployeeIds = freshLines.map((l) => l.employeeId)
      const employees =
        lineEmployeeIds.length > 0
          ? await tx.employee.findMany({
              where: { id: { in: lineEmployeeIds } },
              include: {
                user: { select: { name: true, email: true } },
                assignments: {
                  select: { companyId: true, isActive: true, joinedAt: true, endedAt: true },
                },
                salaryStructures: {
                  include: { components: true },
                  orderBy: { effectiveFrom: 'desc' },
                },
                salaryRevisions: { orderBy: { effectiveFrom: 'desc' } },
                statutoryProfile: true,
              },
            })
          : []

      const monthStart = new Date(Date.UTC(existingRun.year, existingRun.month - 1, 1, 0, 0, 0, 0))
      const monthEnd = new Date(Date.UTC(existingRun.year, existingRun.month, 0, 23, 59, 59, 999))
      const monthEndDay = new Date(Date.UTC(existingRun.year, existingRun.month, 0, 0, 0, 0, 0))

      const settledCases = tx.fullAndFinalCase
        ? await tx.fullAndFinalCase.findMany({
            where: {
              companyId: existingRun.companyId,
              salaryMonth: existingRun.month,
              salaryYear: existingRun.year,
              finalSalaryIncluded: true,
              status: { in: [FULL_AND_FINAL_STATUS.APPROVED, FULL_AND_FINAL_STATUS.PAID] },
            },
            select: { employeeId: true },
          })
        : []
      const settledEmployeeIds = new Set(settledCases.map((c) => c.employeeId))

      if (settledEmployeeIds.size > 0) {
        const settledIdList = Array.from(settledEmployeeIds)
        await tx.payrollLine.deleteMany({
          where: {
            runId: existingRun.id,
            employeeId: { in: settledIdList },
          },
        })

        // Release any APPLIED adjustments on this run belonging to deleted settled employees
        if (tx.payrollAdjustment?.findMany) {
          const settledAppliedAdjs = await tx.payrollAdjustment.findMany({
            where: {
              companyId: existingRun.companyId,
              employeeId: { in: settledIdList },
              status: 'APPLIED',
              appliedRunId: existingRun.id,
            },
            orderBy: { id: 'asc' },
            select: { id: true, sourceLatePunchId: true },
          })
          if (settledAppliedAdjs.length > 0) {
            const adjIds = settledAppliedAdjs.map((a) => a.id)
            const lpIds = Array.from(
              new Set(
                settledAppliedAdjs
                  .map((a) => a.sourceLatePunchId)
                  .filter((lpId): lpId is string => Boolean(lpId))
              )
            )
            await tx.payrollAdjustment.updateMany({
              where: {
                id: { in: adjIds },
                companyId: existingRun.companyId,
                appliedRunId: existingRun.id,
                status: 'APPLIED',
              },
              data: {
                status: 'PENDING',
                appliedRunId: null,
                appliedAt: null,
              },
            })
            if (lpIds.length > 0) {
              await tx.latePunchQueue.updateMany({
                where: {
                  id: { in: lpIds },
                  companyId: existingRun.companyId,
                  status: 'APPLIED',
                },
                data: { status: 'APPROVED' },
              })
            }
          }
        }

        // FIN-23: Re-read authoritative surviving lines so downstream legacy sync,
        // notifications, and email dispatch never include deleted settled employees.
        survivingLines = await tx.payrollLine.findMany({
          where: { runId: existingRun.id },
          orderBy: { id: 'asc' },
        })
      }

      const calcErrors: Array<{ employeeId: string; employeeCode: string; error: string }> = []
      const lockedDrift: Array<{ employeeId: string; employeeCode: string; fields: string[] }> = []
      const activeEmployees = employees
        .filter((e) => !settledEmployeeIds.has(e.id))
        .map((e) => resolveEffectiveEmployeeForCompany(e, existingRun.companyId, monthStart, monthEnd))
        .filter((e): e is (typeof employees)[number] => e !== null)
      const activeProcEmpIdSet = new Set(activeEmployees.map((e) => e.id))
      const ineligibleLockedLines = freshLines
        .filter((l) => !settledEmployeeIds.has(l.employeeId) && !activeProcEmpIdSet.has(l.employeeId))
        .map((l) => {
          const emp = employees.find((e) => e.id === l.employeeId)
          return {
            employeeId: l.employeeId,
            employeeCode: emp?.employeeCode ?? l.employeeId,
            fields: ['employmentEligibility'],
          }
        })
      if (ineligibleLockedLines.length > 0) {
        throw new ApiError(
          409,
          'Locked payroll inputs changed after locking (employment eligibility/backdated exit); revert and review before processing',
          { ok: false, lockedDrift: ineligibleLockedLines }
        )
      }
      const totalWorkingDaysInMonth =
        activeEmployees.length > 0
          ? (await getWorkingDaysInRange(existingRun.companyId, monthStart, monthEndDay, tx)).totalWorkingDays
          : 0

      const manualExitBlocked: Array<{ employeeId: string; employeeCode: string; fields: string[] }> = []
      const recalcEmployees: typeof activeEmployees = []
      for (const emp of activeEmployees) {
        const existingLine = freshLines.find((l) => l.employeeId === emp.id)
        if (existingLine && isManualPayrollLine(existingLine)) {
          const flagged = await hasBackdatedExitReviewAudit(tx, {
            entity: 'PayrollRun',
            entityId: existingRun.id,
            employeeId: emp.id,
            companyId: existingRun.companyId,
            impactTypes: ['MID_MONTH_EXIT', 'POST_EXIT'],
          })
          if (flagged) {
            manualExitBlocked.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              fields: ['backdated_mid_month_exit_requires_review'],
            })
            continue
          }
          manualCodes.push(emp.employeeCode)
          continue
        }
        recalcEmployees.push(emp)
      }
      if (manualExitBlocked.length > 0) {
        throw new ApiError(
          409,
          'Locked manual payroll line has an unresolved backdated mid-month exit requiring review before processing',
          { ok: false, lockedDrift: manualExitBlocked }
        )
      }
      const recalcIds = recalcEmployees.map((e) => e.id)

      const [
        procBatchAtt,
        procBatchTds,
        procExistingSummaries,
        procAppliedAdjs,
        procPendingAdjs,
      ] =
        recalcIds.length > 0
          ? await Promise.all([
              loadBatchAttendanceInputs(tx, {
                companyId: existingRun.companyId,
                employeeIds: recalcIds,
                monthStart,
                monthEnd,
                timeZone: resolvedRecalcRule?.timezone || comp.payRule?.timezone || comp.timezone || 'Asia/Kolkata',
              }),
              loadBatchPriorTdsByEmployee(tx, {
                companyId: existingRun.companyId,
                employeeIds: recalcIds,
                month: existingRun.month,
                year: existingRun.year,
                excludeRunId: existingRun.id,
              }),
              tx.attendanceSummary.findMany({
                where: {
                  companyId: existingRun.companyId,
                  month: existingRun.month,
                  year: existingRun.year,
                  employeeId: { in: recalcIds },
                },
                select: { id: true, employeeId: true },
              }),
              tx.payrollAdjustment.findMany({
                where: {
                  companyId: existingRun.companyId,
                  employeeId: { in: recalcIds },
                  status: 'APPLIED',
                  appliedRunId: existingRun.id,
                },
              }),
              tx.payrollAdjustment.findMany({
                where: {
                  companyId: existingRun.companyId,
                  employeeId: { in: recalcIds },
                  status: 'PENDING',
                  OR: [
                    { targetYear: { lt: existingRun.year } },
                    { targetYear: existingRun.year, targetMonth: { lte: existingRun.month } },
                  ],
                },
              }),
            ])
          : [
              { attendancesByEmployee: new Map(), leavesByEmployee: new Map() },
              new Map<string, Prisma.Decimal>(),
              [],
              [],
              [],
            ]

      const procSummaryByEmp = new Map<string, string>()
      for (const s of procExistingSummaries) {
        procSummaryByEmp.set(s.employeeId, s.id)
      }
      const procAppliedByEmp = new Map<string, typeof procAppliedAdjs>()
      for (const a of procAppliedAdjs) {
        const list = procAppliedByEmp.get(a.employeeId) ?? []
        list.push(a)
        procAppliedByEmp.set(a.employeeId, list)
      }
      const procPendingByEmp = new Map<string, typeof procPendingAdjs>()
      for (const a of procPendingAdjs) {
        const list = procPendingByEmp.get(a.employeeId) ?? []
        list.push(a)
        procPendingByEmp.set(a.employeeId, list)
      }

      const procSummariesToCreate: Prisma.AttendanceSummaryCreateManyInput[] = []
      const procClaimedAdjIds: string[] = []
      const procClaimedLpIds: string[] = []

      for (const emp of recalcEmployees) {
        const existingLine = freshLines.find((l) => l.employeeId === emp.id)

        let attendanceCounts: ReturnType<typeof summarizeAttendance>
        try {
          attendanceCounts = summarizeAttendance(
            procBatchAtt.attendancesByEmployee.get(emp.id) ?? [],
            procBatchAtt.leavesByEmployee.get(emp.id) ?? [],
            {
              periodStart: monthStart,
              periodEnd: monthEnd,
              companyId: existingRun.companyId,
              timeZone: resolvedRecalcRule?.timezone || comp.payRule?.timezone || comp.timezone || 'Asia/Kolkata',
              joinedAt: emp.joinedAt,
              exitDate: emp.exitDate,
              applyLateMarkDeduction: true,
            }
          )
        } catch (err) {
          if (err instanceof PayrollCalculationError) {
            calcErrors.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              error: err.message,
            })
            continue
          }
          throw err
        }

        const existingSummaryId = procSummaryByEmp.get(emp.id)
        if (existingSummaryId) {
          await tx.attendanceSummary.update({
            where: { id: existingSummaryId },
            data: {
              presentDays: attendanceCounts.presentDays,
              lopDays: attendanceCounts.lopDays,
              otHours: attendanceCounts.otHours,
            },
          })
        } else {
          procSummariesToCreate.push({
            employeeId: emp.id,
            companyId: existingRun.companyId,
            month: existingRun.month,
            year: existingRun.year,
            presentDays: attendanceCounts.presentDays,
            lopDays: attendanceCounts.lopDays,
            otHours: attendanceCounts.otHours,
          })
        }

        const previousTdsDeducted = procBatchTds.get(emp.id) ?? new Prisma.Decimal('0.00')
        const declaredDeductions = parseDeclaredDeductions(emp.statutoryProfile?.declarations)

        let draft: PayrollLineDraft
        try {
          draft = computePayslip({
            runId: existingRun.id,
            companyId: existingRun.companyId,
            month: existingRun.month,
            year: existingRun.year,
            timeZone: resolvedRecalcRule?.timezone || comp.payRule?.timezone || comp.timezone || DEFAULT_TIMEZONE,
            employee: emp,
            payRule,
            summary: attendanceCounts,
            previousTdsDeducted,
            declaredDeductions,
            totalWorkingDays: totalWorkingDaysInMonth,
          })
        } catch (err) {
          if (err instanceof PayrollCalculationError) {
            calcErrors.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              error: err.message,
            })
            continue
          }
          throw err
        }

        const appliedAdjustments = procAppliedByEmp.get(emp.id) ?? []
        const pendingAdjustments = procPendingByEmp.get(emp.id) ?? []

        const adjSummary = summarizeAdjustments([...appliedAdjustments, ...pendingAdjustments])
        const finalGross = draft.gross.add(adjSummary.additions)
        const finalDeductions = draft.deductions.add(adjSummary.deductions)
        const finalNet = finalGross.sub(finalDeductions)

        if (finalNet.isNegative()) {
          calcErrors.push({
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            error: `Negative net salary for employee ${emp.employeeCode} after applying adjustments (Net: ₹${finalNet.toString()})`,
          })
          continue
        }

        let finalComponentBreakdown = draft.componentBreakdown
        if (adjSummary.items.length > 0) {
          try {
            const parsed = JSON.parse(draft.componentBreakdown) as Record<string, unknown>
            parsed.adjustments = adjSummary.items
            finalComponentBreakdown = JSON.stringify(parsed)
          } catch {
            // Keep unchanged
          }
        }

        if (existingLine) {
          const fields = collectDriftedFields(existingLine, {
            gross: finalGross,
            deductions: finalDeductions,
            statutory: draft.statutory,
            tds: draft.tds,
            net: finalNet,
            daysPaid: draft.daysPaid,
            lopDays: draft.lopDays,
            componentBreakdown: finalComponentBreakdown,
          })
          if (fields.length > 0) {
            lockedDrift.push({ employeeId: emp.id, employeeCode: emp.employeeCode, fields })
            continue
          }
        }

        await tx.payrollLine.upsert({
          where: {
            runId_employeeId: {
              runId: existingRun.id,
              employeeId: emp.id,
            },
          },
          create: {
            runId: existingRun.id,
            employeeId: emp.id,
            gross: finalGross,
            deductions: finalDeductions,
            statutory: draft.statutory,
            tds: draft.tds,
            net: finalNet,
            daysPaid: draft.daysPaid,
            lopDays: draft.lopDays,
            isManual: false,
            componentBreakdown: finalComponentBreakdown,
          },
          update: {
            gross: finalGross,
            deductions: finalDeductions,
            statutory: draft.statutory,
            tds: draft.tds,
            net: finalNet,
            daysPaid: draft.daysPaid,
            lopDays: draft.lopDays,
            isManual: false,
            componentBreakdown: finalComponentBreakdown,
          },
        })

        for (const adj of pendingAdjustments) {
          procClaimedAdjIds.push(adj.id)
          if (adj.sourceLatePunchId) {
            procClaimedLpIds.push(adj.sourceLatePunchId)
          }
        }
      }

      if (lockedDrift.length > 0) {
        throw new ApiError(
          409,
          'Locked payroll inputs changed after locking; review and revert to DRAFT before processing',
          { ok: false, drift: lockedDrift }
        )
      }

      if (calcErrors.length > 0) {
        throw new ApiError(400, 'Calculation errors: ' + calcErrors.map((e) => e.error).join('; '), {
          ok: false,
          errors: calcErrors,
        })
      }

      if (procSummariesToCreate.length > 0) {
        await tx.attendanceSummary.createMany({ data: procSummariesToCreate })
      }

      if (procClaimedAdjIds.length > 0) {
        const claimedAdjustments = await tx.payrollAdjustment.updateMany({
          where: {
            id: { in: procClaimedAdjIds },
            status: 'PENDING',
          },
          data: {
            status: 'APPLIED',
            appliedAt: new Date(),
            appliedRunId: existingRun.id,
          },
        })
        if (claimedAdjustments.count !== procClaimedAdjIds.length) {
          throw new ApiError(
            409,
            'One or more pending payroll adjustments were concurrently modified or dropped; please retry'
          )
        }
        if (procClaimedLpIds.length > 0) {
          await tx.latePunchQueue.updateMany({
            where: { id: { in: procClaimedLpIds } },
            data: { status: 'APPLIED' },
          })
        }
      }

      const lineAggregates = await tx.payrollLine.aggregate({
        where: { runId: existingRun.id },
        _sum: {
          gross: true,
          deductions: true,
          statutory: true,
          net: true,
        },
      })

      runningGross = lineAggregates?._sum?.gross ?? new Prisma.Decimal('0.00')
      runningDeductions = lineAggregates?._sum?.deductions ?? new Prisma.Decimal('0.00')
      runningStatutory = lineAggregates?._sum?.statutory ?? new Prisma.Decimal('0.00')
      runningNet = lineAggregates?._sum?.net ?? new Prisma.Decimal('0.00')
    }

    const run = await tx.payrollRun.update({
      where: { id: existingRun.id },
      data: {
        status: nextStatus,
        totalGross: runningGross,
        totalDeductions: runningDeductions,
        totalStatutory: runningStatutory,
        totalNet: runningNet,
        lockedAt: nextStatus === PAYROLL_STATUS.LOCKED ? new Date() : existingRun.lockedAt,
        processedAt: nextStatus === PAYROLL_STATUS.PROCESSED ? new Date() : existingRun.processedAt,
        paidAt: nextStatus === PAYROLL_STATUS.PAID ? new Date() : existingRun.paidAt,
        paymentMode: nextStatus === PAYROLL_STATUS.PAID ? body.paymentMode : undefined,
        paymentReference: nextStatus === PAYROLL_STATUS.PAID ? body.paymentReference : undefined,
        paidByUserId: nextStatus === PAYROLL_STATUS.PAID ? auth.userId : undefined,
      },
    })

    // Synchronize legacy Payroll records unambiguously using authoritative surviving lines only
    const runEmployeeIds = survivingLines.map((l) => l.employeeId)
    if (runEmployeeIds.length > 0) {
      const otherCompanyLines = await tx.payrollLine.findMany({
        where: {
          employeeId: { in: runEmployeeIds },
          run: {
            companyId: { not: freshRun.companyId },
            month: freshRun.month,
            year: freshRun.year,
          },
        },
        select: { employeeId: true },
      })
      const sharedEmployeeIds = new Set(otherCompanyLines.map((l) => l.employeeId))
      const safeLegacyEmployeeIds = runEmployeeIds.filter((empId) => !sharedEmployeeIds.has(empId))
      if (safeLegacyEmployeeIds.length > 0) {
        await tx.payroll.updateMany({
          where: {
            employeeId: { in: safeLegacyEmployeeIds },
            month: freshRun.month,
            year: freshRun.year,
            status: { not: PAYROLL_STATUS.PAID },
          },
          data: {
            status: nextStatus,
            paidAt: nextStatus === PAYROLL_STATUS.PAID ? new Date() : undefined,
            paymentMode: nextStatus === PAYROLL_STATUS.PAID ? body.paymentMode : undefined,
            paymentReference: nextStatus === PAYROLL_STATUS.PAID ? body.paymentReference : undefined,
            paidByUserId: nextStatus === PAYROLL_STATUS.PAID ? auth.userId : undefined,
          },
        })
      }
    }

    const paidRecipientsList: Array<{ email: string; name: string; netPay: string; id: string }> = []

    if (nextStatus === PAYROLL_STATUS.PAID && freshRun.status !== PAYROLL_STATUS.PAID) {
      const employeeIds = survivingLines.map((l) => l.employeeId)
      const employees = await tx.employee.findMany({
        where: { id: { in: employeeIds } },
        select: { id: true, userId: true, user: { select: { email: true, name: true, role: true } } },
      })
      const empById = new Map(employees.map((e) => [e.id, e]))
      const notificationsToCreate: Prisma.NotificationCreateManyInput[] = []
      for (const line of survivingLines) {
        const emp = empById.get(line.employeeId)
        if (emp?.user?.role === ROLES.SUPER_ADMIN) {
          continue
        }
        if (emp?.userId) {
          notificationsToCreate.push({
            userId: emp.userId,
            title: 'Payslip available',
            message: `Salary paid and payslip for ${freshRun.month}/${freshRun.year} is available.`,
            link: `/payroll/${line.id}/slip`,
          })
        }
        if (emp?.user?.email) {
          paidRecipientsList.push({
            email: emp.user.email,
            name: emp.user.name || 'Employee',
            netPay: serializeMoney(line.net),
            id: line.id,
          })
        }
      }
      if (notificationsToCreate.length > 0) {
        await tx.notification.createMany({ data: notificationsToCreate })
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_PAY,
        'PayrollRun',
        freshRun.id,
        {
          companyId: freshRun.companyId,
          oldStatus: freshRun.status,
          newStatus: nextStatus,
          fromStatus: freshRun.status,
          toStatus: nextStatus,
          month: freshRun.month,
          year: freshRun.year,
          oldTotalGross: serializeMoney(freshRun.totalGross),
          newTotalGross: serializeMoney(run.totalGross),
          oldTotalNet: serializeMoney(freshRun.totalNet),
          newTotalNet: serializeMoney(run.totalNet),
          totalNet: serializeMoney(freshRun.totalNet),
          paymentMode: body.paymentMode ?? null,
          paymentReference: body.paymentReference ?? null,
          paidByUserId: auth.userId,
          ...(isSoleSuperAdminSelfFinalized ? { soleSuperAdminSelfFinalized: true } : {}),
        },
        { companyId: freshRun.companyId }
      )
    } else if (nextStatus === PAYROLL_STATUS.PROCESSED && freshRun.status !== PAYROLL_STATUS.PROCESSED) {
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_PROCESS,
        'PayrollRun',
        freshRun.id,
        {
          companyId: freshRun.companyId,
          oldStatus: freshRun.status,
          newStatus: nextStatus,
          fromStatus: freshRun.status,
          toStatus: nextStatus,
          month: freshRun.month,
          year: freshRun.year,
          oldTotalGross: serializeMoney(freshRun.totalGross),
          newTotalGross: serializeMoney(run.totalGross),
          oldTotalNet: serializeMoney(freshRun.totalNet),
          newTotalNet: serializeMoney(run.totalNet),
          totalNet: serializeMoney(freshRun.totalNet),
          manualLinesPreserved: manualCodes.length,
          manualEmployeeCodes: manualCodes,
        },
        { companyId: freshRun.companyId }
      )
    } else if (nextStatus === PAYROLL_STATUS.LOCKED && freshRun.status !== PAYROLL_STATUS.LOCKED) {
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_LOCK,
        'PayrollRun',
        freshRun.id,
        {
          companyId: freshRun.companyId,
          oldStatus: freshRun.status,
          newStatus: nextStatus,
          fromStatus: freshRun.status,
          toStatus: nextStatus,
          month: freshRun.month,
          year: freshRun.year,
          oldTotalGross: serializeMoney(freshRun.totalGross),
          newTotalGross: serializeMoney(run.totalGross),
          oldTotalNet: serializeMoney(freshRun.totalNet),
          newTotalNet: serializeMoney(run.totalNet),
        },
        { companyId: freshRun.companyId }
      )
    } else {
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT,
        'PayrollRun',
        freshRun.id,
        {
          companyId: freshRun.companyId,
          oldStatus: freshRun.status,
          newStatus: nextStatus,
          fromStatus: freshRun.status,
          toStatus: nextStatus,
          month: freshRun.month,
          year: freshRun.year,
          oldTotalGross: serializeMoney(freshRun.totalGross),
          newTotalGross: serializeMoney(run.totalGross),
          oldTotalNet: serializeMoney(freshRun.totalNet),
          newTotalNet: serializeMoney(run.totalNet),
        },
        { companyId: freshRun.companyId }
      )
    }

    return { updatedRun: run, paidRecipients: paidRecipientsList, manualEmployeeCodes: manualCodes }
  })

  if (paidRecipients.length > 0) {
    await Promise.allSettled(
      paidRecipients.map((recipient) =>
        sendPayslipReadyEmail(recipient.email, {
          name: recipient.name,
          month: existingRun.month,
          year: existingRun.year,
          netPay: recipient.netPay,
          viewUrl: `/payroll/${recipient.id}/slip`,
        }).catch((err) => console.error('[EMAIL:PAYROLL_PAID_ERROR]', redactErrorForLog(err)))
      )
    )
  }

  return { updatedRun, manualEmployeeCodes }
}

function validateLegacyAmounts(
  source: { basic: Prisma.Decimal; allowances: Prisma.Decimal; deductions: Prisma.Decimal },
  body: PayrollTransitionInput
): {
  basicDec: Prisma.Decimal
  allowancesDec: Prisma.Decimal
  deductionsDec: Prisma.Decimal
  grossDec: Prisma.Decimal
  netPayDec: Prisma.Decimal
} {
  const basicDec = body.basic != null ? toDecimal(body.basic) : toDecimal(source.basic)
  const allowancesDec =
    body.allowances != null ? toDecimal(body.allowances) : toDecimal(source.allowances)
  const deductionsDec =
    body.deductions != null ? toDecimal(body.deductions) : toDecimal(source.deductions)

  if (basicDec.isNegative() || allowancesDec.isNegative() || deductionsDec.isNegative()) {
    throw new ApiError(400, 'Payroll amounts cannot be negative')
  }

  const grossDec = basicDec.add(allowancesDec)
  const netPayDec = grossDec.sub(deductionsDec)

  if (body.gross != null && !toDecimal(body.gross).equals(grossDec)) {
    throw new ApiError(400, 'Inconsistent gross amount: gross must equal basic + allowances')
  }
  if (body.net != null && !toDecimal(body.net).equals(netPayDec)) {
    throw new ApiError(
      400,
      'Inconsistent net amount: net must equal basic + allowances - deductions'
    )
  }
  if (netPayDec.isNegative()) {
    throw new ApiError(400, 'Net salary cannot be negative')
  }

  return { basicDec, allowancesDec, deductionsDec, grossDec, netPayDec }
}

/**
 * Transitions or manually edits a single legacy Payroll record.
 */
export async function transitionLegacyPayroll(params: {
  auth: AuthContext
  scopedIds: string[] | null
  targetId: string
  body: PayrollTransitionInput
}): Promise<Payroll> {
  const { auth, scopedIds, targetId, body } = params

  const existing = await db.payroll.findUnique({
    where: { id: targetId },
    include: { employee: { include: { assignments: true } } },
  })
  if (!existing) {
    throw new ApiError(404, 'Payslip not found')
  }

  if (scopedIds) {
    const inScope = existing.employee.assignments.some((a) => scopedIds.includes(a.companyId))
    if (!inScope) {
      throw new ApiError(403, 'Forbidden: payslip out of scope')
    }
  }

  if (existing.status === PAYROLL_STATUS.PAID) {
    throw new ApiError(400, 'Paid payroll records are immutable')
  }

  if (body.status !== undefined) {
    if (!(PAYROLL_STATUSES as readonly string[]).includes(body.status)) {
      throw new ApiError(400, 'Invalid payroll status')
    }
    validateAdjacentStatusTransition(existing.status, body.status)
  }

  const nextStatus = body.status ?? existing.status
  const hasAmountEdit =
    body.basic != null ||
    body.allowances != null ||
    body.deductions != null ||
    body.gross != null ||
    body.net != null

  if (hasAmountEdit && existing.status !== PAYROLL_STATUS.DRAFT) {
    throw new ApiError(400, 'Direct manual edits are only permitted on DRAFT payroll records')
  }

  const { targetCompanyId, isAmbiguous } = resolveLegacyCompanyScope(
    existing.employee.assignments,
    existing.employee,
    { year: existing.year, month: existing.month }
  )
  if (isAmbiguous || !targetCompanyId) {
    throw new ApiError(
      409,
      'Ambiguous multi-company legacy payroll operation: specify the company payroll run instead'
    )
  }

  const companyIdForChecks = targetCompanyId

  if (
    (nextStatus === PAYROLL_STATUS.LOCKED || nextStatus === PAYROLL_STATUS.PROCESSED) &&
    existing.status !== nextStatus
  ) {
    await assertPayrollMonthEnded(companyIdForChecks, existing.month, existing.year, db)
  }

  if (nextStatus === PAYROLL_STATUS.PROCESSED && existing.status !== PAYROLL_STATUS.PROCESSED) {
    const exceptions = await getUnresolvedAttendanceExceptions(
      companyIdForChecks,
      existing.month,
      existing.year,
      db
    )
    const empExceptions = exceptions.filter((e) => e.employeeId === existing.employeeId)
    if (empExceptions.length > 0) {
      throw new ApiError(400, 'Unresolved attendance exceptions', {
        ok: false,
        exceptions: empExceptions,
      })
    }
  }

  if (nextStatus === PAYROLL_STATUS.PAID) {
    let approverEmpId = auth.employeeId
    if (!approverEmpId) {
      const emp = await db.employee.findUnique({
        where: { userId: auth.userId },
        select: { id: true },
      })
      approverEmpId = emp?.id ?? null
    }
    if (approverEmpId && existing.employeeId === approverEmpId) {
      throw new ApiError(403, 'Forbidden: approver cannot finalize their own payroll record')
    }
  }

  const { updatedRec, singlePaidRecipient } = await db.$transaction(async (tx) => {
    // Global lock order: lockPayrollPeriod -> EmployeeCompanyAssignment FOR SHARE -> PayrollRun -> Payroll
    await lockPayrollPeriod(tx, targetCompanyId, existing.year, existing.month)
    await lockEmployeeAssignmentsForShare(tx, existing.employeeId)

    // Same order as V2: assignments -> company run -> legacy payroll.
    const [editRun] = hasAmountEdit
      ? await tx.$queryRaw<Array<{ id: string; status: string }>>`
          SELECT id, status FROM "PayrollRun"
          WHERE "companyId" = ${targetCompanyId} AND month = ${existing.month} AND year = ${existing.year}
          FOR UPDATE
        `
      : []
    if (editRun && editRun.status !== PAYROLL_STATUS.DRAFT) {
      throw new ApiError(409, 'The company payroll run is no longer editable')
    }

    let lockedRow: {
      id: string
      employeeId: string
      month: number
      year: number
      basic: Prisma.Decimal
      allowances: Prisma.Decimal
      deductions: Prisma.Decimal
      netPay: Prisma.Decimal
      status: string
      paidAt: Date | null
    } | null = null

    if (typeof tx.$queryRaw === 'function') {
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string
          employeeId: string
          month: number
          year: number
          basic: Prisma.Decimal
          allowances: Prisma.Decimal
          deductions: Prisma.Decimal
          netPay: Prisma.Decimal
          status: string
          paidAt: Date | null
        }>
      >`
        SELECT id, "employeeId", month, year, basic, allowances, deductions, "netPay", status, "paidAt"
        FROM "Payroll"
        WHERE id = ${targetId}
        FOR UPDATE
      `
      lockedRow = lockedRows[0] ?? null
    } else {
      lockedRow = await tx.payroll.findUnique({ where: { id: targetId } })
    }

    if (!lockedRow) {
      throw new ApiError(404, 'Payslip not found')
    }
    if (lockedRow.status === PAYROLL_STATUS.PAID) {
      throw new ApiError(400, 'Paid payroll records are immutable')
    }
    if (body.status !== undefined) {
      validateAdjacentStatusTransition(lockedRow.status, body.status)
    }
    if (hasAmountEdit && lockedRow.status !== PAYROLL_STATUS.DRAFT) {
      throw new ApiError(400, 'Direct manual edits are only permitted on DRAFT payroll records')
    }

    const freshEmployee = await tx.employee.findUnique({
      where: { id: lockedRow.employeeId },
      select: {
        id: true,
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
    })
    if (!freshEmployee) {
      throw new ApiError(404, 'Employee not found')
    }

    if (scopedIds) {
      const stillInScope = freshEmployee.assignments.some((a) => scopedIds.includes(a.companyId))
      if (!stillInScope) {
        throw new ApiError(403, 'Forbidden: payslip out of scope')
      }
    }

    const {
      targetCompanyId: txTargetCompanyId,
      allCompanyIds: txAllCompanyIds,
      isAmbiguous: txIsAmbiguous,
    } = resolveLegacyCompanyScope(freshEmployee.assignments, freshEmployee, {
      year: lockedRow.year,
      month: lockedRow.month,
    })
    if (txIsAmbiguous || !txTargetCompanyId || txTargetCompanyId !== targetCompanyId) {
      throw new ApiError(
        409,
        'Ambiguous multi-company legacy payroll operation: specify the company payroll run instead'
      )
    }

    const txNextStatus = body.status ?? lockedRow.status

    if (tx.fullAndFinalCase && txAllCompanyIds.length > 0) {
      const fnfOverlap = await tx.fullAndFinalCase.findFirst({
        where: {
          companyId: { in: txAllCompanyIds },
          employeeId: lockedRow.employeeId,
          salaryMonth: lockedRow.month,
          salaryYear: lockedRow.year,
          finalSalaryIncluded: true,
          status: { in: [FULL_AND_FINAL_STATUS.APPROVED, FULL_AND_FINAL_STATUS.PAID] },
        },
        select: { id: true, status: true },
      })
      if (fnfOverlap) {
        throw new ApiError(
          409,
          `Cannot modify or pay payroll: employee is already covered by an ${fnfOverlap.status} Full & Final settlement for ${lockedRow.month}/${lockedRow.year}`
        )
      }
    }

    // FIN-19: Enforce transactional eligibility & backdated-exit review blocks on legacy
    // LOCKED -> PROCESSED and PROCESSED -> PAID transitions (never rely on audit alone).
    if (
      txNextStatus !== lockedRow.status &&
      (txNextStatus === PAYROLL_STATUS.PROCESSED || txNextStatus === PAYROLL_STATUS.PAID)
    ) {
      const legacyFlagged = await hasBackdatedExitReviewAudit(tx, {
        entity: 'Payroll',
        entityId: targetId,
        employeeId: lockedRow.employeeId,
      })
      if (legacyFlagged) {
        throw new ApiError(
          409,
          'Cannot advance legacy payroll: backdated exit review required before processing or payment'
        )
      }

      if (tx.payrollLine?.findFirst) {
        const linkedLine = await tx.payrollLine.findFirst({
          where: {
            employeeId: lockedRow.employeeId,
            run: {
              companyId: txTargetCompanyId,
              month: lockedRow.month,
              year: lockedRow.year,
            },
          },
          select: { runId: true },
        })
        if (linkedLine) {
          const runFlagged = await hasBackdatedExitReviewAudit(tx, {
            entity: 'PayrollRun',
            entityId: linkedLine.runId,
            employeeId: lockedRow.employeeId,
            companyId: txTargetCompanyId,
          })
          if (runFlagged) {
            throw new ApiError(
              409,
              'Cannot advance legacy payroll: linked payroll run is flagged for backdated exit review'
            )
          }
        }
      }

      const monthStart = new Date(Date.UTC(lockedRow.year, lockedRow.month - 1, 1, 0, 0, 0, 0))
      const monthEnd = new Date(Date.UTC(lockedRow.year, lockedRow.month, 0, 23, 59, 59, 999))
      const effective = resolveEffectiveEmployeeForCompany(
        freshEmployee,
        txTargetCompanyId,
        monthStart,
        monthEnd
      )
      if (!effective) {
        throw new ApiError(
          409,
          'Cannot advance legacy payroll: employee is not eligible in this payroll period due to exit or employment change'
        )
      }
      if (effective.exitDate) {
        const comp = await tx.company.findUnique({
          where: { id: txTargetCompanyId },
          select: { timezone: true },
        })
        const tz = comp?.timezone || DEFAULT_TIMEZONE
        const impact = classifyExitPayrollImpact(
          lockedRow.year,
          lockedRow.month,
          effective.exitDate,
          tz
        )
        if (impact === 'MID_MONTH_EXIT') {
          throw new ApiError(
            409,
            'Cannot advance legacy payroll: employee has a mid-month exit requiring review before processing or payment'
          )
        }
      }
    }

    // FIN-49: Idempotent same-status replay for standalone legacy Payroll (no amount edit).
    if (!hasAmountEdit && txNextStatus === lockedRow.status) {
      const unchangedRec = await tx.payroll.findUniqueOrThrow({ where: { id: targetId } })
      return { updatedRec: unchangedRec, singlePaidRecipient: null }
    }

    const amounts = hasAmountEdit
      ? validateLegacyAmounts(lockedRow, body)
      : {
          basicDec: toDecimal(lockedRow.basic),
          allowancesDec: toDecimal(lockedRow.allowances),
          deductionsDec: toDecimal(lockedRow.deductions),
          grossDec: toDecimal(lockedRow.basic).add(toDecimal(lockedRow.allowances)),
          netPayDec: toDecimal(lockedRow.netPay),
        }

    const updRes = await tx.payroll.updateMany({
      where: { id: targetId, status: lockedRow.status },
      data: {
        basic: amounts.basicDec,
        allowances: amounts.allowancesDec,
        deductions: amounts.deductionsDec,
        netPay: amounts.netPayDec,
        status: txNextStatus,
        paidAt: txNextStatus === PAYROLL_STATUS.PAID ? new Date() : lockedRow.paidAt,
        paymentMode: txNextStatus === PAYROLL_STATUS.PAID ? body.paymentMode : undefined,
        paymentReference: txNextStatus === PAYROLL_STATUS.PAID ? body.paymentReference : undefined,
        paidByUserId: txNextStatus === PAYROLL_STATUS.PAID ? auth.userId : undefined,
      },
    })
    if (updRes.count === 0) {
      throw new ApiError(409, `Payroll record is no longer in ${lockedRow.status} status`)
    }
    const rec = await tx.payroll.findUniqueOrThrow({ where: { id: targetId } })

    if (hasAmountEdit) {
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT,
        'Payroll',
        targetId,
        {
          companyId: txTargetCompanyId,
          before: {
            basic: serializeMoney(lockedRow.basic),
            allowances: serializeMoney(lockedRow.allowances),
            deductions: serializeMoney(lockedRow.deductions),
            netPay: serializeMoney(lockedRow.netPay),
          },
          after: {
            basic: serializeMoney(amounts.basicDec),
            allowances: serializeMoney(amounts.allowancesDec),
            deductions: serializeMoney(amounts.deductionsDec),
            netPay: serializeMoney(amounts.netPayDec),
          },
        },
        { companyId: txTargetCompanyId }
      )

      const matchingLines = await tx.payrollLine.findMany({
        where: {
          employeeId: lockedRow.employeeId,
          run: {
            month: lockedRow.month,
            year: lockedRow.year,
          },
        },
        include: {
          run: { select: { id: true, companyId: true, status: true } },
        },
      })
      const hasOtherCompanyLine = matchingLines.some((l) => l.run.companyId !== txTargetCompanyId)
      const sameCompanyLine = matchingLines.find((l) => l.run.companyId === txTargetCompanyId)

      if (sameCompanyLine && sameCompanyLine.run.id !== editRun?.id) {
        throw new ApiError(409, 'Payroll run changed during edit. Refresh and retry.')
      }
      if (!hasOtherCompanyLine && sameCompanyLine) {
        let cbObj: Record<string, unknown> = {}
        try {
          cbObj = sameCompanyLine.componentBreakdown
            ? JSON.parse(sameCompanyLine.componentBreakdown)
            : {}
        } catch {}
        cbObj.isManual = true
        cbObj.manualBasic = amounts.basicDec.toString()
        cbObj.manualAllowances = amounts.allowancesDec.toString()
        cbObj.manualDeductions = amounts.deductionsDec.toString()
        cbObj.manualNet = amounts.netPayDec.toString()

        await tx.payrollLine.update({
          where: { id: sameCompanyLine.id },
          data: {
            isManual: true,
            gross: amounts.grossDec,
            deductions: amounts.deductionsDec,
            net: amounts.netPayDec,
            componentBreakdown: JSON.stringify(cbObj),
          },
        })

        const agg = await tx.payrollLine.aggregate({
          where: { runId: sameCompanyLine.run.id },
          _sum: {
            gross: true,
            deductions: true,
            statutory: true,
            net: true,
          },
        })
        await tx.payrollRun.update({
          where: { id: sameCompanyLine.run.id },
          data: {
            totalGross: agg._sum.gross ?? new Prisma.Decimal('0.00'),
            totalDeductions: agg._sum.deductions ?? new Prisma.Decimal('0.00'),
            totalStatutory: agg._sum.statutory ?? new Prisma.Decimal('0.00'),
            totalNet: agg._sum.net ?? new Prisma.Decimal('0.00'),
          },
        })
      }
    }

    let paidRecipient: { email: string; name: string; netPay: string; id: string } | null = null

    if (txNextStatus === PAYROLL_STATUS.PAID && lockedRow.status !== PAYROLL_STATUS.PAID) {
      const emp = await tx.employee.findUnique({
        where: { id: rec.employeeId },
        select: { userId: true, user: { select: { email: true, name: true, role: true } } },
      })

      if (emp?.user?.role !== ROLES.SUPER_ADMIN) {
        if (emp?.userId) {
          await tx.notification.create({
            data: {
              userId: emp.userId,
              title: 'Salary paid',
              message: `Salary for ${rec.month}/${rec.year} has been paid.`,
              link: `/payroll/${rec.id}/slip`,
            },
          })
        }

        if (emp?.user?.email) {
          paidRecipient = {
            email: emp.user.email,
            name: emp.user.name || 'Employee',
            netPay: serializeMoney(rec.netPay),
            id: rec.id,
          }
        }
      }

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_PAY,
        'Payroll',
        targetId,
        {
          companyId: txTargetCompanyId,
          month: rec.month,
          year: rec.year,
          netPay: serializeMoney(rec.netPay),
          paymentMode: body.paymentMode ?? null,
          paymentReference: body.paymentReference ?? null,
          paidByUserId: auth.userId,
        },
        { companyId: txTargetCompanyId }
      )
    } else if (
      txNextStatus === PAYROLL_STATUS.PROCESSED &&
      lockedRow.status !== PAYROLL_STATUS.PROCESSED
    ) {
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_PROCESS,
        'Payroll',
        targetId,
        {
          companyId: txTargetCompanyId,
          month: rec.month,
          year: rec.year,
          netPay: serializeMoney(rec.netPay),
        },
        { companyId: txTargetCompanyId }
      )
    } else if (
      txNextStatus === PAYROLL_STATUS.LOCKED &&
      lockedRow.status !== PAYROLL_STATUS.LOCKED
    ) {
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_LOCK,
        'Payroll',
        targetId,
        {
          companyId: txTargetCompanyId,
          month: rec.month,
          year: rec.year,
        },
        { companyId: txTargetCompanyId }
      )
    }

    return { updatedRec: rec, singlePaidRecipient: paidRecipient }
  })

  if (singlePaidRecipient) {
    await sendPayslipReadyEmail(singlePaidRecipient.email, {
      name: singlePaidRecipient.name,
      month: updatedRec.month,
      year: updatedRec.year,
      netPay: singlePaidRecipient.netPay,
      viewUrl: `/payroll/${singlePaidRecipient.id}/slip`,
    }).catch((err) => console.error('[EMAIL:SINGLE_PAYROLL_PAID_ERROR]', redactErrorForLog(err)))
  }

  return updatedRec
}

function collectDriftedFields(
  existingLine: PayrollLine,
  next: {
    gross: Prisma.Decimal
    deductions: Prisma.Decimal
    statutory: Prisma.Decimal
    tds: Prisma.Decimal
    net: Prisma.Decimal
    daysPaid: Prisma.Decimal
    lopDays: Prisma.Decimal
    componentBreakdown: string
  }
): string[] {
  const fields: string[] = []
  const cmpDec = (label: string, prev: Prisma.Decimal | null | undefined, val: Prisma.Decimal) => {
    if (prev == null) return
    if (!new Prisma.Decimal(prev.toString()).equals(val)) fields.push(label)
  }
  cmpDec('gross', existingLine.gross, next.gross)
  cmpDec('deductions', existingLine.deductions, next.deductions)
  cmpDec('statutory', existingLine.statutory, next.statutory)
  cmpDec('tds', existingLine.tds, next.tds)
  cmpDec('net', existingLine.net, next.net)
  cmpDec('daysPaid', existingLine.daysPaid, next.daysPaid)
  cmpDec('lopDays', existingLine.lopDays, next.lopDays)
  fields.push(...comparePayrollComponentBreakdown(existingLine.componentBreakdown, next.componentBreakdown))
  return fields
}
