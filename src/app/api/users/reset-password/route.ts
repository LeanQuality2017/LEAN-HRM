import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { hashPassword, verifyPassword } from '@/lib/password'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, userResetPasswordSchema } from '@/lib/validation'
import { isLoginProvisioned, isProvisionableRole } from '@/lib/account'

// POST /api/users/reset-password - password reset, SUPER_ADMIN only.
// A Super Admin may reset any account, including another Super Admin. Resetting
// their own password additionally requires the current password.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(userResetPasswordSchema, await req.json())

    const targetUser = await db.user.findUnique({
      where: { id: body.userId },
      select: { id: true, email: true, role: true, passwordHash: true },
    })
    if (!targetUser) throw new ApiError(404, 'User not found')

    if (!isProvisionableRole(targetUser.role)) {
      throw new ApiError(403, 'Forbidden: student login accounts are disabled')
    }

    if (!isLoginProvisioned(targetUser.passwordHash)) {
      throw new ApiError(409, 'This account has no login yet. Provision it first.')
    }

    const isSelf = auth.userId === targetUser.id
    if (isSelf) {
      if (!body.currentPassword || !verifyPassword(body.currentPassword, targetUser.passwordHash)) {
        throw new ApiError(400, 'Current password is incorrect')
      }
    }

    const passwordHash = hashPassword(body.newPassword)

    await db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: {
          id: targetUser.id,
          passwordHash: targetUser.passwordHash,
        },
        data: {
          passwordHash,
          tokenVersion: { increment: 1 },
        },
      })
      if (updated.count === 0) {
        throw new ApiError(409, 'This account password was updated concurrently. Please retry.')
      }

      await logAudit(
        tx,
        auth.userId,
        isSelf ? AUDIT_ACTIONS.PASSWORD_CHANGE : AUDIT_ACTIONS.PASSWORD_RESET,
        'User',
        targetUser.id,
        {
          email: targetUser.email,
          role: targetUser.role,
          method: isSelf ? 'SUPER_ADMIN_SELF_CHANGE' : 'SUPER_ADMIN_RESET',
        }
      )
    })

    return Response.json({ ok: true, message: 'Password reset successfully' })
  })
}
