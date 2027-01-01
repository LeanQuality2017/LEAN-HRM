import { cache } from 'react'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { db } from '@/lib/db'
import { logAudit } from '@/lib/audit'
import { ROLES, AUDIT_ACTIONS } from '@/lib/constants'
import { verifyPassword } from '@/lib/password'
import { redactErrorForLog } from '@/lib/log-safe'
import {
  buildRateLimitKey,
  isLoginRateLimitedDb,
  recordFailedLoginDb,
  resetLoginRateLimitDb,
  getClientIp,
} from '@/lib/rate-limit'
import {
  OFFICE_NETWORK_ERROR_MESSAGE,
  evaluateOfficeNetworkAccess,
  isOfficeNetworkEnforced,
  isRoleExemptFromOfficeNetwork,
} from '@/lib/security/network-access'
import { validateUserSessionByToken } from '@/lib/security/session-service'
import { Prisma, type User } from '@prisma/client'

export interface AuthContext {
  userId: string
  role: string
  employeeId: string | null
  name: string
  email?: string | null
  firstName?: string | null
  preferredName?: string | null
  mustChangePassword?: boolean
  mfaVerified?: boolean
}

// Request-scoped session & user lookups for React Server Components (falls back to direct invocation in Route Handlers)
export const getCachedSession = cache(async () => getServerSession(authOptions))

export const getLiveUser = cache(async (userId: string) => {
  return db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
      mustChangePassword: true,
      mfaFactor: {
        select: {
          isEnabled: true,
        },
      },
      employee: {
        select: {
          id: true,
          firstName: true,
          preferredName: true,
        },
      },
    },
  })
})

// Returns live session info or null if unauthenticated, missing, or deactivated
export async function getAuth(): Promise<AuthContext | null> {
  const session = await getCachedSession()
  if (!session?.user?.id) return null

  const liveUser = await getLiveUser(session.user.id)
  if (!liveUser || !liveUser.isActive) {
    return null
  }

  // Server-side session revocation & timeout check when sessionId is present
  // (populated on every real NextAuth session via callbacks.session()).
  // Read-only: NEVER updates lastActivityAt.
  const sessionToken = (session as { sessionId?: string }).sessionId
  if (sessionToken) {
    const check = await validateUserSessionByToken(sessionToken, liveUser.id)
    if (!check.valid) {
      return null
    }
  }

  return {
    userId: liveUser.id,
    role: liveUser.role,
    employeeId: liveUser.employee?.id ?? null,
    name: liveUser.name ?? '',
    email: liveUser.email ?? null,
    firstName: liveUser.employee?.firstName ?? null,
    preferredName: liveUser.employee?.preferredName ?? null,
    mustChangePassword: Boolean(liveUser.mustChangePassword),
    mfaVerified: Boolean(
      (session.user as { mfaVerified?: boolean }).mfaVerified &&
        liveUser.mfaFactor?.isEnabled
    ),
  }
}

// Guard: returns auth or throws a Response
export async function requireAuth(
  roles?: string[],
  options?: { allowPasswordChangePending?: boolean }
): Promise<AuthContext> {
  const auth = await getAuth()
  if (!auth) throw new ApiError(401, 'Unauthorized')
  if (roles && roles.length > 0 && !roles.includes(auth.role)) {
    throw new ApiError(403, 'Forbidden: insufficient permissions')
  }
  if (isOfficeNetworkEnforced()) {
    const { headers } = await import('next/headers')
    const hdrs = await headers()
    const networkDecision = evaluateOfficeNetworkAccess(hdrs)
    if (!networkDecision.allowed) {
      if (!isRoleExemptFromOfficeNetwork(auth.role)) {
        throw new ApiError(403, OFFICE_NETWORK_ERROR_MESSAGE, {
          code: 'OFFICE_NETWORK_REQUIRED',
        })
      }
      if (!auth.mfaVerified) {
        throw new ApiError(403, OFFICE_NETWORK_ERROR_MESSAGE, {
          code: 'MFA_REQUIRED',
        })
      }
    }
  }
  if (auth.mustChangePassword && !options?.allowPasswordChangePending) {
    throw new ApiError(403, 'Password change required before accessing this resource', {
      code: 'PASSWORD_CHANGE_REQUIRED',
    })
  }
  return auth
}

export class ApiError extends Error {
  status: number
  details?: Record<string, unknown>
  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.details = details
  }
}

