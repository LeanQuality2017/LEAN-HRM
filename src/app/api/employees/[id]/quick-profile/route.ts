import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, getAdministeredCompanyIds } from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import {
  EMPLOYEE_QUICK_PROFILE_SELECT,
  serializeEmployeeQuickProfile,
} from '@/lib/employees/quick-profile'

// GET /api/employees/[id]/quick-profile - read-only scoped employee quick profile (HR_ROLES only)
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const auth = await requireAuth(HR_ROLES)
    const administeredIds = await getAdministeredCompanyIds(auth)
    if (administeredIds !== null && administeredIds.length === 0) {
      throw new ApiError(403, 'Forbidden: no administered company scope')
    }

    const { id } = await context.params
    const employee = await db.employee.findUnique({
      where: { id },
      select: EMPLOYEE_QUICK_PROFILE_SELECT,
    })

    if (!employee) {
      throw new ApiError(404, 'Employee not found')
    }

    const profile = serializeEmployeeQuickProfile(employee, administeredIds)
    if (!profile) {
      throw new ApiError(403, 'Forbidden: employee outside administered companies')
    }

    return Response.json({ ok: true, data: profile })
  })
}
