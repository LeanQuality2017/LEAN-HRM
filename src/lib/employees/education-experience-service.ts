import type { Prisma } from '@prisma/client'
import { ApiError, getAdministeredCompanyIds, type AuthContext } from '@/lib/api-auth'
import { db } from '@/lib/db'
import { HR_ROLES, ROLES } from '@/lib/constants'
import { canAdminFullyScopeEmployee } from '@/lib/employees/profile-policy'

type DbClient = Prisma.TransactionClient | typeof db

/**
 * Advisory lock per employee to serialize education highest-qualification
 * toggles and work-experience / experience-type state transitions.
 */
export async function lockEmployeeEducationExperience(
  tx: Prisma.TransactionClient,
  employeeId: string
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'emp_e04:' + employeeId}))`
}

export interface EmployeeE04AuthContext {
  employee: {
    id: string
    userId: string
    experienceType: string | null
    activeCompanyIds: string[]
  }
  isSelf: boolean
  administeredIds: string[] | null
  canEdit: boolean
}

/**
 * Centralized authorization guard for E04 Education & Previous Work History:
 * - Employee (isSelf): view own records only.
 * - HR / Company Admin: view in-scope; add/edit/delete ONLY when covering all
 *   active companies of the employee (shared-employee global-field protection).
 * - Super Admin: full authorized management (except self-edit).
 */
export async function resolveEmployeeE04Access(
  auth: AuthContext,
  employeeId: string,
  mode: 'read' | 'write',
  client: DbClient = db
): Promise<EmployeeE04AuthContext> {
  const employee = await client.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      userId: true,
      experienceType: true,
      assignments: {
        where: { isActive: true },
        select: { companyId: true },
      },
    },
  })

  if (!employee) {
    throw new ApiError(404, 'Employee not found')
  }

  const activeCompanyIds = employee.assignments.map((a) => a.companyId)
  const isSelf = auth.userId === employee.userId || auth.employeeId === employee.id

  if (mode === 'write') {
    if (isSelf) {
      throw new ApiError(403, 'Forbidden: employees can view their own education and work history only')
    }
    if (!HR_ROLES.includes(auth.role)) {
      throw new ApiError(403, 'Forbidden')
    }
  }

  let administeredIds: string[] | null = null
  if (!isSelf) {
    if (!HR_ROLES.includes(auth.role)) {
      throw new ApiError(403, 'Forbidden')
    }
    administeredIds = await getAdministeredCompanyIds(auth)
    const inScope =
      administeredIds === null ||
      activeCompanyIds.some((cid) => administeredIds!.includes(cid))
    if (!inScope) {
      throw new ApiError(403, 'Forbidden: employee outside administered companies')
    }
  }

  const coversAll =
    auth.role === ROLES.SUPER_ADMIN ||
    canAdminFullyScopeEmployee(administeredIds, activeCompanyIds)

  if (mode === 'write' && !coversAll) {
    throw new ApiError(
      403,
      'Forbidden: cannot modify global education or work history of a shared employee with partial scope'
    )
  }

  const canEdit = !isSelf && HR_ROLES.includes(auth.role) && coversAll

  return {
    employee: {
      id: employee.id,
      userId: employee.userId,
      experienceType: employee.experienceType,
      activeCompanyIds,
    },
    isSelf,
    administeredIds,
    canEdit,
  }
}
