import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody } from '@/lib/validation'
import { manualLoginDisableSchema } from '@/lib/employees/lifecycle-policy'
import { lockEmployeeLifecycle } from '@/lib/employees/lifecycle-service'

// POST /api/employees/[id]/lifecycle/disable-login
// Owner decision: Login disable is strictly manual by SUPER_ADMIN.
// Reuses User.isActive + User.tokenVersion increment to invalidate all live JWT sessions.
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    const body = validateBody(manualLoginDisableSchema, await req.json())

    const result = await db.$transaction(async (tx) => {
      await lockEmployeeLifecycle(tx, id)

      const employee = await tx.employee.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          user: { select: { id: true, role: true, isActive: true, tokenVersion: true } },
        },
      })
      if (!employee) throw new ApiError(404, 'Employee not found')
      if (auth.userId === employee.userId || auth.employeeId === employee.id) {
        throw new ApiError(403, 'Forbidden: cannot disable your own login account')
      }
      if (!employee.user.isActive) {
        throw new ApiError(409, 'Login account is already disabled')
      }

      // Guard last-active SUPER_ADMIN account using FOR UPDATE lock
      if (employee.user.role === ROLES.SUPER_ADMIN) {
        const activeAdmins = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "User"
          WHERE "role" = 'SUPER_ADMIN' AND "isActive" = true
          FOR UPDATE
        `
        if (activeAdmins.length <= 1) {
          throw new ApiError(409, 'Cannot disable the last active Super Admin account')
        }
      }

      const updated = await tx.user.update({
        where: { id: employee.userId },
        data: {
          isActive: false,
          tokenVersion: { increment: 1 },
        },
        select: { id: true, isActive: true, tokenVersion: true },
      })

      await logAudit(
        tx,
        auth.userId,
        AUDIT_ACTIONS.EMPLOYEE_LOGIN_DISABLE,
        'User',
        updated.id,
        {
          employeeId: employee.id,
          sessionInvalidated: true,
          reasonRecorded: true,
        }
      )

      return {
        userId: updated.id,
        loginActive: updated.isActive,
        tokenVersion: updated.tokenVersion,
        reason: body.reason,
      }
    })

    return Response.json({ ok: true, data: result })
  })
}
