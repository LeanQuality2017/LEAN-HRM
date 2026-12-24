import type { Prisma } from '@prisma/client'
import { ROLES } from '@/lib/constants'

/** Staff roles eligible to be subjects of personal employment operations. */
export const EMPLOYEE_SUBJECT_ROLES = [
  ROLES.EMPLOYEE,
  ROLES.HR,
  ROLES.COMPANY_ADMIN,
] as const

/** True when the role represents the business owner (excluded from personal employment operations). */
export function isOwnerRole(role: string | null | undefined): boolean {
  return role === ROLES.SUPER_ADMIN
}

/** True when the role may be treated as a personal employee subject. */
export function isEmployeeSubjectRole(role: string | null | undefined): boolean {
  return (
    typeof role === 'string' &&
    (EMPLOYEE_SUBJECT_ROLES as readonly string[]).includes(role)
  )
}

/** Reusable Prisma where clause excluding SUPER_ADMIN owner accounts from Employee queries. */
export const EXCLUDE_OWNER_EMPLOYEE_WHERE: Prisma.EmployeeWhereInput = {
  user: { role: { not: ROLES.SUPER_ADMIN } },
}
