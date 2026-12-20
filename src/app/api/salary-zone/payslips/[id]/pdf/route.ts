import { ApiError, handle, requireAuth } from '@/lib/api-auth'
import { PAYROLL_STATUS, STAFF_ROLES } from '@/lib/constants'
import { generatePayslipPdf, loadPayslipRecord, mapPayslipData } from '@/lib/payroll/payslip-doc'
import { PRIVATE_NO_STORE_HEADERS } from '@/lib/payroll/salary-structure-api'
import { sanitizePdfFilenameSegment } from '@/lib/payroll/salary-zone'

/**
 * GET /api/salary-zone/payslips/[id]/pdf
 * Strictly personal employee-scoped download for PAID payslips ONLY.
 * Even SUPER_ADMIN / COMPANY_ADMIN cannot download another employee's payslip via SalaryZone.
 */
export async function GET(
  _req: Request,
  props: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth(STAFF_ROLES)
    const { id } = await props.params
    if (!id) {
      throw new ApiError(400, 'Payslip id is required')
    }

    const record = await loadPayslipRecord(id)
    if (!record) {
      throw new ApiError(404, 'Payslip not found')
    }

    // Strict self-service ownership check: NEVER use admin scope here
    if (record.employee?.userId !== auth.userId) {
      throw new ApiError(404, 'Payslip not found')
    }

    if (record.status !== PAYROLL_STATUS.PAID) {
      throw new ApiError(404, 'Payslip not found')
    }

    const renderData = mapPayslipData(record)
    const pdfBuffer = generatePayslipPdf(renderData)
    const safeCode = sanitizePdfFilenameSegment(renderData.employee.code)
    const fileName = `payslip-${safeCode}-${renderData.period.month}-${renderData.period.year}.pdf`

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
