import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, reconfirmSuperadminPassword } from '@/lib/api-auth'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, userStatusUpdateSchema } from '@/lib/validation'
import { isLoginProvisioned, isProvisionableRole } from '@/lib/account'

// PATCH /api/users/[id]/status
// Enable or disable a provisioned staff/owner account (SUPER_ADMIN only).
// Works for independent User-only SUPER_ADMIN accounts without an Employee record.
// Requires current Super Admin password reconfirmation, enforces concurrent-safe
// last-active Super Admin protection, and increments tokenVersion on disable to
// immediately invalidate all active JWT sessions.
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const { id } = await context.params
    const body = validateBody(userStatusUpdateSchema, await req.json())

    await reconfirmSuperadminPassword(auth, body.currentPassword, req)

    if (auth.userId === id && body.isActive === false) {
      throw new ApiError(403, 'Forbidden: cannot disable your own account')
    }

    const updated = await db.$transaction(async (tx) => {
      // Single deterministic global lock order across target + all active SUPER_ADMIN rows.
      // Prevents lock-inversion deadlocks when competing disables target different owners.
      const lockedRows = await tx.$queryRaw<Array<{ id: string; role: string; isActive: boolean }>>`
        SELECT "id", "role", "isActive" FROM "User"
        WHERE "id" = ${id} OR ("role" = 'SUPER_ADMIN' AND "isActive" = true)
        ORDER BY "id" ASC
        FOR UPDATE
      `
      if (!lockedRows.some((r) => r.id === id)) {
        throw new ApiError(404, 'User not found')
      }

      const target = await tx.user.findUnique({
        where: { id },
        select: {
          id: true,
          email: true,
          role: true,
          isActive: true,
          passwordHash: true,
          employee: { select: { id: true } },
        },
      })
      if (!target) throw new ApiError(404, 'User not found')

      if (!isProvisionableRole(target.role)) {
        throw new ApiError(403, 'Forbidden: student login accounts are disabled')
      }

      if (!isLoginProvisioned(target.passwordHash)) {
        throw new ApiError(409, 'This account has no login yet. Provision it first.')
      }

      if (target.isActive === body.isActive) {
        throw new ApiError(
          409,
          body.isActive ? 'Account is already enabled' : 'Account is already disabled'
        )
      }

      // Concurrent-safe last-active SUPER_ADMIN protection derived from the locked snapshot
      if (target.role === ROLES.SUPER_ADMIN && body.isActive === false) {
        const activeAdmins = lockedRows.filter((u) => u.role === ROLES.SUPER_ADMIN && u.isActive)
        if (activeAdmins.length <= 1 && activeAdmins.some((u) => u.id === target.id)) {
          throw new ApiError(409, 'Cannot disable the last active Super Admin account')
        }
      }

      // Conditional update guarantees exactly one winner under concurrent requests
      const claimed = await tx.user.updateMany({
        where: {
          id: target.id,
          isActive: !body.isActive,
        },
        data: {
          isActive: body.isActive,
          ...(body.isActive === false ? { tokenVersion: { increment: 1 } } : {}),
        },
      })
      if (claimed.count === 0) {
        throw new ApiError(
          409,
          body.isActive ? 'Account is already enabled' : 'Account is already disabled'
        )
      }

      const nextUser = await tx.user.findUniqueOrThrow({
        where: { id: target.id },
        select: {
          id: true,
          isActive: true,
          tokenVersion: true,
        },
      })

      await logAudit(
        tx,
        auth.userId,
        body.isActive ? AUDIT_ACTIONS.USER_ACTIVATE : AUDIT_ACTIONS.USER_DEACTIVATE,
        'User',
        target.id,
        {
          email: target.email,
          role: target.role,
          independentOwner: !target.employee,
          sessionInvalidated: !body.isActive,
          reasonRecorded: Boolean(body.reason),
          method: 'SUPER_ADMIN_ACCOUNT_CONTROL',
        }
      )

      return nextUser
    })

    return Response.json({
      ok: true,
      data: {
        id: updated.id,
        isActive: updated.isActive,
      },
    })
  })
}
