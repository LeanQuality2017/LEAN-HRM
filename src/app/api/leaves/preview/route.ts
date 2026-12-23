import { db } from '@/lib/db'
import {
  requireAuth,
  handle,
  ApiError,
  getAdministeredCompanyIds,
  assertCompanyInScope,
} from '@/lib/api-auth'
import { HR_ROLES, STAFF_ROLES } from '@/lib/constants'
import { validateBody, leavePreviewSchema } from '@/lib/validation'
import { computeLeavePreview } from '@/lib/leave'

// POST /api/leaves/preview - calendar-aware leave calculation for a date range.
// Shares the exact engine used by submission and approval.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth(STAFF_ROLES)
    const body = validateBody(leavePreviewSchema, await req.json())

    let targetEmployeeId = auth.employeeId
    if (body.employeeId && body.employeeId !== auth.employeeId) {
      if (!HR_ROLES.includes(auth.role)) {
        throw new ApiError(403, 'Forbidden: employees can only preview their own leave')
      }
      targetEmployeeId = body.employeeId
    }
    if (!targetEmployeeId) {
      throw new ApiError(400, 'Not an employee account')
    }

    if (body.endDate < body.startDate) {
      throw new ApiError(400, 'End date must be on or after start date')
    }

    // The leave type must be active and belong to a company with an active employee assignment.
    const leaveType = await db.leaveType.findFirst({
      where: {
        id: body.leaveTypeId,
        isActive: true,
        company: { assignments: { some: { employeeId: targetEmployeeId, isActive: true } } },
      },
      select: { id: true, companyId: true },
    })
    if (!leaveType) {
      throw new ApiError(400, 'Invalid or inactive leave type')
    }

    if (body.employeeId && body.employeeId !== auth.employeeId) {
      const administeredIds = await getAdministeredCompanyIds(auth)
      assertCompanyInScope(leaveType.companyId, administeredIds)
    }

    const preview = await computeLeavePreview({
      employeeId: targetEmployeeId,
      leaveTypeId: body.leaveTypeId,
      startKey: body.startDate,
      endKey: body.endDate,
    })

    return Response.json({ ok: true, data: preview })
  })
}
