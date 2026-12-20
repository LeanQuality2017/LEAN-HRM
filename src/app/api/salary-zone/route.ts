import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { STAFF_ROLES } from '@/lib/constants'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'
import {
  getEmployeeSafeSalaryStructure,
  resolveSalaryZoneContext,
} from '@/lib/payroll/salary-zone'

/**
 * GET /api/salary-zone
 * Personal employee-safe current approved & effective salary structure ONLY.
 * Derives employee identity strictly from the live authenticated session.
 * Administrative scopes are NEVER used here.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(STAFF_ROLES)
    const url = new URL(req.url)
    const requestedEmployeeId = url.searchParams.get('employeeId')?.trim()
    if (requestedEmployeeId) {
      throw new ApiError(403, 'Forbidden: SalaryZone is strictly scoped to your own employee profile')
    }

    const requestedCompanyId = url.searchParams.get('companyId')?.trim() || null
    const context = await resolveSalaryZoneContext(auth, requestedCompanyId)

    if (!context.hasEmployeeProfile || !context.selectedCompany) {
      return Response.json(
        {
          ok: true,
          data: {
            hasEmployeeProfile: false,
            companies: [],
            selectedCompanyId: null,
            structure: null,
          },
        },
        { headers: PRIVATE_NO_STORE_HEADERS }
      )
    }

    const structure = await getEmployeeSafeSalaryStructure(context)

    return Response.json(
      {
        ok: true,
        data: {
          hasEmployeeProfile: true,
          companies: context.companies.map((c) => ({
            id: c.id,
            name: c.name,
            code: c.code,
            designation: c.designation,
            isPrimary: c.isPrimary,
          })),
          selectedCompanyId: context.selectedCompany.id,
          structure,
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
