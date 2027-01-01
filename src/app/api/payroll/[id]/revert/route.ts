import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  assertCompanyInScope,
  getScopedCompanyIds,
  parseJsonBody,
} from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { ROLES, PAYROLL_STATUS, PAYROLL_REASON_MIN, AUDIT_ACTIONS } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'
import { lockPayrollPeriod, lockPayrollRunRow } from '@/lib/attendance/lock'
import { parseEarningsBreakdown, serializeMoney } from '@/lib/payroll/money'
import { reconcileLineAfterAdjustmentRelease } from '@/lib/payroll/recalculate-draft'
import { lockCompanyAssignmentsForShare } from '@/lib/payroll/run-service'

const ZERO = new Prisma.Decimal('0.00')

const revertSchema = z.object({
  reason: z.string().trim().min(PAYROLL_REASON_MIN, `Reason must be at least ${PAYROLL_REASON_MIN} characters`),
})

// POST /api/payroll/[id]/revert - SUPER_ADMIN or COMPANY_ADMIN (in scope) reverts LOCKED/PROCESSED payroll to DRAFT before PAID
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await params

    const run = await db.payrollRun.findUnique({
      where: { id },
    })
    if (!run) {
      throw new ApiError(404, 'Payroll run not found')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    assertCompanyInScope(run.companyId, scopedIds)

    if (run.status === PAYROLL_STATUS.PAID) {
      throw new ApiError(400, 'Paid payroll records are immutable')
    }

    if (run.status !== PAYROLL_STATUS.LOCKED && run.status !== PAYROLL_STATUS.PROCESSED) {
      throw new ApiError(
        400,
        `Cannot revert payroll in ${run.status} status; only LOCKED or PROCESSED runs can be reverted to DRAFT`
      )
    }

    const body = validateBody(revertSchema, await parseJsonBody(req))

    const updated = await db.$transaction(async (tx) => {
      // Global lock order: lockPayrollPeriod -> EmployeeCompanyAssignment FOR SHARE -> PayrollRun FOR UPDATE -> PayrollAdjustment -> PayrollLine -> Payroll
      await lockPayrollPeriod(tx, run.companyId, run.year, run.month)
      await lockCompanyAssignmentsForShare(tx, run.companyId)

      const lockedRun = await lockPayrollRunRow(tx, run.id)
      if (!lockedRun) {
        throw new ApiError(404, 'Payroll run not found')
      }
      assertCompanyInScope(lockedRun.companyId, scopedIds)

      if (lockedRun.status === PAYROLL_STATUS.PAID) {
        throw new ApiError(400, 'Paid payroll records are immutable')
      }
      if (lockedRun.status !== PAYROLL_STATUS.LOCKED && lockedRun.status !== PAYROLL_STATUS.PROCESSED) {
        throw new ApiError(
          400,
          `Cannot revert payroll in ${lockedRun.status} status; only LOCKED or PROCESSED runs can be reverted to DRAFT`
        )
      }
      if (lockedRun.status !== run.status) {
        throw new ApiError(409, `Payroll run is no longer in ${run.status} status`)
      }

      const beforeRun = await tx.payrollRun.findUnique({ where: { id: lockedRun.id } })
      if (!beforeRun) {
        throw new ApiError(404, 'Payroll run not found')
      }

      // Atomic state transition guard prevents concurrent PAID/revert race conditions
      const guard = await tx.payrollRun.updateMany({
        where: { id: lockedRun.id, status: lockedRun.status },
        data: {
          status: PAYROLL_STATUS.DRAFT,
          lockedAt: null,
          processedAt: null,
        },
      })
      if (guard.count === 0) {
        throw new ApiError(409, `Payroll run is no longer in ${lockedRun.status} status`)
      }

      // Lock APPLIED adjustments belonging to this run in deterministic ascending ID order
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM "PayrollAdjustment"
        WHERE "companyId" = ${lockedRun.companyId}
          AND "appliedRunId" = ${lockedRun.id}
          AND status = 'APPLIED'
        ORDER BY id ASC
        FOR UPDATE
      `

      const appliedAdjustments = (await tx.payrollAdjustment.findMany({
        where: {
          companyId: lockedRun.companyId,
          appliedRunId: lockedRun.id,
          status: 'APPLIED',
        },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          employeeId: true,
          type: true,
          amount: true,
          sourceLatePunchId: true,
        },
      })) ?? []

      const appliedByEmp = new Map<string, typeof appliedAdjustments>()
      for (const adj of appliedAdjustments) {
        const list = appliedByEmp.get(adj.employeeId) ?? []
        list.push(adj)
        appliedByEmp.set(adj.employeeId, list)
      }

      // Reconcile affected lines and compute updated aggregate totals
      const runLines = await tx.payrollLine.findMany({
        where: { runId: lockedRun.id },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          employeeId: true,
          gross: true,
          deductions: true,
          statutory: true,
          net: true,
          isManual: true,
          componentBreakdown: true,
        },
      })

      let reconciledLineCount = 0
      let preservedManualLineCount = 0
      const updatedLineByEmp = new Map<
        string,
        { gross: Prisma.Decimal; deductions: Prisma.Decimal; net: Prisma.Decimal; componentBreakdown: string | null }
      >()

      for (const line of runLines) {
        const releasedForEmp = appliedByEmp.get(line.employeeId) ?? []
        if (releasedForEmp.length === 0) continue

        const reconciled = reconcileLineAfterAdjustmentRelease(line, releasedForEmp)
        if (!reconciled.ok) {
          throw new ApiError(409, reconciled.error)
        }
        if (line.isManual) {
          preservedManualLineCount += 1
        }
        if (reconciled.changed) {
          await tx.payrollLine.update({
            where: { id: line.id },
            data: {
              ...(reconciled.amountsChanged
                ? {
                    gross: reconciled.gross,
                    deductions: reconciled.deductions,
                    net: reconciled.net,
                  }
                : {}),
              componentBreakdown: reconciled.componentBreakdown,
            },
          })
          reconciledLineCount += 1
          if (reconciled.amountsChanged) {
            updatedLineByEmp.set(line.employeeId, {
              gross: reconciled.gross,
              deductions: reconciled.deductions,
              net: reconciled.net,
              componentBreakdown: reconciled.componentBreakdown,
            })
          }
        }
      }

      // Restore linked APPLIED late punches back to APPROVED (never resurrect DROPPED/REJECTED)
      const lpIds = Array.from(
        new Set(
          appliedAdjustments
            .map((a) => a.sourceLatePunchId)
            .filter((lpId): lpId is string => Boolean(lpId))
        )
      )

      let releasedLatePunchCount = 0
      if (lpIds.length > 0) {
        const lpRes = await tx.latePunchQueue.updateMany({
          where: {
            id: { in: lpIds },
            companyId: lockedRun.companyId,
            status: 'APPLIED',
          },
          data: { status: 'APPROVED' },
        })
        releasedLatePunchCount = lpRes?.count ?? 0
      }

      // Release ONLY APPLIED adjustments belonging to this run/company back to PENDING
      const releasedAdjIds = appliedAdjustments.map((a) => a.id)
      if (releasedAdjIds.length > 0) {
        const releasedRes = await tx.payrollAdjustment.updateMany({
          where: {
            id: { in: releasedAdjIds },
            companyId: lockedRun.companyId,
            appliedRunId: lockedRun.id,
            status: 'APPLIED',
          },
          data: {
            status: 'PENDING',
            appliedRunId: null,
            appliedAt: null,
          },
        })
        if (releasedRes.count !== releasedAdjIds.length) {
          throw new ApiError(409, 'Payroll adjustments were concurrently modified during revert; please retry')
        }
      }

      // Recompute authoritative run totals from PayrollLine aggregates
      let nextTotalGross = beforeRun.totalGross
      let nextTotalDeductions = beforeRun.totalDeductions
      let nextTotalStatutory = beforeRun.totalStatutory
      let nextTotalNet = beforeRun.totalNet

      if (tx.payrollLine.aggregate && (runLines.length > 0 || reconciledLineCount > 0)) {
        const lineAggregates = await tx.payrollLine.aggregate({
          where: { runId: lockedRun.id },
          _sum: {
            gross: true,
            deductions: true,
            statutory: true,
            net: true,
          },
        })
        nextTotalGross = lineAggregates?._sum?.gross ?? ZERO
        nextTotalDeductions = lineAggregates?._sum?.deductions ?? ZERO
        nextTotalStatutory = lineAggregates?._sum?.statutory ?? ZERO
        nextTotalNet = lineAggregates?._sum?.net ?? ZERO
      }

      const updatedRun = await tx.payrollRun.update({
        where: { id: lockedRun.id },
        data: {
          totalGross: nextTotalGross,
          totalDeductions: nextTotalDeductions,
          totalStatutory: nextTotalStatutory,
          totalNet: nextTotalNet,
        },
      })

      // Update legacy payroll records ONLY for unambiguous single-company employees in this run and never PAID rows
      const runEmployeeIds = runLines.map((l) => l.employeeId)
      if (runEmployeeIds.length > 0) {
        const otherCompanyLines = await tx.payrollLine.findMany({
          where: {
            employeeId: { in: runEmployeeIds },
            run: {
              companyId: { not: lockedRun.companyId },
              month: lockedRun.month,
              year: lockedRun.year,
            },
          },
          select: { employeeId: true },
        })
        const sharedEmployeeIds = new Set(otherCompanyLines.map((l) => l.employeeId))
        const safeEmployeeIds = runEmployeeIds.filter((empId) => !sharedEmployeeIds.has(empId))

        if (safeEmployeeIds.length > 0) {
          await tx.payroll.updateMany({
            where: {
              employeeId: { in: safeEmployeeIds },
              month: lockedRun.month,
              year: lockedRun.year,
              status: { not: PAYROLL_STATUS.PAID },
            },
            data: {
              status: PAYROLL_STATUS.DRAFT,
            },
          })

          // Sync reconciled non-manual legacy amounts for safe employees without touching PAID rows
          for (const empId of safeEmployeeIds) {
            const lineUpd = updatedLineByEmp.get(empId)
            if (!lineUpd) continue
            const existingLegacy = await tx.payroll.findUnique({
              where: {
                employeeId_month_year: {
                  employeeId: empId,
                  month: lockedRun.month,
                  year: lockedRun.year,
                },
              },
              select: { id: true, status: true, basic: true },
            })
            if (!existingLegacy || existingLegacy.status === PAYROLL_STATUS.PAID) continue
            const parsedLegacy = parseEarningsBreakdown(lineUpd.componentBreakdown, {
              isManual: false,
              gross: lineUpd.gross,
            })
            const basicAmount =
              parsedLegacy.basic !== null
                ? new Prisma.Decimal(parsedLegacy.basic)
                : existingLegacy.basic.lte(lineUpd.gross)
                  ? existingLegacy.basic
                  : null
            if (basicAmount === null) continue
            const allowancesAmount = lineUpd.gross.sub(basicAmount)
            if (allowancesAmount.isNegative()) continue
            await tx.payroll.update({
              where: { id: existingLegacy.id },
              data: {
                basic: basicAmount,
                allowances: allowancesAmount,
                deductions: lineUpd.deductions,
                netPay: lineUpd.net,
                status: PAYROLL_STATUS.DRAFT,
              },
            })
          }
        }
      }

      // Write sanitized audit log entry scoped to the issuing company
      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.PAYROLL_REVERT,
        'PayrollRun',
        lockedRun.id,
        {
          fromStatus: lockedRun.status,
          toStatus: PAYROLL_STATUS.DRAFT,
          reason: body.reason,
          companyId: lockedRun.companyId,
          month: lockedRun.month,
          year: lockedRun.year,
          releasedAdjustmentsCount: releasedAdjIds.length,
          releasedLatePunchCount,
          reconciledLineCount,
          preservedManualLineCount,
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
        { companyId: lockedRun.companyId }
      )

      return updatedRun
    })

    return Response.json({
      ok: true,
      message: 'Payroll run reverted to DRAFT',
      data: {
        ...updated,
        totalGross: serializeMoney(updated.totalGross),
        totalDeductions: serializeMoney(updated.totalDeductions),
        totalStatutory: serializeMoney(updated.totalStatutory),
        totalNet: serializeMoney(updated.totalNet),
      },
    })
  })
}