/**
 * Parses a JSON request body and converts malformed JSON SyntaxErrors
 * into HTTP 400 ApiError while propagating non-parse errors untouched.
 */
export async function parseJsonBody<T = unknown>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new ApiError(400, 'Invalid JSON body')
    }
    throw err
  }
}

// Wrap route handlers with unified error handling
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.details) {
        return Response.json(
          { error: err.message, ...err.details },
          { status: err.status }
        )
      }
      return Response.json({ error: err.message }, { status: err.status })
    }
    if (err && typeof err === 'object' && 'name' in err && err.name === 'ZodError') {
      const zErr = err as { issues?: Array<{ path?: Array<string | number>; message?: string }> }
      const issue = zErr.issues?.[0]
      const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
      return Response.json({ error: `${path}${issue?.message || 'Invalid input'}` }, { status: 400 })
    }
    if (
      err instanceof Prisma.PrismaClientKnownRequestError ||
      (err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string')
    ) {
      const code = (err as { code: string }).code
      if (code === 'P2002') {
        return Response.json({ error: 'Conflict: resource already exists' }, { status: 409 })
      }
      if (code === 'P2025') {
        return Response.json({ error: 'Record not found' }, { status: 404 })
      }
      if (code === 'P2003') {
        return Response.json({ error: 'Invalid reference: related record does not exist' }, { status: 400 })
      }
    }
    console.error('[API Error]', redactErrorForLog(err))
    return Response.json({ error: 'Internal server error' }, { status: 500 })
  }
}

const getCachedAdministeredCompanyIdsByUser = cache(async (userId: string): Promise<string[]> => {
  const scopes = await db.userCompanyScope.findMany({
    where: { userId },
    select: { companyId: true },
  })
  return scopes.map((s) => s.companyId)
})

// Get all company IDs the authenticated caller is strictly authorized to administer
// Derived EXCLUSIVELY from UserCompanyScope. Returns null for SUPER_ADMIN, [] for non-admin roles.
export async function getAdministeredCompanyIds(
  auth: AuthContext | { role: string; userId: string; employeeId?: string | null }
): Promise<string[] | null> {
  if (auth.role === 'SUPER_ADMIN') {
    return null // Global administrative scope
  }

  if (auth.role === 'COMPANY_ADMIN' || auth.role === 'HR') {
    return getCachedAdministeredCompanyIdsByUser(auth.userId)
  }

  // Non-administrative roles (EMPLOYEE, STUDENT) fail closed to []
  return []
}

const getCachedEmployedCompanyIdsByEmployee = cache(async (employeeId: string): Promise<string[]> => {
  const assignments = await db.employeeCompanyAssignment.findMany({
    where: { employeeId, isActive: true },
    select: { companyId: true },
  })
  return assignments.map((a) => a.companyId)
})

// Get all company IDs where the authenticated caller holds active employee assignments (for staff self-service)
// Derived EXCLUSIVELY from EmployeeCompanyAssignment.
export async function getEmployedCompanyIds(
  auth: AuthContext | { employeeId?: string | null }
): Promise<string[]> {
  if (!auth.employeeId) {
    return []
  }

  return getCachedEmployedCompanyIdsByEmployee(auth.employeeId)
}

// Resolve the caller's authorized company IDs for tenant-isolated queries:
// - SUPER_ADMIN returns null (unrestricted group access)
// - COMPANY_ADMIN / HR returns UserCompanyScope companyIds (or [] if none)
// - EMPLOYEE returns active EmployeeCompanyAssignment companyIds (or [] if none)
export async function getScopedCompanyIds(
  auth: AuthContext | { role: string; userId: string; employeeId?: string | null }
): Promise<string[] | null> {
  if (auth.role === 'SUPER_ADMIN') {
    return null // all companies unrestricted
  }

  if (auth.role === 'COMPANY_ADMIN' || auth.role === 'HR') {
    return getAdministeredCompanyIds(auth)
  }

  if (auth.role === 'EMPLOYEE') {
    return getEmployedCompanyIds(auth)
  }

  return []
}

// Assert that a companyId falls within the caller's scopedCompanyIds (throws 403 ApiError if not)
export function assertCompanyInScope(companyId: string | null | undefined, scopedCompanyIds: string[] | null): void {
  if (scopedCompanyIds === null) return // SUPER_ADMIN has global scope
  if (!companyId || !scopedCompanyIds.includes(companyId)) {
    throw new ApiError(403, 'Forbidden: company out of scope')
  }
}

