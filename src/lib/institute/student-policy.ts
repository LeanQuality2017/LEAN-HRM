import { ApiError, type AuthContext } from '@/lib/api-auth'
import { ROLES } from '@/lib/constants'
import { isInstituteEnabled } from '@/lib/feature-gates'
import { getInstituteScope, getOptionalInstituteScope } from '@/lib/institute/scope'

/**
 * Centralized roles authorized to manage YBW (institute) student records.
 * Note: COMPANY_ADMIN and HR require an explicit UserCompanyScope on an active INSTITUTE company.
 * MANAGER, EMPLOYEE, and non-institute COMPANY_ADMIN/HR are always denied.
 */
export const STUDENT_MANAGEMENT_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.COMPANY_ADMIN,
  ROLES.HR,
] as const

export function isStudentManagementRole(role: string): boolean {
  return (STUDENT_MANAGEMENT_ROLES as readonly string[]).includes(role)
}

/**
 * Server-side UI/page check: whether the caller may view/create/edit/archive/restore students.
 * Returns false if the institute feature gate is disabled or caller lacks institute admin scope.
 */
export async function canManageStudents(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<boolean> {
  if (!isInstituteEnabled() || !isStudentManagementRole(auth.role)) {
    return false
  }
  const scopeIds = await getOptionalInstituteScope(auth)
  return scopeIds === null || scopeIds.length > 0
}

/**
 * API route guard for all student management operations (View, Create, Edit, Archive, Restore).
 * Returns null for SUPER_ADMIN (all active institutes) or non-empty institute companyIds for scoped COMPANY_ADMIN/HR.
 * Throws 403 ApiError for disabled feature, disallowed role, or unauthorized company.
 */
export async function requireStudentManagementScope(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<string[] | null> {
  if (!isInstituteEnabled()) {
    throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
  }
  if (!isStudentManagementRole(auth.role)) {
    throw new ApiError(403, 'Forbidden: insufficient permissions')
  }
  return getInstituteScope(auth)
}

/**
 * Prevents mutation of archived student records (profile edits, enrollments, fee payments,
 * assessments, placements) until explicitly restored.
 */
export function assertStudentActive(student: { archivedAt: Date | null }): void {
  if (student.archivedAt) {
    throw new ApiError(409, 'Archived students cannot be modified until restored')
  }
}

/**
 * Financial visibility policy for student fee ledger views.
 * Kept separate from general student profile access so financial permissions
 * remain independently enforceable.
 */
export async function canViewStudentFees(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<boolean> {
  if (!isInstituteEnabled() || !isStudentManagementRole(auth.role)) {
    return false
  }
  const scopeIds = await getOptionalInstituteScope(auth)
  return scopeIds === null || scopeIds.length > 0
}

export async function requireStudentFeeScope(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<string[] | null> {
  if (!isInstituteEnabled()) {
    throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
  }
  if (!isStudentManagementRole(auth.role)) {
    throw new ApiError(403, 'Forbidden: insufficient financial permissions')
  }
  return getInstituteScope(auth)
}

/**
 * Assessment visibility policy for student profile assessment views.
 */
export async function canViewStudentAssessments(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<boolean> {
  if (!isInstituteEnabled() || !isStudentManagementRole(auth.role)) {
    return false
  }
  const scopeIds = await getOptionalInstituteScope(auth)
  return scopeIds === null || scopeIds.length > 0
}

export async function requireStudentAssessmentScope(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<string[] | null> {
  if (!isInstituteEnabled()) {
    throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
  }
  if (!isStudentManagementRole(auth.role)) {
    throw new ApiError(403, 'Forbidden: insufficient permissions')
  }
  return getInstituteScope(auth)
}

/**
 * Audit/history visibility policy for student timeline views.
 */
export async function canViewStudentHistory(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<boolean> {
  if (!isInstituteEnabled() || !isStudentManagementRole(auth.role)) {
    return false
  }
  const scopeIds = await getOptionalInstituteScope(auth)
  return scopeIds === null || scopeIds.length > 0
}

export async function requireStudentHistoryScope(
  auth: Pick<AuthContext, 'userId' | 'role'>
): Promise<string[] | null> {
  if (!isInstituteEnabled()) {
    throw new ApiError(403, 'Institute module is disabled outside approved demo environments')
  }
  if (!isStudentManagementRole(auth.role)) {
    throw new ApiError(403, 'Forbidden: insufficient permissions')
  }
  return getInstituteScope(auth)
}
