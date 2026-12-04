import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { loadFullAndFinalCaseForAuth } from '@/lib/settlement/case-access'
import { serializeFullAndFinalCase } from '@/lib/settlement/view'

// GET /api/payroll/settlement/[id] - case detail (amounts only for SUPER_ADMIN)
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN, ROLES.HR])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await props.params
    const row = await loadFullAndFinalCaseForAuth(auth, id)
    return Response.json({ ok: true, data: serializeFullAndFinalCase(row, auth.role) })
  })
}
