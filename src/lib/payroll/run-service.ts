import { Prisma, PrismaClient, type Payroll, type PayrollLine, type PayrollRun } from '@prisma/client'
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
  computePayslip,
  type CompanyPayRuleInput,
  PayrollCalculationError,
  type PayrollLineDraft,
  parseEarningsBreakdown,
  resolveCompanyPayRuleForPeriod,
  serializeMoney,
  toDecimal,
} from '@/lib/payroll'
import { isEmployedDuring } from '@/lib/payroll/eligibility'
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
import { toZonedParts } from '@/lib/shared/timezone'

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

  const rawEmployees = await db.employee.findMany({
    where: {
      assignments: { some: { companyId: targetCompanyId } },
      ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
      OR: [{ status: 'ACTIVE' }, { exitDate: { gte: monthStart } }],
    },
    include: {
      user: { select: { id: true, name: true, email: true } },
      assignments: { select: { companyId: true } },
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

  const employees = rawEmployees.filter((e) => isEmployedDuring(e, monthStart, monthEnd))
  if (!employees.length) {
    throw new ApiError(400, 'No active employees in scope for this company')
  }

  return db.$transaction(async (tx) => {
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

      const activeEmployees = employees.filter((e) => isEmployedDuring(e, monthStart, monthEnd))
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

      const staleLines: Array<{ employeeId: string; employeeCode: string; fields: string[] }> = []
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
        await tx.payrollLine.deleteMany({
          where: {
            runId: existingRun.id,
            employeeId: { in: Array.from(settledEmployeeIds) },
          },
        })
      }

      const calcErrors: Array<{ employeeId: string; employeeCode: string; error: string }> = []
      const lockedDrift: Array<{ employeeId: string; employeeCode: string; fields: string[] }> = []
      const activeEmployees = employees.filter(
        (e) => isEmployedDuring(e, monthStart, monthEnd) && !settledEmployeeIds.has(e.id)
      )
      const totalWorkingDaysInMonth =
        activeEmployees.length > 0
          ? (await getWorkingDaysInRange(existingRun.companyId, monthStart, monthEndDay, tx)).totalWorkingDays
          : 0

      const recalcEmployees = activeEmployees.filter((emp) => {
        const existingLine = freshLines.find((l) => l.employeeId === emp.id)
        if (existingLine && isManualPayrollLine(existingLine)) {
          manualCodes.push(emp.employeeCode)
          return false
        }
        return true
      })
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

    // Synchronize legacy Payroll records unambiguously for this run only
    const runEmployeeIds = freshLines.map((l) => l.employeeId)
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
      const employeeIds = freshLines.map((l) => l.employeeId)
      const employees = await tx.employee.findMany({
        where: { id: { in: employeeIds } },
        select: { id: true, userId: true, user: { select: { email: true, name: true, role: true } } },
      })
      const empById = new Map(employees.map((e) => [e.id, e]))
      const notificationsToCreate: Prisma.NotificationCreateManyInput[] = []
      for (const line of freshLines) {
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

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_PAY, 'PayrollRun', freshRun.id, {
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
      })
    } else if (nextStatus === PAYROLL_STATUS.PROCESSED && freshRun.status !== PAYROLL_STATUS.PROCESSED) {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_PROCESS, 'PayrollRun', freshRun.id, {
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
      })
    } else if (nextStatus === PAYROLL_STATUS.LOCKED && freshRun.status !== PAYROLL_STATUS.LOCKED) {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_LOCK, 'PayrollRun', freshRun.id, {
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
      })
    } else {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT, 'PayrollRun', freshRun.id, {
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
      })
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

  if (
    (nextStatus === PAYROLL_STATUS.LOCKED || nextStatus === PAYROLL_STATUS.PROCESSED) &&
    existing.status !== nextStatus
  ) {
    const companyId = existing.employee.assignments[0]?.companyId
    await assertPayrollMonthEnded(companyId, existing.month, existing.year, db)
  }

  if (nextStatus === PAYROLL_STATUS.PROCESSED && existing.status !== PAYROLL_STATUS.PROCESSED) {
    const companyId = existing.employee.assignments[0]?.companyId
    if (companyId) {
      const exceptions = await getUnresolvedAttendanceExceptions(companyId, existing.month, existing.year, db)
      const empExceptions = exceptions.filter((e) => e.employeeId === existing.employeeId)
      if (empExceptions.length > 0) {
        throw new ApiError(400, 'Unresolved attendance exceptions', { ok: false, exceptions: empExceptions })
      }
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

  const hasAmountEdit =
    body.basic != null ||
    body.allowances != null ||
    body.deductions != null ||
    body.gross != null ||
    body.net != null

  const basicDec = body.basic != null ? toDecimal(body.basic) : toDecimal(existing.basic)
  const allowancesDec =
    body.allowances != null ? toDecimal(body.allowances) : toDecimal(existing.allowances)
  const deductionsDec =
    body.deductions != null ? toDecimal(body.deductions) : toDecimal(existing.deductions)

  if (basicDec.isNegative() || allowancesDec.isNegative() || deductionsDec.isNegative()) {
    throw new ApiError(400, 'Payroll amounts cannot be negative')
  }

  const netPayDec = basicDec.add(allowancesDec).sub(deductionsDec)

  const { updatedRec, singlePaidRecipient } = await db.$transaction(async (tx) => {
    const rec = await tx.payroll.update({
      where: { id: targetId },
      data: {
        basic: basicDec,
        allowances: allowancesDec,
        deductions: deductionsDec,
        netPay: netPayDec,
        status: nextStatus,
        paidAt: nextStatus === PAYROLL_STATUS.PAID ? new Date() : existing.paidAt,
        paymentMode: nextStatus === PAYROLL_STATUS.PAID ? body.paymentMode : undefined,
        paymentReference: nextStatus === PAYROLL_STATUS.PAID ? body.paymentReference : undefined,
        paidByUserId: nextStatus === PAYROLL_STATUS.PAID ? auth.userId : undefined,
      },
    })

    if (hasAmountEdit) {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT, 'Payroll', targetId, {
        before: {
          basic: serializeMoney(existing.basic),
          allowances: serializeMoney(existing.allowances),
          deductions: serializeMoney(existing.deductions),
          netPay: serializeMoney(existing.netPay),
        },
        after: {
          basic: serializeMoney(basicDec),
          allowances: serializeMoney(allowancesDec),
          deductions: serializeMoney(deductionsDec),
          netPay: serializeMoney(netPayDec),
        },
      })

      const existingLine = await tx.payrollLine.findFirst({
        where: {
          employeeId: existing.employeeId,
          run: {
            month: existing.month,
            year: existing.year,
          },
        },
      })
      if (existingLine) {
        let cbObj: Record<string, unknown> = {}
        try {
          cbObj = existingLine.componentBreakdown ? JSON.parse(existingLine.componentBreakdown) : {}
        } catch {}
        cbObj.isManual = true
        cbObj.manualBasic = basicDec.toString()
        cbObj.manualAllowances = allowancesDec.toString()
        cbObj.manualDeductions = deductionsDec.toString()
        cbObj.manualNet = netPayDec.toString()

        await tx.payrollLine.update({
          where: { id: existingLine.id },
          data: {
            isManual: true,
            gross: basicDec.add(allowancesDec),
            deductions: deductionsDec,
            net: netPayDec,
            componentBreakdown: JSON.stringify(cbObj),
          },
        })
      }
    }

    let paidRecipient: { email: string; name: string; netPay: string; id: string } | null = null

    if (nextStatus === PAYROLL_STATUS.PAID && existing.status !== PAYROLL_STATUS.PAID) {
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

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_PAY, 'Payroll', targetId, {
        month: rec.month,
        year: rec.year,
        netPay: serializeMoney(rec.netPay),
        paymentMode: body.paymentMode ?? null,
        paymentReference: body.paymentReference ?? null,
        paidByUserId: auth.userId,
      })
    } else if (nextStatus === PAYROLL_STATUS.PROCESSED && existing.status !== PAYROLL_STATUS.PROCESSED) {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_PROCESS, 'Payroll', targetId, {
        month: rec.month,
        year: rec.year,
        netPay: serializeMoney(rec.netPay),
      })
    } else if (nextStatus === PAYROLL_STATUS.LOCKED && existing.status !== PAYROLL_STATUS.LOCKED) {
      await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_LOCK, 'Payroll', targetId, {
        month: rec.month,
        year: rec.year,
      })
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
