import { cache } from 'react'
import { db } from '@/lib/db'
import { ApiError, type AuthContext } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'

const INSTITUTE_ADMIN_ROLES: string[] = [ROLES.SUPER_ADMIN, ROLES.COMPANY_ADMIN, ROLES.HR]

/**
 * Resolves the caller's authorized INSTITUTE company IDs for institute API routes.
 * - SUPER_ADMIN: returns null (all institute companies in group).
 * - COMPANY_ADMIN / HR: returns assigned INSTITUTE company IDs (throws 403 if none).
 * - MANAGER / EMPLOYEE / others: throws 403 Forbidden.
 */
export async function getInstituteScope(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<string[] | null> {
  if (!INSTITUTE_ADMIN_ROLES.includes(auth.role)) {
    throw new ApiError(403, 'Forbidden: insufficient permissions')
  }

  if (auth.role === ROLES.SUPER_ADMIN) {
    return null
  }

  const scopes = await db.userCompanyScope.findMany({
    where: { userId: auth.userId },
    select: { companyId: true },
  })
  const administeredIds = scopes.map((s) => s.companyId)
  if (administeredIds.length === 0) {
    throw new ApiError(403, 'Forbidden: institute operations out of scope')
  }

  const instituteCompanies = await db.company.findMany({
    where: {
      id: { in: administeredIds },
      type: 'INSTITUTE',
      isActive: true,
    },
    select: { id: true },
  })
  const instituteIds = instituteCompanies.map((c) => c.id)
  if (instituteIds.length === 0) {
    throw new ApiError(403, 'Forbidden: institute operations out of scope')
  }

  return instituteIds
}

const getCachedOptionalInstituteScopeByUser = cache(
  async (userId: string): Promise<string[]> => {
    const scopes = await db.userCompanyScope.findMany({
      where: { userId },
      select: { companyId: true },
    })
    const administeredIds = scopes.map((s) => s.companyId)
    if (administeredIds.length === 0) return []

    const instituteCompanies = await db.company.findMany({
      where: {
        id: { in: administeredIds },
        type: 'INSTITUTE',
        isActive: true,
      },
      select: { id: true },
    })
    return instituteCompanies.map((c) => c.id)
  }
)

/**
 * Non-throwing variant for Server Components (dashboard, institute layout, exports)
 * that returns [] instead of throwing when a non-institute admin has zero institute scope.
 */
export async function getOptionalInstituteScope(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<string[] | null> {
  if (!INSTITUTE_ADMIN_ROLES.includes(auth.role)) {
    return []
  }
  if (auth.role === ROLES.SUPER_ADMIN) {
    return null
  }
  return getCachedOptionalInstituteScopeByUser(auth.userId)
}

/**
 * Builds a Prisma `where` filter for institute queries.
 * Returns `{}` for SUPER_ADMIN (null scope), `{ companyId: { in: scopeIds } }` otherwise.
 */
export function buildInstituteCompanyFilter(
  scopeIds: string[] | null
): { companyId?: { in: string[] } } {
  if (scopeIds === null) return {}
  return { companyId: { in: scopeIds } }
}

/**
 * Verifies an existing DB record belongs to the caller's institute scope.
 * Always throws 404 (never 403) when missing or out of scope to prevent existence leaks.
 */
export function assertRecordInInstituteScope<T extends { companyId: string }>(
  record: T | null | undefined,
  scopeIds: string[] | null,
  entityName: string
): asserts record is T {
  if (!record) {
    throw new ApiError(404, `${entityName} not found`)
  }
  if (scopeIds !== null && !scopeIds.includes(record.companyId)) {
    throw new ApiError(404, `${entityName} not found`)
  }
}

/**
 * Asserts two parent/child or linked institute records belong to the exact same company.
 * Mismatch throws 400 Bad Request.
 */
export function assertSameInstituteCompany(
  companyIdA: string,
  companyIdB: string,
  relationshipLabel: string
): void {
  if (companyIdA !== companyIdB) {
    throw new ApiError(400, `${relationshipLabel} must belong to the same institute company`)
  }
}

/**
 * Resolves and authorizes target `companyId` when creating a new institute record.
 * - If `parentCompanyId` is provided (e.g. creating Batch under Course, Payment under Student):
 *   verifies `parentCompanyId` is in scope (400 if cross-company parent) and matches
 *   `requestedCompanyId` if also provided (400 on mismatch).
 * - For root records (`Course`, `Student`):
 *   validates `requestedCompanyId` is in caller scope (403 if out of scope) and is an active INSTITUTE.
 *   If omitted, auto-resolves only when unambiguous (single scoped or single active institute).
 */
export async function resolveCreateCompanyId(
  scopeIds: string[] | null,
  options: {
    requestedCompanyId?: string | null
    parentCompanyId?: string | null
    parentLabel?: string
  } = {}
): Promise<string> {
  const { requestedCompanyId, parentCompanyId, parentLabel = 'Parent record' } = options

  if (parentCompanyId) {
    if (scopeIds !== null && !scopeIds.includes(parentCompanyId)) {
      throw new ApiError(400, `${parentLabel} does not belong to an authorized institute company`)
    }
    if (requestedCompanyId && requestedCompanyId !== parentCompanyId) {
      throw new ApiError(400, `${parentLabel} companyId does not match requested companyId`)
    }
    return parentCompanyId
  }

  if (requestedCompanyId) {
    if (scopeIds !== null && !scopeIds.includes(requestedCompanyId)) {
      throw new ApiError(403, 'Forbidden: company out of scope')
    }
    const comp = await db.company.findUnique({
      where: { id: requestedCompanyId },
      select: { id: true, type: true, isActive: true },
    })
    if (!comp || comp.type !== 'INSTITUTE' || !comp.isActive) {
      throw new ApiError(400, 'Target company is not an active institute company')
    }
    return comp.id
  }

  if (scopeIds !== null) {
    if (scopeIds.length === 1) {
      return scopeIds[0]
    }
    throw new ApiError(400, 'companyId is required when managing multiple institute companies')
  }

  // SUPER_ADMIN with omitted companyId: allow unambiguous default only if 1 active institute exists
  const activeInstitutes = await db.company.findMany({
    where: { type: 'INSTITUTE', isActive: true },
    select: { id: true },
  })
  if (activeInstitutes.length === 1) {
    return activeInstitutes[0].id
  }
  throw new ApiError(400, 'companyId is required when multiple institute companies exist')
}
