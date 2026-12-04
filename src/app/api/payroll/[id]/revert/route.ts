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
      const updatedRun = await tx.payrollRun.update({
        where: { id: run.id },
        data: {
          status: PAYROLL_STATUS.DRAFT,
          lockedAt: null,
          processedAt: null,
        },
      })

      // Update legacy payroll records for synchronization
      await tx.payroll.updateMany({
        where: {
          employee: { assignments: { some: { companyId: run.companyId } } },
          month: run.month,
          year: run.year,
        },
        data: {
          status: PAYROLL_STATUS.DRAFT,
        },
      })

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

