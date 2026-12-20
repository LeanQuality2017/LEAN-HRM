import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { STAFF_ROLES } from '@/lib/constants'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'
import {
  generateSalaryStructurePdf,
  getEmployeeSafeSalaryStructure,
  resolveSalaryZoneContext,
  sanitizePdfFilenameSegment,
} from '@/lib/payroll/salary-zone'

/**
 * GET /api/salary-zone/structure/pdf
 * Streams the authenticated employee's own approved, currently effective salary structure PDF.
 * Revalidates ownership on every request. Never writes PDFs to disk or public directories.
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
    if (!context.hasEmployeeProfile || !context.selectedCompany) {
      throw new ApiError(404, 'Salary structure not available')
    }

    const structure = await getEmployeeSafeSalaryStructure(context)
    if (!structure) {
      throw new ApiError(404, 'Salary structure not available')
    }

    const pdfBuffer = generateSalaryStructurePdf(structure)
    const safeCode = sanitizePdfFilenameSegment(structure.employee.employeeCode)
    const safeDate = sanitizePdfFilenameSegment(structure.effectiveFrom)
    const fileName = `salary-structure-${safeCode}-${safeDate}.pdf`

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        ...PRIVATE_NO_STORE_HEADERS,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Content-Length': pdfBuffer.length.toString(),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