// Check if a companyId is in scope
export function isCompanyInScope(companyId: string, scopedCompanyIds: string[] | null): boolean {
  if (scopedCompanyIds === null) return true
  return scopedCompanyIds.includes(companyId)
}

// Assert that the caller has scope over institute operations
export async function assertInstituteInScope(scopedCompanyIds: string[] | null): Promise<void> {
  if (scopedCompanyIds === null) return // SUPER_ADMIN has global scope
  const institute = await db.company.findFirst({ where: { type: 'INSTITUTE' }, select: { id: true } })
  if (!institute || !scopedCompanyIds.includes(institute.id)) {
    throw new ApiError(403, 'Forbidden: institute operations out of scope')
  }
}

// Get all company IDs visible to a user (SUPER_ADMIN sees all -> returns null)
export async function visibleCompanyIds(auth: AuthContext): Promise<string[] | null> {
  return getScopedCompanyIds(auth)
}

// Reusable Superadmin Step-Up Credential Verification
export async function verifySuperadminStepUp(
  auth: AuthContext,
  email: string,
  password: string,
  req?: Request,
  auditCompanyId?: string | null
): Promise<User> {
  const ip = getClientIp(req)
  const cleanEmail = (email || '').toLowerCase().trim()
  const rateLimitKey = buildRateLimitKey(cleanEmail || 'unknown', ip)

  if (auth.role !== ROLES.SUPER_ADMIN) {
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Security', auth.userId, {
      reason: 'Role is not SUPER_ADMIN',
      ip,
    }, { companyId: auditCompanyId }).catch(() => {})
    throw new ApiError(403, 'Forbidden: superadmin credential authorization required')
  }

  if (await isLoginRateLimitedDb(rateLimitKey)) {
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Security', auth.userId, {
      reason: 'Rate limited',
      email: cleanEmail,
      ip,
    }, { companyId: auditCompanyId }).catch(() => {})
    throw new ApiError(429, 'Too many attempts, try again later')
  }

  if (!cleanEmail || !password) {
    await recordFailedLoginDb(rateLimitKey)
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Security', auth.userId, {
      reason: 'Missing credentials',
      ip,
    }, { companyId: auditCompanyId }).catch(() => {})
    throw new ApiError(401, 'Invalid credentials')
  }

  const user = await db.user.findUnique({
    where: { email: cleanEmail },
  })

  if (!user || !user.isActive || user.role !== ROLES.SUPER_ADMIN || user.id !== auth.userId) {
    await recordFailedLoginDb(rateLimitKey)
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Security', auth.userId, {
      reason: 'User mismatch or inactive',
      email: cleanEmail,
      ip,
    }, { companyId: auditCompanyId }).catch(() => {})
    throw new ApiError(401, 'Invalid credentials')
  }

  const valid = verifyPassword(password, user.passwordHash)
  if (!valid) {
    await recordFailedLoginDb(rateLimitKey)
    await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_FAILURE, 'Security', auth.userId, {
      reason: 'Invalid password',
      email: cleanEmail,
      ip,
    }, { companyId: auditCompanyId }).catch(() => {})
    throw new ApiError(401, 'Invalid credentials')
  }

  await resetLoginRateLimitDb(rateLimitKey)
  await logAudit(db, auth.userId, AUDIT_ACTIONS.STEP_UP_SUCCESS, 'Security', auth.userId, {
    email: cleanEmail,
    ip,
  }, { companyId: auditCompanyId }).catch(() => {})
  return user
}

// Reconfirm the currently authenticated Super Admin's own password for sensitive
// owner creation and account-control actions. Reuses rate-limited step-up checks
// and sanitized audit logging.
export async function reconfirmSuperadminPassword(
  auth: AuthContext,
  currentPassword: string,
  req?: Request
): Promise<User> {
  if (auth.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Forbidden: superadmin credential authorization required')
  }
  const actor = await db.user.findUnique({
    where: { id: auth.userId },
    select: { email: true, isActive: true, role: true },
  })
  if (!actor || !actor.isActive || actor.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(401, 'Unauthorized')
  }
  return verifySuperadminStepUp(auth, actor.email, currentPassword, req)
}
