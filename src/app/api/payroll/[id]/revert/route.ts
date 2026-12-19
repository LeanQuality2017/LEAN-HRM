import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, assertCompanyInScope, getScopedCompanyIds } from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { ROLES, PAYROLL_STATUS, PAYROLL_REASON_MIN } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { logAudit } from '@/lib/audit'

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

    const body = validateBody(revertSchema, await req.json())

    const updated = await db.$transaction(async (tx) => {
      // Atomic state transition guard prevents concurrent PAID/revert race conditions
      const guard = await tx.payrollRun.updateMany({
        where: { id: run.id, status: run.status },
        data: {
          status: PAYROLL_STATUS.DRAFT,
          lockedAt: null,
          processedAt: null,
        },
      })
      if (guard.count === 0) {
        throw new ApiError(409, `Payroll run is no longer in ${run.status} status`)
      }

      const updatedRun = await tx.payrollRun.findUnique({ where: { id: run.id } })
      if (!updatedRun) {
        throw new ApiError(404, 'Payroll run not found')
      }

      // Update legacy payroll records ONLY for unambiguous single-company employees in this run and never PAID rows
      const runLines = await tx.payrollLine.findMany({
        where: { runId: run.id },
        select: { employeeId: true },
      })
      const runEmployeeIds = runLines.map((l) => l.employeeId)
      if (runEmployeeIds.length > 0) {
        const otherCompanyLines = await tx.payrollLine.findMany({
          where: {
            employeeId: { in: runEmployeeIds },
            run: {
              companyId: { not: run.companyId },
              month: run.month,
              year: run.year,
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
              month: run.month,
              year: run.year,
              status: { not: PAYROLL_STATUS.PAID },
            },
            data: {
              status: PAYROLL_STATUS.DRAFT,
            },
          })
        }
      }

      // Restore linked late punches back to APPROVED
      const adjustments = (await tx.payrollAdjustment.findMany({
        where: { appliedRunId: run.id, sourceLatePunchId: { not: null } },
        select: { sourceLatePunchId: true },
      })) ?? []
      const lpIds = adjustments
        .map((a) => a.sourceLatePunchId)
        .filter((id): id is string => Boolean(id))

      if (lpIds.length > 0) {
        await tx.latePunchQueue.updateMany({
          where: { id: { in: lpIds } },
          data: { status: 'APPROVED' },
        })
      }

      // Release any PayrollAdjustment with appliedRunId = run.id back to PENDING
      await tx.payrollAdjustment.updateMany({
        where: { appliedRunId: run.id },
        data: {
          status: 'PENDING',
          appliedRunId: null,
          appliedAt: null,
        },
      })

      // Write audit log entry
      await logAudit(tx, auth.userId, 'PAYROLL_REVERT', 'PayrollRun', run.id, {
        fromStatus: run.status,
        toStatus: PAYROLL_STATUS.DRAFT,
        reason: body.reason,
        companyId: run.companyId,
        month: run.month,
        year: run.year,
      })

      return updatedRun
    })

    return Response.json({
      ok: true,
      message: 'Payroll run reverted to DRAFT',
      data: updated,
    })
  })
}

