import { requireAuth, handle, ApiError, getScopedCompanyIds } from '@/lib/api-auth'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { ROLES, PAYROLL_STATUS } from '@/lib/constants'
import { loadPayslipRecord, mapPayslipData, generatePayslipPdf } from '@/lib/payroll/payslip-doc'

export async function GET(
  req: Request,
  props: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled')
    }

    const { id } = await props.params
    if (!id) {
      throw new ApiError(400, 'id is required')
    }

    // Reuse existing payslip data path without query duplication
    const record = await loadPayslipRecord(id)
    if (!record) {
      throw new ApiError(404, 'Payslip not found')
    }

    // Authorization check:
    // (a) Owner (PROCESSED/PAID only)
    // (b) SUPER_ADMIN
    // (c) COMPANY_ADMIN within scope
    // HR users see only their OWN payslip
    const isOwner = record.employee?.userId === auth.userId
    const isSuperAdmin = auth.role === ROLES.SUPER_ADMIN
    const isCompanyAdmin = auth.role === ROLES.COMPANY_ADMIN

    let isAuthorized = false
    if (isSuperAdmin) {
      isAuthorized = true
    } else if (isCompanyAdmin) {
      const scopedIds = await getScopedCompanyIds(auth)
      const runCompanyId =
        'run' in record &&
        record.run &&
        typeof record.run === 'object' &&
        'companyId' in record.run &&
        typeof record.run.companyId === 'string'
          ? record.run.companyId
          : null
      if (runCompanyId) {
        if (!scopedIds || scopedIds.includes(runCompanyId)) {
          isAuthorized = true
        }
      } else {
        const empCompanyIds = record.employee?.assignments?.map((a) => a.companyId) || []
        if (!scopedIds || empCompanyIds.some((cid: string) => scopedIds.includes(cid))) {
          isAuthorized = true
        }
      }
    } else if (isOwner) {
      isAuthorized = true
    }

    if (!isAuthorized) {
      throw new ApiError(404, 'Payslip not found')
    }

    // For non-Admin users (including HR viewing their own payslip), only PAID payslips are visible (return 404 otherwise)
    if (!isSuperAdmin && !isCompanyAdmin) {
      if (record.status !== PAYROLL_STATUS.PAID) {
        throw new ApiError(404, 'Payslip not found')
      }
    }

    // Map pure payslip render data
    const renderData = mapPayslipData(record)

    // Generate server-side PDF
    const pdfBuffer = generatePayslipPdf(renderData)

    const fileName = `payslip-${renderData.employee.code}-${renderData.period.month}-${renderData.period.year}.pdf`

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${fileName}"`,
        'Content-Length': pdfBuffer.length.toString(),
      },
    })
  })
}
