import { ROLES } from '@/lib/constants'

export const SALARY_SENSITIVE_FIELDS = [
  'baseSalary',
  'baseSalaryFormatted',
  'salaryStructures',
  'salaryRevisions',
  'previousBase',
  'newBase',
  'previousGross',
  'newGross',
  'grossSalary',
  'ctc',
] as const

const AUDIT_SALARY_KEY_FRAGMENTS = [
  'salary',
  'amount',
  'basic',
  'allowance',
  'deduction',
  'netpay',
  'totalnet',
  'totalgross',
  'previousbase',
  'newbase',
  'previousgross',
  'newgross',
  'grosssalary',
  'ctc',
  'statutory',
  'tds',
] as const

const AUDIT_SALARY_EXACT_KEYS = new Set(['gross', 'net', 'base'])

export const HIDDEN_SALARY_AUDIT_ENTITIES = [
  'Payroll',
  'PayrollRun',
  'PayrollAdjustment',
  'SalaryStructure',
  'SalaryRevision',
  'FullAndFinalCase',
  'FullAndFinalLineItem',
] as const

export function isSalarySensitiveAuditKey(key: string): boolean {
  const lower = key.toLowerCase()
  if (AUDIT_SALARY_EXACT_KEYS.has(lower)) return true
  return AUDIT_SALARY_KEY_FRAGMENTS.some((frag) => lower.includes(frag))
}

export function isHiddenSalaryAuditAction(action: string): boolean {
  return (
    action.startsWith('PAYROLL_') ||
    action.startsWith('SALARY_') ||
    action.startsWith('EMPLOYEE_SALARY_') ||
    action.startsWith('FULL_AND_FINAL_')
  )
}

/**
 * Strips salary/compensation keys and values from audit log metadata for unauthorized callers.
 */
export function redactSalaryAuditMeta(meta: unknown): unknown {
  if (!meta) return meta
  if (typeof meta === 'string') {
    try {
      const parsed = JSON.parse(meta)
      return JSON.stringify(redactSalaryAuditMeta(parsed))
    } catch {
      return meta
    }
  }
  if (Array.isArray(meta)) {
    return meta.map(redactSalaryAuditMeta)
  }
  if (typeof meta === 'object') {
    const sanitized: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(meta as Record<string, unknown>)) {
      if (isSalarySensitiveAuditKey(key)) {
        continue
      }
      if (typeof val === 'object' && val !== null) {
        sanitized[key] = redactSalaryAuditMeta(val)
      } else {
        sanitized[key] = val
      }
    }
    return sanitized
  }
  return meta
}

/**
 * Single authorization gate controlling who may read compensation fields of employees.
 * Only SUPER_ADMIN (all companies) and COMPANY_ADMIN (within administeredCompanyIds)
 * may read salary/compensation fields. HR, EMPLOYEE, and STUDENT are denied.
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
