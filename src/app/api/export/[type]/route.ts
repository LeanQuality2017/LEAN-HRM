import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getScopedCompanyIds } from '@/lib/api-auth'
import { HR_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { exportQuerySchema } from '@/lib/validation'
import { buildCsvResponse } from '@/lib/export/csv'
import { getExporter } from '@/lib/export/registry'

// NOTE: Auth: HR_ROLES only (SUPER_ADMIN, COMPANY_ADMIN, HR).
// EMPLOYEE roles are rejected with HTTP 403 Forbidden.

export async function GET(req: Request, { params }: { params: Promise<{ type: string }> }) {
  return handle(async () => {
    // 1. Authorize caller - strictly HR_ROLES (SUPER_ADMIN, COMPANY_ADMIN, HR)
    const auth = await requireAuth(HR_ROLES)
    const { type } = await params
    const exporter = getExporter(type)

    const scopedIds = await getScopedCompanyIds(auth)
    const url = new URL(req.url)
    const rawFrom = url.searchParams.get('from') || undefined
    const rawTo = url.searchParams.get('to') || undefined

    const queryParsed = exportQuerySchema.safeParse({ from: rawFrom, to: rawTo })
    if (!queryParsed.success) {
      const issue = queryParsed.error.issues[0]
      throw new ApiError(400, `Invalid query parameter: ${issue?.message || 'invalid date'}`)
    }

    const { from, to } = queryParsed.data

    // Attendance and Fees require date range
    if (exporter.type === 'attendance' || exporter.type === 'fees') {
      if (!from || !to) {
        throw new ApiError(400, `from and to query parameters (YYYY-MM-DD) are required for ${exporter.type} export`)
      }
    }

    let fromDate: Date | undefined
    let toDate: Date | undefined

    if (from && to) {
      if (from > to) {
        throw new ApiError(400, 'from date cannot be after to date')
      }
      fromDate = new Date(`${from}T00:00:00.000Z`)
      toDate = new Date(`${to}T23:59:59.999Z`)

      const diffDays = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000) + 1
      if (diffDays > 366) {
        throw new ApiError(400, 'Date range cannot exceed 366 days')
      }
    }

    const result = await exporter.run({
      auth,
      scopedIds,
      from,
      to,
      fromDate,
      toDate,
      searchParams: url.searchParams,
    })

    // 2. Audit log row for export action
    await logAudit(db, auth.userId, AUDIT_ACTIONS.EXPORT, 'Export', null, {
      type: exporter.type,
      from: from || null,
      to: to || null,
      rowCount: result.rowCount,
    })

    // 3. Output CSV with UTF-8 BOM (\ufeff) and attachment header
    return buildCsvResponse(exporter.type, from, to, result)
  })
}
