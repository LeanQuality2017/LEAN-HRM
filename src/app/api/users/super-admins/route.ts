import { db } from '@/lib/db'
import { requireAuth, handle, ApiError, reconfirmSuperadminPassword } from '@/lib/api-auth'
import { hashPassword } from '@/lib/password'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, superAdminCreateSchema } from '@/lib/validation'

// POST /api/users/super-admins
// Dedicated independent business-owner account creation (SUPER_ADMIN only).
// Creates a User-only record matching bootstrap-superadmin.ts:
// - No Employee record, employeeCode, salary, company assignment, or attendance.
// - Requires current active Super Admin password reconfirmation (rate-limited).
// - Enforces mustChangePassword: true on initial login.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(superAdminCreateSchema, await req.json())

    await reconfirmSuperadminPassword(auth, body.currentPassword, req)

    const normalizedEmail = body.email.trim().toLowerCase()
    const existing = await db.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    })
    if (existing) {
      throw new ApiError(409, 'An account with this email already exists.')
    }

    const passwordHash = hashPassword(body.initialPassword)

    const created = await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: body.name.trim(),
          email: normalizedEmail,
          passwordHash,
          role: ROLES.SUPER_ADMIN,
          isActive: true,
          mustChangePassword: true,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          mustChangePassword: true,
          createdAt: true,
        },
      })

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.USER_CREATE, 'User', user.id, {
        email: user.email,
        role: ROLES.SUPER_ADMIN,
        independentOwner: true,
        mustChangePassword: true,
        method: 'SUPER_ADMIN_OWNER_CREATE',
      })

      return user
    })

    return Response.json({ ok: true, data: created }, { status: 201 })
  })
}
