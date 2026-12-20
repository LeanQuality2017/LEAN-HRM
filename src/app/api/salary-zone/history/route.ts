import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { STAFF_ROLES } from '@/lib/constants'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'
import {
  getEmployeeSafeRevisionHistory,
  resolveSalaryZoneContext,
} from '@/lib/payroll/salary-zone'

/**
 * GET /api/salary-zone/history
 * Returns the authenticated employee's own approved salary revisions that have already become effective.
 * Excludes future scheduled revisions, pending/rejected proposals, drafts, and internal audit fields.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(STAFF_ROLES)
    const url = new URL(req.url)
    if (url.searchParams.get('employeeId')?.trim()) {
      throw new ApiError(403, 'Forbidden: SalaryZone is strictly scoped to your own employee profile')
    }

    const requestedCompanyId = url.searchParams.get('companyId')?.trim() || null
    const context = await resolveSalaryZoneContext(auth, requestedCompanyId)
    const revisions = await getEmployeeSafeRevisionHistory(context)

    return Response.json(
      {
        ok: true,
        data: {
          hasEmployeeProfile: context.hasEmployeeProfile,
          selectedCompanyId: context.selectedCompany?.id ?? null,
          revisions,
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
