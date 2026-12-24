import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getScopedCompanyIds,
  assertCompanyInScope,
  verifySuperadminStepUp,
} from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import {
  PAYROLL_STATUS,
  PAYROLL_STATUSES,
  FULL_AND_FINAL_STATUS,
  AUDIT_ACTIONS,
  ROLES,
} from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, payrollCreateSchema, payrollUpdateSchema } from '@/lib/validation'
import { parsePaginationParams } from '@/lib/pagination'
import { sendPayslipReadyEmail } from '@/lib/mail'
import {
  computePayslip,
  CompanyPayRuleInput,
  PayrollCalculationError,
  PayrollLineDraft,
  parseEarningsBreakdown,
  resolveCompanyPayRuleForPeriod,
  serializeMoney,
  toDecimal,
} from '@/lib/payroll'
import { loadAttendanceSummary, loadTdsContext } from '@/lib/payroll/inputs'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { comparePayrollComponentBreakdown } from '@/lib/payroll/integrity'
import { isManualPayrollLine, summarizeAdjustments } from '@/lib/payroll/recalculate-draft'
import { getWorkingDaysInRange } from '@/lib/calendar'
import { toZonedParts } from '@/lib/shared/timezone'
import { isEmployedDuring } from '@/lib/payroll/eligibility'
import { validateAdjacentStatusTransition } from '@/lib/payroll/state-machine'

// GET /api/payroll - list payroll runs and lines, paginated, tenant-scoped
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth()
    if (!isPayrollEnabled()) {
      return Response.json({ ok: true, data: [], page: 1, pageSize: 25, total: 0 })
    }

    const url = new URL(req.url)
    const companyId = url.searchParams.get('companyId')
    const month = url.searchParams.get('month')
    const year = url.searchParams.get('year')
    const runId = url.searchParams.get('runId')

    const scopedIds = await getScopedCompanyIds(auth)
    if (companyId) {
      assertCompanyInScope(companyId, scopedIds)
    }

    const isPayrollAdmin = auth.role === ROLES.SUPER_ADMIN || auth.role === ROLES.COMPANY_ADMIN
    const { page, pageSize, skip } = parsePaginationParams(url)

    // Build PayrollLine query filter
    const whereLine: Prisma.PayrollLineWhereInput = {}

    if (!isPayrollAdmin) {
      // Non-admin employees, HR, and Managers see ONLY their own PAID payslips
      if (!auth.employeeId) {
        return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
      }
      whereLine.employeeId = auth.employeeId
      whereLine.run = {
        status: PAYROLL_STATUS.PAID,
      }
    } else {
      if (companyId) {
        whereLine.run = { companyId }
      } else if (scopedIds) {
        whereLine.run = { companyId: { in: scopedIds } }
      }
    }

    if (runId) {
      whereLine.runId = runId
    }

    if (month || year) {
      whereLine.run = {
        ...((whereLine.run as Prisma.PayrollRunWhereInput) || {}),
        ...(month ? { month: Number(month) } : {}),
        ...(year ? { year: Number(year) } : {}),
      }
    }

    const [totalLines, lines] = await Promise.all([
      db.payrollLine.count({ where: whereLine }),
      db.payrollLine.findMany({
        where: whereLine,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          run: {
            select: {
              id: true,
              companyId: true,
              month: true,
              year: true,
              status: true,
              totalGross: true,
              totalNet: true,
              paymentMode: true,
              paymentReference: true,
              paidBy: { select: { id: true, name: true, email: true } },
            },
          },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true, email: true } },
              assignments: {
                include: { company: { select: { name: true, code: true } } },
              },
            },
          },
        },
      }),
    ])

    // If new v2 lines exist, return them with backwards-compatible aliases
    if (totalLines > 0) {
      const serialized = lines.map((l) => {
        const { basic, allowances } = parseEarningsBreakdown(l.componentBreakdown)
        return {
          id: l.id,
          runId: l.runId,
          employeeId: l.employeeId,
          // money fields: string by contract (serializeMoney)
          gross: serializeMoney(l.gross),
          deductions: serializeMoney(l.deductions),
          statutory: serializeMoney(l.statutory),
          net: serializeMoney(l.net),
          // non-money metrics:
          daysPaid: Number(l.daysPaid),
          lopDays: Number(l.lopDays),
          componentBreakdown: l.componentBreakdown,
          // Legacy compatibility properties:
          basic,
          allowances,
          netPay: serializeMoney(l.net),
          status: l.run.status,
          month: l.run.month,
          year: l.run.year,
          paymentMode: l.run.paymentMode,
          paymentReference: l.run.paymentReference,
          paidBy: l.run.paidBy,
          employee: l.employee,
        }
      })

      return Response.json({ ok: true, data: serialized, page, pageSize, total: totalLines })
    }

    // Fallback: Query legacy Payroll table if no v2 lines present yet
    const whereLegacy: Prisma.PayrollWhereInput = {}
    if (!isPayrollAdmin) {
      if (!auth.employeeId) return Response.json({ ok: true, data: [], page, pageSize, total: 0 })
      whereLegacy.employeeId = auth.employeeId
      whereLegacy.status = PAYROLL_STATUS.PAID
    } else {
      if (companyId) {
        whereLegacy.employee = { assignments: { some: { companyId } } }
      } else if (scopedIds) {
        whereLegacy.employee = { assignments: { some: { companyId: { in: scopedIds } } } }
      }
    }

    if (month) whereLegacy.month = Number(month)
    if (year) whereLegacy.year = Number(year)

    const [totalLegacy, legacyData] = await Promise.all([
      db.payroll.count({ where: whereLegacy }),
      db.payroll.findMany({
        where: whereLegacy,
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        skip,
        take: pageSize,
        include: {
          paidBy: { select: { id: true, name: true, email: true } },
          employee: {
            select: {
              id: true,
              employeeCode: true,
              user: { select: { name: true, email: true } },
              assignments: { include: { company: { select: { name: true, code: true } } } },
            },
          },
        },
      }),
    ])

    const serializedLegacy = legacyData.map((p) => ({
      ...p,
      // money fields: string by contract (serializeMoney)
      basic: serializeMoney(p.basic),
      allowances: serializeMoney(p.allowances),
      deductions: serializeMoney(p.deductions),
      netPay: serializeMoney(p.netPay),
    }))

    return Response.json({ ok: true, data: serializedLegacy, page, pageSize, total: totalLegacy })
  })
}

