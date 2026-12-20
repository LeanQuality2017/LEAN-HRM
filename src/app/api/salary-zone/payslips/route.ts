import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { STAFF_ROLES } from '@/lib/constants'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'
import {
  getEmployeeSafePayslips,
  parseFinancialYearParam,
  resolveSalaryZoneContext,
} from '@/lib/payroll/salary-zone'

/**
 * GET /api/salary-zone/payslips
 * Returns ONLY the authenticated employee's PAID payslips, filtered by April–March financial year.
 * Never exposes DRAFT, LOCKED, or PROCESSED (unpaid) payroll.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(STAFF_ROLES)
    const url = new URL(req.url)
    if (url.searchParams.get('employeeId')?.trim()) {
      throw new ApiError(403, 'Forbidden: SalaryZone is strictly scoped to your own employee profile')
    }

    const fyRaw = url.searchParams.get('fy')
    const fyStartYear = parseFinancialYearParam(fyRaw)
    if (fyRaw !== null && fyRaw.trim() !== '' && fyStartYear === null) {
      throw new ApiError(400, 'Invalid financial year parameter. Expected 4-digit start year (e.g. 2026).')
    }

    const requestedCompanyId = url.searchParams.get('companyId')?.trim() || null
    const context = await resolveSalaryZoneContext(auth, requestedCompanyId)
    const result = await getEmployeeSafePayslips(context, fyStartYear)

    return Response.json(
      {
        ok: true,
        data: {
          hasEmployeeProfile: context.hasEmployeeProfile,
          selectedCompanyId: context.selectedCompany?.id ?? null,
          ...result,
        },
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    )
  })
}
