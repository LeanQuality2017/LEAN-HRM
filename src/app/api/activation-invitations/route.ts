import { z } from 'zod'
import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { validateBody } from '@/lib/validation'
import { isLoginProvisioned } from '@/lib/account'
import { issueAndSendEmployeeInvitation } from '@/lib/employees/activation'

const directInviteSchema = z.object({
  employeeId: z.string().trim().min(1, 'employeeId is required'),
  companyId: z.string().trim().min(1, 'companyId is required'),
  requestId: z.string().trim().optional(),
  isResend: z.boolean().optional(),
})

// POST /api/activation-invitations - SUPER_ADMIN direct invite (Flow B) or resend/retry
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(directInviteSchema, await req.json())

    const employee = await db.employee.findUnique({
      where: { id: body.employeeId },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        assignments: {
          where: { isActive: true },
          select: { companyId: true, company: { select: { id: true, name: true } } },
        },
        user: { select: { id: true, name: true, email: true, role: true, isActive: true, passwordHash: true } },
      },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    const assignment = employee.assignments.find((a) => a.companyId === body.companyId)
    if (!assignment) {
      throw new ApiError(400, 'Employee is not assigned to the selected company')
    }

    if (employee.user.isActive || isLoginProvisioned(employee.user.passwordHash)) {
      throw new ApiError(409, 'This employee already has an active or provisioned login account')
    }

    if (employee.user.role !== ROLES.EMPLOYEE) {
      throw new ApiError(403, 'Activation invitations cannot grant administrative roles')
    }

    const result = await issueAndSendEmployeeInvitation({
      employeeId: employee.id,
      userId: employee.userId,
      companyId: assignment.company.id,
      companyName: assignment.company.name,
      email: employee.user.email,
      employeeName: employee.user.name,
      requestId: body.requestId ?? null,
      createdById: auth.userId,
      isResend: Boolean(body.isResend),
    })

    // Never return raw token or activation URL in API responses
    return Response.json(
      {
        ok: true,
        data: {
          id: result.invitationId,
          status: result.status,
          expiresAt: result.expiresAt,
          deliveryError: result.deliveryError,
        },
      },
      { status: 201 }
    )
  })
}
