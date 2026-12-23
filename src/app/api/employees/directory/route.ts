import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import { employeeDirectoryQuerySchema } from '@/lib/employees/directory-policy'
import { queryEmployeeDirectory } from '@/lib/employees/directory'

// GET /api/employees/directory - server-paginated, scoped, filtered employee directory
export async function GET(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const sp = new URL(req.url).searchParams

    const parsed = employeeDirectoryQuerySchema.safeParse({
      page: sp.get('page') || undefined,
      pageSize: sp.get('pageSize') || undefined,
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
        parsed.error.issues[0]?.message ?? 'Invalid directory query parameters'
      )
    }

    const includeFilterOptions = sp.get('includeFilterOptions') === '1'
    const data = await queryEmployeeDirectory(auth, parsed.data, { includeFilterOptions })

    return Response.json(
      { ok: true, data },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  })
}
