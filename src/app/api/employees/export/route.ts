import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { ADMIN_ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { employeeDirectoryQuerySchema } from '@/lib/employees/directory-policy'
import { queryEmployeesForExport } from '@/lib/employees/directory'
import { generateEmployeesXlsx } from '@/lib/employees/directory-export'

// GET /api/employees/export - authorized XLSX export for SUPER_ADMIN and COMPANY_ADMIN only
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(ADMIN_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    if (administeredIds !== null && administeredIds.length === 0) {
      throw new ApiError(403, 'Forbidden: no administered company scope')
    }

    const sp = new URL(req.url).searchParams
    const parsed = employeeDirectoryQuerySchema.safeParse({
      page: 1,
      pageSize: 25,
      sortBy: sp.get('sortBy') || undefined,
      sortDir: sp.get('sortDir') || undefined,
      search: sp.get('search') || undefined,
      companyId: sp.get('companyId') || undefined,
      departmentId: sp.get('departmentId') || undefined,
      designationId: sp.get('designationId') || undefined,
      managerId: sp.get('managerId') || undefined,
      employmentType: sp.get('employmentType') || undefined,
      status: sp.get('status') || undefined,
      probationStatus: sp.get('probationStatus') || undefined,
      locationId: sp.get('locationId') || undefined,
      workMode: sp.get('workMode') || undefined,
      joinedFrom: sp.get('joinedFrom') || undefined,
      joinedTo: sp.get('joinedTo') || undefined,
      loginStatus: sp.get('loginStatus') || undefined,
      profileCompletion: sp.get('profileCompletion') || undefined,
    })

    if (!parsed.success) {
      throw new ApiError(
        400,
        parsed.error.issues[0]?.message ?? 'Invalid export query parameters'
      )
    }

    if (parsed.data.companyId) {
      assertCompanyInScope(parsed.data.companyId, administeredIds)
    }

    const rows = await queryEmployeesForExport(auth, parsed.data)
    const buffer = generateEmployeesXlsx(rows)

    await logAudit(db, auth.userId, AUDIT_ACTIONS.EXPORT, 'Employee', undefined, {
      entity: 'EmployeeDirectory',
      format: 'xlsx',
      recordCount: rows.length,
      companyId: parsed.data.companyId ?? null,
      status: parsed.data.status,
    })

    const dateStamp = new Date().toISOString().slice(0, 10)
    const filename = `employees-directory-${dateStamp}.xlsx`

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Export-Filename': filename,
        'X-Export-Record-Count': String(rows.length),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
