import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { FULL_AND_FINAL_STATUS, ROLES } from '@/lib/constants'
import { isPayrollEnabled } from '@/lib/feature-gates'
import { loadFullAndFinalCaseForAuth } from '@/lib/settlement/case-access'
import { serializeFullAndFinalStatement } from '@/lib/settlement/view'

// GET /api/payroll/settlement/[id]/statement - SUPER_ADMIN, PAID cases only.
// No email is sent; the caller downloads the statement for manual delivery.
export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    if (!isPayrollEnabled()) {
      throw new ApiError(403, 'Payroll module is not enabled in this environment')
    }
    const { id } = await props.params
    const row = await loadFullAndFinalCaseForAuth(auth, id)

    if (row.status !== FULL_AND_FINAL_STATUS.PAID) {
      throw new ApiError(400, 'Settlement statement is available only after the case is PAID')
    }

    const statement = serializeFullAndFinalStatement({
      ...row,
      company: { name: row.company.name, code: row.company.code },
      employee: row.employee,
      lineItems: row.lineItems,
    })

    const url = new URL(req.url)
    const download = url.searchParams.get('download') === '1'
    const fileName = `full-and-final-${row.employee.employeeCode}-${row.exitDate
      .toISOString()
      .slice(0, 10)}.json`

    return new Response(JSON.stringify({ ok: true, data: statement }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${fileName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
