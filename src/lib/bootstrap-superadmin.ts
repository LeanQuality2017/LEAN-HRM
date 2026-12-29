import type { PrismaClient } from '@prisma/client'
import { hashPassword } from '@/lib/password'
import { AUDIT_ACTIONS, ROLES } from '@/lib/constants'
import { logAudit } from '@/lib/audit'

export interface BootstrapResult {
  status: 'CREATED' | 'ALREADY_EXISTS'
  userId: string
  email: string
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const PLACEHOLDER_PASSWORD_RE = /change[-_]?me|placeholder|your[-_]|<strong-random-password>|example/i

export function validateBootstrapEnv(env: Record<string, string | undefined>): { email: string; password: string } {
  const email = env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() ?? ''
  const password = env.SUPER_ADMIN_INITIAL_PASSWORD ?? ''

  if (!email || !EMAIL_RE.test(email)) {
    throw new Error('SUPER_ADMIN_EMAIL must be a valid email address.')
  }
  if (password.length < 12 || password.length > 256) {
    throw new Error('SUPER_ADMIN_INITIAL_PASSWORD must be between 12 and 256 characters.')
  }
  if (password.trim().length === 0 || PLACEHOLDER_PASSWORD_RE.test(password)) {
    throw new Error('SUPER_ADMIN_INITIAL_PASSWORD must not be blank or a placeholder value.')
  }
  if (!/(?=.*[a-zA-Z])(?=.*\d)/.test(password)) {
    throw new Error('SUPER_ADMIN_INITIAL_PASSWORD must contain at least one letter and one digit.')
  }

  return { email, password }
}

/**
 * Idempotent production Super Admin bootstrap.
 * - Never overwrites an existing administrator or password.
 * - Never prints credentials or password hashes.
 * - Requires mandatory password change on initial login.
 */
export async function bootstrapSuperAdmin(
  prisma: PrismaClient,
  env: Record<string, string | undefined> = process.env
): Promise<BootstrapResult> {
  const { email, password } = validateBootstrapEnv(env)

  return prisma.$transaction(async (tx) => {
    const existingByEmail = await tx.user.findUnique({
      where: { email },
      select: { id: true, email: true, role: true, isActive: true },
    })

    if (existingByEmail) {
      if (existingByEmail.role === ROLES.SUPER_ADMIN && existingByEmail.isActive) {
        return {
          status: 'ALREADY_EXISTS',
          userId: existingByEmail.id,
          email: existingByEmail.email,
        }
      }
      throw new Error(
        'Bootstrap aborted: SUPER_ADMIN_EMAIL conflicts with an existing non-Super-Admin or inactive account.'
      )
    }

    const activeSuperAdmins = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "User"
      WHERE role = 'SUPER_ADMIN' AND "isActive" = true
      FOR UPDATE
    `
    if (activeSuperAdmins.length > 0) {
      throw new Error(
        'Bootstrap aborted: an active Super Admin already exists with a different email.'
      )
    }

    const passwordHash = hashPassword(password)
    const created = await tx.user.create({
      data: {
        email,
        name: 'Super Admin',
        passwordHash,
        role: ROLES.SUPER_ADMIN,
        isActive: true,
        mustChangePassword: true,
      },
      select: { id: true, email: true },
    })

    await logAudit(tx, created.id, AUDIT_ACTIONS.SUPER_ADMIN_BOOTSTRAP, 'User', created.id, {
      email: created.email,
      mustChangePassword: true,
      method: 'CLI_BOOTSTRAP',
    })

    return {
      status: 'CREATED',
      userId: created.id,
      email: created.email,
    }
  })
}
