import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
} from '@/lib/api-auth'
import { HR_ROLES } from '@/lib/constants'
import {
  isMockStorageEnabled,
  readMockObject,
  resolveMockObjectPath,
} from '@/lib/documents/mock-storage'
import { ALLOWED_PHOTO_MIMES } from '@/lib/employees/registration'

const EMPLOYEE_PHOTO_KEY_PREFIX = 'employee-photos/'

// GET /api/employees/[id]/photo - authorized private photo read via unified mock-storage abstraction
// Preserves path containment, slash-containing E02C keys (employee-photos/draft-{id}/{uuid}.{ext}),
// MIME allowlisting, and zero dynamic fs tracing in Next.js/Turbopack bundles.
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth()
    const { id } = await context.params

    const employee = await db.employee.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        photoFileKey: true,
        photoMime: true,
        assignments: { where: { isActive: true }, select: { companyId: true } },
      },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id
    const isAdmin = HR_ROLES.includes(auth.role)
    if (!isSelf && !isAdmin) {
      throw new ApiError(403, 'Forbidden')
    }

    if (!isSelf && isAdmin) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      if (
        administeredIds !== null &&
        !employee.assignments.some((a) => administeredIds.includes(a.companyId))
      ) {
        throw new ApiError(403, 'Forbidden')
      }
    }

    if (!employee.photoFileKey || !employee.photoMime) {
      throw new ApiError(404, 'Photo not found')
    }
    if (!(ALLOWED_PHOTO_MIMES as readonly string[]).includes(employee.photoMime)) {
      throw new ApiError(404, 'Photo not found')
    }
    if (!employee.photoFileKey.startsWith(EMPLOYEE_PHOTO_KEY_PREFIX)) {
      throw new ApiError(404, 'Photo not found')
    }
    if (!resolveMockObjectPath(employee.photoFileKey)) {
      throw new ApiError(404, 'Photo not found')
    }
    if (!isMockStorageEnabled()) {
      throw new ApiError(503, 'Photo storage is not configured in this environment')
    }

    const bytes = readMockObject(employee.photoFileKey)
    if (!bytes) {
      throw new ApiError(404, 'Photo not found')
    }

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': employee.photoMime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}