// POST /api/payroll - generate payroll run through engine (HR+)
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(
        403,
        'Payroll generation is disabled outside approved demo environments until durable legal-entity and pay rules are configured'
      )
    }

    const body = validateBody(payrollCreateSchema, await req.json())
    const month = Number(body.month)
    const year = Number(body.year)

    const scopedIds = await getScopedCompanyIds(auth)
    if (body.companyId) {
      assertCompanyInScope(body.companyId, scopedIds)
    }

    // Resolve target company for this payroll run
    let targetCompanyId = body.companyId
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

    // Month rule: payroll creation is allowed only when month M has fully ended in the company timezone
    const targetComp = await db.company.findUnique({
      where: { id: targetCompanyId },
      select: { timezone: true },
    })
    if (!targetComp) {
      throw new ApiError(404, 'Company not found')
    }
    const tz = targetComp.timezone || 'Asia/Kolkata'
    const nowZoned = toZonedParts(new Date().toISOString(), tz)
    const isEnded = nowZoned.year > year || (nowZoned.year === year && nowZoned.month > month)
    if (!isEnded) {
      throw new ApiError(400, 'Month not yet ended')
    }

    // Idempotency check: re-running for the same company/month/year returns the existing run
    const existingRun = await db.payrollRun.findUnique({
      where: {
        companyId_month_year: {
          companyId: targetCompanyId,
          month,
          year,
        },
      },
      include: {
        lines: {
          include: {
            employee: {
              select: {
                employeeCode: true,
                user: { select: { name: true, email: true } },
              },
            },
          },
        },
      },
    })

    if (existingRun) {
      // LOCKED, PROCESSED, or PAID blocks recompute; DRAFT returns existing run idempotently
      return Response.json({
        ok: true,
        data: {
          id: existingRun.id,
          companyId: existingRun.companyId,
          month: existingRun.month,
          year: existingRun.year,
          status: existingRun.status,
          // money fields: string by contract (serializeMoney)
          totalGross: serializeMoney(existingRun.totalGross),
          totalDeductions: serializeMoney(existingRun.totalDeductions),
          totalStatutory: serializeMoney(existingRun.totalStatutory),
          totalNet: serializeMoney(existingRun.totalNet),
          created: 0,
          skipped: [], // array, never omitted
          skippedCount: existingRun.lines.length,
          lines: existingRun.lines,
          isIdempotent: true,
          recomputeBlocked: existingRun.status !== PAYROLL_STATUS.DRAFT,
        },
      })
    }

    const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))

    // Query active employees or employees with exitDate >= monthStart assigned to target company (exclude SUPER_ADMIN owners)
    const rawEmployees = await db.employee.findMany({
      where: {
        assignments: { some: { companyId: targetCompanyId } },
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
        OR: [
          { status: 'ACTIVE' },
          { exitDate: { gte: monthStart } },
        ],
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

    // Execute Payroll Run Orchestration in ONE atomic transaction
    const { run, linesCreated, skipped } = await db.$transaction(async (tx) => {
      // 1. Verify effective CompanyPayRule for this payroll period
      const resolvedPayRule = await resolveCompanyPayRuleForPeriod(
        tx,
        targetCompanyId,
        year,
        month
      )
      if (!resolvedPayRule) {
        throw new ApiError(400, 'Company pay rule is not configured')
      }
      const payRule = resolvedPayRule.raw

      // 2. Exclude employees whose exit-month salary is already settled via Full & Final
      const settledCases = tx.fullAndFinalCase
        ? await tx.fullAndFinalCase.findMany({
            where: {
              companyId: targetCompanyId,
              salaryMonth: month,
              salaryYear: year,
              finalSalaryIncluded: true,
              status: { in: [FULL_AND_FINAL_STATUS.APPROVED, FULL_AND_FINAL_STATUS.PAID] },
            },
            select: { employeeId: true },
          })
        : []
      const settledEmployeeIds = new Set(settledCases.map((c) => c.employeeId))
      const eligibleEmployees = employees.filter((e) => !settledEmployeeIds.has(e.id))
      if (!eligibleEmployees.length) {
        throw new ApiError(400, 'No unsettled active employees in scope for this payroll period')
      }

      // 3. Create PayrollRun header in DRAFT status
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

      const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
      const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))
      const monthEndDay = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0))
      const workingDaysRes = await getWorkingDaysInRange(targetCompanyId, monthStart, monthEndDay, tx)
      const totalWorkingDaysInMonth = workingDaysRes.totalWorkingDays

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
      let createdLinesCount = 0

      // 4. Process each eligible employee through the pure calculation engine
      for (const emp of eligibleEmployees) {
        let attendanceCounts: Awaited<ReturnType<typeof loadAttendanceSummary>>
        try {
          attendanceCounts = await loadAttendanceSummary(tx, {
            employeeId: emp.id,
            companyId: targetCompanyId,
            monthStart,
            monthEnd,
            timeZone: payRule.timezone || tz,
            joinedAt: emp.joinedAt,
            exitDate: emp.exitDate,
          })
        } catch (err) {
          if (err instanceof PayrollCalculationError) {
            console.warn(`[PAYROLL_SKIP] Employee ${emp.employeeCode} skipped: ${err.message}`)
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

        // Upsert AttendanceSummary
        const summary = await tx.attendanceSummary.upsert({
          where: {
            employeeId_companyId_month_year: {
              employeeId: emp.id,
              companyId: targetCompanyId,
              month,
              year,
            },
          },
          create: {
            employeeId: emp.id,
            companyId: targetCompanyId,
            month,
            year,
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

        // Prior financial-year TDS and declared deductions for this run period
        const { previousTdsDeducted, declaredDeductions } = await loadTdsContext(tx, {
          employeeId: emp.id,
          companyId: targetCompanyId,
          month,
          year,
          declarations: emp.statutoryProfile?.declarations,
        })

        // Compute pure payslip draft via calculation engine (isolated per-employee)
        let draft: PayrollLineDraft
        try {
          draft = computePayslip({
            runId: payrollRun.id,
            companyId: targetCompanyId,
            month,
            year,
            employee: emp,
            payRule,
            summary,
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
            console.warn(`[PAYROLL_SKIP] Employee ${emp.employeeCode} skipped: ${err.message}`)
            skippedEmployees.push({
              employeeId: emp.id,
              employeeCode: emp.employeeCode,
              employeeName: emp.user?.name || 'Unknown',
              reason: err.message,
            })
            continue
          }
          // Any other error type must abort the transaction
          throw err
        }

        // Ingest pending adjustments for this employee (Late Biometric Punches / Adjustments)
        let adjustmentAdditions = new Prisma.Decimal('0.00')
        let adjustmentDeductions = new Prisma.Decimal('0.00')
        const adjustmentBreakdownItems: Array<{ id: string; type: string; reason: string; amount: string }> = []

        const pendingAdjustments = await tx.payrollAdjustment.findMany({
          where: {
            companyId: targetCompanyId,
            employeeId: emp.id,
            status: 'PENDING',
            OR: [
              { targetYear: { lt: year } },
              { targetYear: year, targetMonth: { lte: month } },
            ],
          },
        })

        for (const adj of pendingAdjustments) {
          const adjAmt = new Prisma.Decimal(adj.amount.toString())
          if (adj.type === 'ADDITION') {
            adjustmentAdditions = adjustmentAdditions.add(adjAmt)
          } else if (adj.type === 'DEDUCTION') {
            adjustmentDeductions = adjustmentDeductions.add(adjAmt)
          }
          adjustmentBreakdownItems.push({
            id: adj.id,
            type: adj.type,
            reason: adj.reason,
            amount: adjAmt.toString(),
          })
        }

        const finalGross = draft.gross.add(adjustmentAdditions)
        const finalDeductions = draft.deductions.add(adjustmentDeductions)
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
        if (adjustmentBreakdownItems.length > 0) {
          try {
            const parsed = JSON.parse(draft.componentBreakdown)
            parsed.adjustments = adjustmentBreakdownItems
            finalComponentBreakdown = JSON.stringify(parsed)
          } catch {
            // Keep unchanged if json parse fails
          }
        }

        createdLinesCount++

        // Create PayrollLine
        await tx.payrollLine.create({
          data: {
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
          },
        })

        if (pendingAdjustments.length > 0) {
          await tx.payrollAdjustment.updateMany({
            where: {
              id: { in: pendingAdjustments.map((a) => a.id) },
            },
            data: {
              status: 'APPLIED',
              appliedAt: new Date(),
              appliedRunId: payrollRun.id,
            },
          })
          const lpIds = pendingAdjustments.map((a) => a.sourceLatePunchId).filter((id): id is string => Boolean(id))
          if (lpIds.length > 0) {
            await tx.latePunchQueue.updateMany({
              where: { id: { in: lpIds } },
              data: { status: 'APPLIED' },
            })
          }
        }

        // Upsert legacy Payroll record for backwards compatibility using authoritative engine breakdown
        const parsedLegacy = parseEarningsBreakdown(finalComponentBreakdown)
        const basicAmount =
          parsedLegacy.basic !== null ? new Prisma.Decimal(parsedLegacy.basic) : new Prisma.Decimal('0.00')
        const allowancesAmount = finalGross.sub(basicAmount)

        const otherCompanyLine = await tx.payrollLine.findFirst({
          where: {
            employeeId: emp.id,
            run: {
              companyId: { not: targetCompanyId },
              month,
              year,
            },
          },
          select: { id: true },
        })
        const existingLegacy = await tx.payroll.findUnique({
          where: {
            employeeId_month_year: {
              employeeId: emp.id,
              month,
              year,
            },
          },
          select: { id: true, status: true },
        })

        // Fail safely: never overwrite PAID legacy rows or ambiguous shared-employee legacy rows
        if (!existingLegacy) {
          await tx.payroll.create({
            data: {
              employeeId: emp.id,
              month,
              year,
              basic: basicAmount,
              allowances: allowancesAmount,
              deductions: finalDeductions,
              netPay: finalNet,
              status: PAYROLL_STATUS.DRAFT,
              generatedById: auth.userId,
            },
          })
        } else if (!otherCompanyLine && existingLegacy.status !== PAYROLL_STATUS.PAID) {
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

      // 4. Update PayrollRun header totals
      const updatedRun = await tx.payrollRun.update({
        where: { id: payrollRun.id },
        data: {
          totalGross,
          totalDeductions,
          totalStatutory,
          totalNet,
        },
      })

      // 5. Audit Log entry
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

    return Response.json({
      ok: true,
      data: {
        id: run.id,
        companyId: run.companyId,
        month: run.month,
        year: run.year,
        status: run.status,
        // money fields: string by contract (serializeMoney)
        totalGross: serializeMoney(run.totalGross),
        totalDeductions: serializeMoney(run.totalDeductions),
        totalStatutory: serializeMoney(run.totalStatutory),
        totalNet: serializeMoney(run.totalNet),
        created: linesCreated,
        skipped: skipped,
      },
    })
  })
}

import type { AuthContext } from '@/lib/api-auth'

async function assertPaidStepUp(
  auth: AuthContext,
  rawBody: Record<string, unknown>,
  parsedEmail: string | undefined,
  entityId: string,
  req: Request
): Promise<void> {
  if (auth.role !== ROLES.SUPER_ADMIN) {
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Payroll', entityId, {
      reason: 'Only SUPER_ADMIN can mark payroll as PAID',
    }).catch(() => {})
    throw new ApiError(403, 'Forbidden: only Super Admin can mark payroll as PAID')
  }

  // Passwords must NEVER travel in headers; x-step-up-email and x-step-up-password are rejected.
  const stepUpEmail =
    typeof rawBody.email === 'string'
      ? rawBody.email.trim()
      : typeof parsedEmail === 'string'
        ? parsedEmail.trim()
        : ''
  const stepUpPassword = typeof rawBody.password === 'string' ? rawBody.password : ''

  if (!stepUpEmail || !stepUpPassword) {
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Payroll', entityId, {
      reason: 'Missing step-up credentials in request body',
    }).catch(() => {})
    throw new ApiError(
      403,
      'Forbidden: step-up authentication required (email and password must be provided in request body)'
    )
  }

  try {
    await verifySuperadminStepUp(auth, stepUpEmail, stepUpPassword, req)
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      throw new ApiError(403, err.message)
    }
    throw err
  }
}

// PATCH /api/payroll?id=&runId= - update run/process (COMPANY_ADMIN in scope, SUPER_ADMIN) or mark PAID (SUPER_ADMIN + step-up)
export async function PATCH(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(
        403,
        'Payroll modification is disabled outside approved demo environments until durable legal-entity and pay rules are configured'
      )
    }

    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    const runId = url.searchParams.get('runId')
    if (!id && !runId) {
      throw new ApiError(400, 'id or runId required')
    }

    const rawJson = await req.json().catch(() => ({}))
    const rawBody =
      rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)
        ? (rawJson as Record<string, unknown>)
        : {}
    const body = validateBody(payrollUpdateSchema, rawBody)

    if (body.status === PAYROLL_STATUS.PAID) {
      await assertPaidStepUp(auth, rawBody, body.email, id || runId || 'unknown', req)
    }

    const scopedIds = await getScopedCompanyIds(auth)

    // Case 1: Operating on PayrollRun
    const targetRunId = runId || (!id?.startsWith('line_') ? id : null)
    const existingRun = targetRunId
      ? await db.payrollRun.findUnique({
          where: { id: targetRunId },
          include: { lines: true },
        })
      : null

    if (existingRun) {
      if (scopedIds) {
        assertCompanyInScope(existingRun.companyId, scopedIds)
      }

      if (existingRun.status === PAYROLL_STATUS.PAID) {
        throw new ApiError(400, 'Paid payroll records are immutable')
      }

      if (body.status !== undefined) {
        if (!PAYROLL_STATUSES.includes(body.status)) {
          throw new ApiError(400, 'Invalid payroll status')
        }
        validateAdjacentStatusTransition(existingRun.status, body.status)
      }

      const nextStatus = body.status ?? existingRun.status

      if (nextStatus === PAYROLL_STATUS.PROCESSED && existingRun.status !== PAYROLL_STATUS.PROCESSED) {
        const runComp = await db.company.findUnique({
          where: { id: existingRun.companyId },
          select: { timezone: true },
        })
        if (!runComp) {
          throw new ApiError(404, 'Company not found')
        }
        const tz = runComp.timezone || 'Asia/Kolkata'
        const nowZoned = toZonedParts(new Date().toISOString(), tz)
        const isEnded =
          nowZoned.year > existingRun.year ||
          (nowZoned.year === existingRun.year && nowZoned.month > existingRun.month)
        if (!isEnded) {
          throw new ApiError(400, 'Month not yet ended')
        }

        const exceptions = await getUnresolvedAttendanceExceptions(existingRun.companyId, existingRun.month, existingRun.year, db)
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
          throw new ApiError(403, 'Forbidden: approver cannot finalize a payroll run that includes their own employee record')
        }

        if (existingRun.preparedById) {
          if (existingRun.preparedById === auth.userId) {
            const superAdminCount = await db.user.count({
              where: { role: ROLES.SUPER_ADMIN, isActive: true },
            })
            if (superAdminCount > 1) {
              throw new ApiError(403, 'Forbidden: preparer cannot finalize payroll when multiple Super Admins exist')
            }
            isSoleSuperAdminSelfFinalized = true
          }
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

        // Re-read authoritative run totals and lines AFTER acquiring the row lock so concurrent
        // DRAFT exception recalculations committed before our lock are never overwritten with stale data.
        const freshRun = await tx.payrollRun.findUnique({ where: { id: existingRun.id } })
        if (!freshRun || freshRun.status !== existingRun.status) {
          throw new ApiError(409, 'Payroll run is no longer in ' + existingRun.status + ' status')
        }
        const freshLines = await tx.payrollLine.findMany({ where: { runId: existingRun.id } })

        let runningGross = freshRun.totalGross
        let runningDeductions = freshRun.totalDeductions
        let runningStatutory = freshRun.totalStatutory
        let runningNet = freshRun.totalNet
        const manualEmployeeCodes: string[] = []

        if (
          nextStatus === PAYROLL_STATUS.LOCKED &&
          freshRun.status === PAYROLL_STATUS.DRAFT &&
          freshLines.length > 0
        ) {
          // Verify draft lines are consistent with current attendance, pay rules, salary structures, and applied adjustments before locking.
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

          const staleLines: Array<{ employeeId: string; employeeCode: string; fields: string[] }> = []
          const calcErrors: Array<{ employeeId: string; employeeCode: string; error: string }> = []

          for (const emp of activeEmployees) {
            const existingLine = freshLines.find((l) => l.employeeId === emp.id)
            if (!existingLine || isManualPayrollLine(existingLine)) {
              continue
            }

            let attendanceCounts: Awaited<ReturnType<typeof loadAttendanceSummary>>
            try {
              attendanceCounts = await loadAttendanceSummary(tx, {
                employeeId: emp.id,
                companyId: freshRun.companyId,
                monthStart,
                monthEnd,
                timeZone: resolvedLockRule?.timezone || comp.payRule?.timezone || comp.timezone || 'Asia/Kolkata',
                joinedAt: emp.joinedAt,
                exitDate: emp.exitDate,
              })
            } catch (err) {
              if (err instanceof PayrollCalculationError) {
                calcErrors.push({ employeeId: emp.id, employeeCode: emp.employeeCode, error: err.message })
                continue
              }
              throw err
            }

            const { previousTdsDeducted, declaredDeductions } = await loadTdsContext(tx, {
              employeeId: emp.id,
              companyId: existingRun.companyId,
              month: existingRun.month,
              year: existingRun.year,
              declarations: emp.statutoryProfile?.declarations,
              excludeRunId: existingRun.id,
            })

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

            const appliedAdjustments = await tx.payrollAdjustment.findMany({
              where: {
                companyId: existingRun.companyId,
                employeeId: emp.id,
                status: 'APPLIED',
                appliedRunId: existingRun.id,
              },
            })
            const pendingAdjustments = await tx.payrollAdjustment.findMany({
              where: {
                companyId: existingRun.companyId,
                employeeId: emp.id,
                status: 'PENDING',
                OR: [
                  { targetYear: { lt: existingRun.year } },
                  { targetYear: existingRun.year, targetMonth: { lte: existingRun.month } },
                ],
              },
            })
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

            const fields: string[] = []
            const cmpDec = (label: string, prev: Prisma.Decimal | null | undefined, next: Prisma.Decimal) => {
              if (prev == null) return
              if (!new Prisma.Decimal(prev.toString()).equals(next)) fields.push(label)
            }
            cmpDec('gross', existingLine.gross, finalGross)
            cmpDec('deductions', existingLine.deductions, finalDeductions)
            cmpDec('statutory', existingLine.statutory, draft.statutory)
            cmpDec('tds', existingLine.tds, draft.tds)
            cmpDec('net', existingLine.net, finalNet)
            cmpDec('daysPaid', existingLine.daysPaid, draft.daysPaid)
            cmpDec('lopDays', existingLine.lopDays, draft.lopDays)
            fields.push(...comparePayrollComponentBreakdown(existingLine.componentBreakdown, finalComponentBreakdown))

            if (fields.length > 0) {
              staleLines.push({ employeeId: emp.id, employeeCode: emp.employeeCode, fields })
            }
          }

          if (staleLines.length > 0) {
            throw new ApiError(
              409,
              'Draft payroll is out of sync with current attendance or salary inputs; recalculate before locking',
              { ok: false, staleLines }
            )
          }

          if (calcErrors.length > 0) {
            throw new ApiError(400, 'Calculation errors: ' + calcErrors.map((e) => e.error).join('; '), {
              ok: false,
              errors: calcErrors,
            })
          }
        }

        if (nextStatus === PAYROLL_STATUS.PROCESSED && existingRun.status !== PAYROLL_STATUS.PROCESSED) {
          // 1. Validate exceptions first inside the same transaction; if any exist, abort
          const exceptions = await getUnresolvedAttendanceExceptions(
            existingRun.companyId,
            existingRun.month,
            existingRun.year,
            tx
          )
          if (exceptions.length > 0) {
            throw new ApiError(400, 'Unresolved attendance exceptions', { ok: false, exceptions })
          }

          // 2. Recompute every employee's PayrollLine and run totals INSIDE the transaction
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
          const employees = lineEmployeeIds.length > 0
            ? await tx.employee.findMany({
                where: {
                  id: { in: lineEmployeeIds },
                },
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
          const totalWorkingDaysInMonth = activeEmployees.length > 0
            ? (await getWorkingDaysInRange(existingRun.companyId, monthStart, monthEndDay, tx)).totalWorkingDays
            : 0

          for (const emp of activeEmployees) {
            const existingLine = freshLines.find((l) => l.employeeId === emp.id)
            let isManualLine = existingLine?.isManual ?? false
            if (!isManualLine && existingLine?.componentBreakdown) {
              try {
                const parsed = JSON.parse(existingLine.componentBreakdown)
                if (parsed.isManual === true) {
                  isManualLine = true
                }
              } catch {}
            }

            if (isManualLine && existingLine) {
              manualEmployeeCodes.push(emp.employeeCode)
              continue
            }

            let attendanceCounts: Awaited<ReturnType<typeof loadAttendanceSummary>>
            try {
              attendanceCounts = await loadAttendanceSummary(tx, {
                employeeId: emp.id,
                companyId: existingRun.companyId,
                monthStart,
                monthEnd,
                timeZone: resolvedRecalcRule?.timezone || comp.payRule?.timezone || comp.timezone || 'Asia/Kolkata',
                joinedAt: emp.joinedAt,
                exitDate: emp.exitDate,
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

            const summary = await tx.attendanceSummary.upsert({
              where: {
                employeeId_companyId_month_year: {
                  employeeId: emp.id,
                  companyId: existingRun.companyId,
                  month: existingRun.month,
                  year: existingRun.year,
                },
              },
              create: {
                employeeId: emp.id,
                companyId: existingRun.companyId,
                month: existingRun.month,
                year: existingRun.year,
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

            // Prior financial-year TDS and declared deductions (shared helper matches POST /api/payroll)
            const { previousTdsDeducted, declaredDeductions } = await loadTdsContext(tx, {
              employeeId: emp.id,
              companyId: existingRun.companyId,
              month: existingRun.month,
              year: existingRun.year,
              declarations: emp.statutoryProfile?.declarations,
              excludeRunId: existingRun.id,
            })

            let draft: PayrollLineDraft
            try {
              draft = computePayslip({
                runId: existingRun.id,
                companyId: existingRun.companyId,
                month: existingRun.month,
                year: existingRun.year,
                employee: emp,
                payRule,
                summary,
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

            const appliedAdjustments = await tx.payrollAdjustment.findMany({
              where: {
                companyId: existingRun.companyId,
                employeeId: emp.id,
                status: 'APPLIED',
                appliedRunId: existingRun.id,
              },
            })

            const pendingAdjustments = await tx.payrollAdjustment.findMany({
              where: {
                companyId: existingRun.companyId,
                employeeId: emp.id,
                status: 'PENDING',
                OR: [
                  { targetYear: { lt: existingRun.year } },
                  { targetYear: existingRun.year, targetMonth: { lte: existingRun.month } },
                ],
              },
            })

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
                const parsed = JSON.parse(draft.componentBreakdown)
                parsed.adjustments = adjSummary.items
                finalComponentBreakdown = JSON.stringify(parsed)
              } catch {
                // Keep unchanged
              }
            }

            if (existingLine) {
              const fields: string[] = []
              const cmpDec = (label: string, prev: Prisma.Decimal | null | undefined, next: Prisma.Decimal) => {
                if (prev == null) return
                if (!new Prisma.Decimal(prev.toString()).equals(next)) fields.push(label)
              }
              cmpDec('gross', existingLine.gross, finalGross)
              cmpDec('deductions', existingLine.deductions, finalDeductions)
              cmpDec('statutory', existingLine.statutory, draft.statutory)
              cmpDec('tds', existingLine.tds, draft.tds)
              cmpDec('net', existingLine.net, finalNet)
              cmpDec('daysPaid', existingLine.daysPaid, draft.daysPaid)
              cmpDec('lopDays', existingLine.lopDays, draft.lopDays)
              fields.push(...comparePayrollComponentBreakdown(existingLine.componentBreakdown, finalComponentBreakdown))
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

            if (pendingAdjustments.length > 0) {
              await tx.payrollAdjustment.updateMany({
                where: {
                  id: { in: pendingAdjustments.map((a) => a.id) },
                },
                data: {
                  status: 'APPLIED',
                  appliedAt: new Date(),
                  appliedRunId: existingRun.id,
                },
              })
              const lpIds = pendingAdjustments.map((a) => a.sourceLatePunchId).filter((id): id is string => Boolean(id))
              if (lpIds.length > 0) {
                await tx.latePunchQueue.updateMany({
                  where: { id: { in: lpIds } },
                  data: { status: 'APPLIED' },
                })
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

        // Synchronize legacy Payroll records unambiguously for this run only (never mutate PAID or shared cross-company rows)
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
          for (const line of freshLines) {
            const emp = employees.find((e) => e.id === line.employeeId)
            if (emp?.user?.role === ROLES.SUPER_ADMIN) {
              continue
            }
            if (emp?.userId) {
              await tx.notification.create({
                data: {
                  userId: emp.userId,
                  title: 'Payslip available',
                  message: `Salary paid and payslip for ${freshRun.month}/${freshRun.year} is available.`,
                  link: `/payroll/${line.id}/slip`,
                },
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
            manualLinesPreserved: manualEmployeeCodes.length,
            manualEmployeeCodes,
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

        return { updatedRun: run, paidRecipients: paidRecipientsList, manualEmployeeCodes }
      })

      // Queue payslipReady email on PAYROLL PAID transition (outside DB transaction; failures log to EmailLog without failing transition)
      if (paidRecipients.length > 0) {
        await Promise.allSettled(
          paidRecipients.map((recipient) =>
            sendPayslipReadyEmail(recipient.email, {
              name: recipient.name,
              month: existingRun.month,
              year: existingRun.year,
              netPay: recipient.netPay,
              viewUrl: `/payroll/${recipient.id}/slip`,
            }).catch((err) => console.error('[EMAIL:PAYROLL_PAID_ERROR]', err))
          )
        )
      }

      return Response.json({
        ok: true,
        data: {
          ...updatedRun,
          // money fields: string by contract (serializeMoney)
          totalGross: serializeMoney(updatedRun.totalGross),
          totalDeductions: serializeMoney(updatedRun.totalDeductions),
          totalStatutory: serializeMoney(updatedRun.totalStatutory),
          totalNet: serializeMoney(updatedRun.totalNet),
          manualLinesPreserved: manualEmployeeCodes.length,
          manualEmployeeCodes,
        },
      })
    }

    // Case 2: Operating on single legacy Payroll or PayrollLine record
    const targetId = id!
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
      if (!PAYROLL_STATUSES.includes(body.status)) {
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
      const targetComp = companyId
        ? await db.company.findUnique({
            where: { id: companyId },
            select: { timezone: true },
          })
        : null
      const tz = targetComp?.timezone || 'Asia/Kolkata'
      const nowZoned = toZonedParts(new Date().toISOString(), tz)
      const isEnded =
        nowZoned.year > existing.year ||
        (nowZoned.year === existing.year && nowZoned.month > existing.month)
      if (!isEnded) {
        throw new ApiError(400, 'Month not yet ended')
      }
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
    const allowancesDec = body.allowances != null ? toDecimal(body.allowances) : toDecimal(existing.allowances)
    const deductionsDec = body.deductions != null ? toDecimal(body.deductions) : toDecimal(existing.deductions)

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

      // Any manual amount edit writes an audit entry with before/after
      if (hasAmountEdit) {
        await logAudit(tx, auth.userId, AUDIT_ACTIONS.PAYROLL_MANUAL_EDIT, 'Payroll', targetId, {
          before: {
            // money fields: string by contract (serializeMoney)
            basic: serializeMoney(existing.basic),
            allowances: serializeMoney(existing.allowances),
            deductions: serializeMoney(existing.deductions),
            netPay: serializeMoney(existing.netPay),
          },
          after: {
            // money fields: string by contract (serializeMoney)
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

    // Queue payslipReady email on single PAYROLL PAID transition (outside DB transaction; respects EMAIL_ENABLED)
    if (singlePaidRecipient) {
      await sendPayslipReadyEmail(singlePaidRecipient.email, {
        name: singlePaidRecipient.name,
        month: updatedRec.month,
        year: updatedRec.year,
        netPay: singlePaidRecipient.netPay,
        viewUrl: `/payroll/${singlePaidRecipient.id}/slip`,
      }).catch((err) => console.error('[EMAIL:SINGLE_PAYROLL_PAID_ERROR]', err))
    }

    return Response.json({
      ok: true,
      data: {
        ...updatedRec,
        // money fields: string by contract (serializeMoney)
        basic: serializeMoney(updatedRec.basic),
        allowances: serializeMoney(updatedRec.allowances),
        deductions: serializeMoney(updatedRec.deductions),
        netPay: serializeMoney(updatedRec.netPay),
      },
    })
  })
}
