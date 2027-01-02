import { requireAuth, handle, ApiError, getScopedCompanyIds } from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { ROLES } from '@/lib/constants'
import { serializeMoney } from '@/lib/payroll/money'
import { recalculateDraftPayrollRun } from '@/lib/payroll/run-service'

// POST /api/payroll/[id]/recalculate - recalculate an entire DRAFT payroll run atomically (SUPER_ADMIN, COMPANY_ADMIN in scope)
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }

    const { id } = await params
    if (!id || id.trim() === '') {
      throw new ApiError(400, 'Payroll run id is required')
    }

    const scopedIds = await getScopedCompanyIds(auth)
    const result = await recalculateDraftPayrollRun({
      auth,
      scopedIds,
      runId: id,
    })

    return Response.json({
      ok: true,
      message: 'Draft payroll run recalculated',
      data: {
        id: result.run.id,
        companyId: result.run.companyId,
        month: result.run.month,
        year: result.run.year,
        status: result.run.status,
        totalGross: serializeMoney(result.run.totalGross),
        totalDeductions: serializeMoney(result.run.totalDeductions),
        totalStatutory: serializeMoney(result.run.totalStatutory),
        totalNet: serializeMoney(result.run.totalNet),
        recalculatedCount: result.recalculatedCount,
        createdCount: result.createdCount,
        removedCount: result.removedCount,
        manualLinesPreserved: result.manualLinesPreserved,
        manualEmployeeCodes: result.manualEmployeeCodes,
        claimedAdjustmentsCount: result.claimedAdjustmentsCount,
        releasedAdjustmentsCount: result.releasedAdjustmentsCount,
        skipped: result.skipped,
      },
    })
  })
}
