import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { hashPassword, verifyPassword } from '@/lib/password'
import { AUDIT_ACTIONS, STAFF_ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, changePasswordSchema } from '@/lib/validation'

// POST /api/auth/change-password - authenticated staff self-service password change (own account only).
// Target user is always derived from the verified session (auth.userId); client userId is ignored.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([...STAFF_ROLES], { allowPasswordChangePending: true })
    const body = validateBody(changePasswordSchema, await req.json())

    const user = await db.user.findUnique({
      where: { id: auth.userId },
      select: { id: true, email: true, role: true, passwordHash: true, isActive: true, tokenVersion: true },
    })
    if (!user || !user.isActive) throw new ApiError(401, 'Unauthorized')

    const isValid = verifyPassword(body.currentPassword, user.passwordHash)
    if (!isValid) {
      throw new ApiError(400, 'Current password is incorrect')
    }

    if (verifyPassword(body.newPassword, user.passwordHash)) {
      throw new ApiError(400, 'New password must be different from your current password.')
    }

    const passwordHash = hashPassword(body.newPassword)

    await db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: {
          id: user.id,
          isActive: true,
          tokenVersion: user.tokenVersion,
          passwordHash: user.passwordHash,
        },
        data: {
          passwordHash,
          mustChangePassword: false,
          tokenVersion: { increment: 1 },
        },
      })
      if (updated.count === 0) {
        throw new ApiError(409, 'Your password was updated concurrently. Please sign in again.')
      }

      await logAudit(tx, user.id, AUDIT_ACTIONS.PASSWORD_CHANGE, 'User', user.id, {
        email: user.email,
        role: user.role,
        method: 'SELF_CHANGE',
      })
    })

    return Response.json({ ok: true, message: 'Password changed successfully. Please sign in again.' })
  })
}

