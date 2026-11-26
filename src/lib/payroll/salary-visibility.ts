import { ROLES } from '@/lib/constants'

export const SALARY_SENSITIVE_FIELDS = [
  'baseSalary',
  'salaryStructures',
  'salaryRevisions',
  'previousBase',
  'newBase',
  'previousGross',
  'newGross',
] as const

/**
 * Single authorization gate controlling who may read compensation fields of employees.
 * Only SUPER_ADMIN (all companies) and COMPANY_ADMIN (within administeredCompanyIds)
 * may read salary/compensation fields. HR, MANAGER, EMPLOYEE, and STUDENT are denied.
 */
export function canReadEmployeeSalary(
  role: string,
  administeredCompanyIds: string[] | null,
  targetEmployeeCompanyIds?: string[]
): boolean {
  if (role === ROLES.SUPER_ADMIN) {
    return true
  }
  if (role === ROLES.COMPANY_ADMIN) {
    if (administeredCompanyIds === null) return true
    if (!administeredCompanyIds.length) return false
    if (!targetEmployeeCompanyIds || targetEmployeeCompanyIds.length === 0) return true
    return targetEmployeeCompanyIds.some((cid) => administeredCompanyIds.includes(cid))
  }
  return false
}

/**
 * Safe non-salary Prisma select fragment for embedding employee identity in non-payroll APIs/pages.
 */
export const SAFE_EMPLOYEE_IDENTITY_SELECT = {
  id: true,
  employeeCode: true,
  designation: true,
  status: true,
} as const

/**
 * Strips salary/compensation keys from an employee object before serialization.
 */
export function stripSalaryFields<T extends Record<string, unknown>>(
  record: T
): Omit<T, (typeof SALARY_SENSITIVE_FIELDS)[number]> {
  const copy: Record<string, unknown> = { ...record }
  for (const key of SALARY_SENSITIVE_FIELDS) {
    delete copy[key]
  }
  return copy as Omit<T, (typeof SALARY_SENSITIVE_FIELDS)[number]>
}
