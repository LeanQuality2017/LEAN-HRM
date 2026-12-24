import { db } from '@/lib/db'
import { requireAuth, handle, ApiError } from '@/lib/api-auth'
import { hashPassword } from '@/lib/password'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'
import { validateBody, userCreateSchema } from '@/lib/validation'
import { isProvisionableRole } from '@/lib/account'

// POST /api/users - provision login credentials for an existing employee (SUPER_ADMIN only).
// This never creates an Employee: profiles are created by HR/COMPANY_ADMIN; only the
// Super Admin turns a profile into a usable login account.
export async function POST(req: Request) {
  return handle(async () => {
    const auth = await requireAuth([ROLES.SUPER_ADMIN])
    const body = validateBody(userCreateSchema, await req.json())

    const employee = await db.employee.findUnique({
      where: { id: body.employeeId },
      include: { user: true, assignments: true },
    })
    if (!employee) throw new ApiError(404, 'Employee not found')

    if (employee.user.passwordHash.length > 0) {
      throw new ApiError(409, 'This employee already has a login account. Use password reset instead.')
    }

    const role = body.role ?? employee.user.role
    if (!isProvisionableRole(role)) {
      throw new ApiError(403, 'Forbidden: student login accounts are disabled')
    }
    if (role === ROLES.SUPER_ADMIN && employee.user.role !== ROLES.SUPER_ADMIN) {
      throw new ApiError(
        403,
        'Forbidden: Super Admin owner accounts must be created via the dedicated independent owner workflow'
      )
    }

    const adminScopes = Array.from(new Set(body.administeredCompanyIds ?? []))
    for (const cid of adminScopes) {
      const company = await db.company.findUnique({ where: { id: cid }, select: { id: true } })
      if (!company) throw new ApiError(404, `Company not found: ${cid}`)
    }

    const isAdminRole = role === ROLES.COMPANY_ADMIN || role === ROLES.HR
    if (isAdminRole && adminScopes.length === 0) {
      const existingScopes = await db.userCompanyScope.findMany({
        where: { userId: employee.userId },
        select: { companyId: true },
      })
      if (existingScopes.length === 0) {
        throw new ApiError(400, 'administeredCompanyIds array is required when provisioning an administrative role')
      }
    }

    const passwordHash = hashPassword(body.password)

    const result = await db.$transaction(async (tx) => {
      const claimed = await tx.user.updateMany({
        where: { id: employee.userId, passwordHash: '' },
        data: { passwordHash, isActive: true, role },
      })
      if (claimed.count === 0) {
        throw new ApiError(409, 'This employee already has a login account. Use password reset instead.')
      }
      const user = await tx.user.findUniqueOrThrow({ where: { id: employee.userId } })

      if (isAdminRole) {
        if (adminScopes.length > 0) {
          await tx.userCompanyScope.deleteMany({ where: { userId: user.id } })
          await tx.userCompanyScope.createMany({
            data: adminScopes.map((cid) => ({ userId: user.id, companyId: cid })),
          })
        }
      } else {
        await tx.userCompanyScope.deleteMany({ where: { userId: user.id } })
      }

      await logAudit(tx, auth.userId, AUDIT_ACTIONS.USER_CREATE, 'User', user.id, {
        email: user.email,
        role,
        employeeId: employee.id,
        method: 'SUPER_ADMIN_PROVISION',
      })

      const { passwordHash: _passwordHash, ...safeUser } = user
      return { user: safeUser, employeeId: employee.id }
    })

    return Response.json({ ok: true, data: result }, { status: 201 })
  })
}
