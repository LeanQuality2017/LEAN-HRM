import { Prisma } from '@prisma/client'

export const EMPLOYEE_QUICK_PROFILE_SELECT = {
  id: true,
  employeeCode: true,
  designation: true,
  status: true,
  joinedAt: true,
  exitDate: true,
  user: {
    select: {
      name: true,
      email: true,
      phone: true,
    },
  },
  manager: {
    select: {
      employeeCode: true,
      user: {
        select: {
          name: true,
        },
      },
      assignments: {
        where: { isActive: true },
        select: {
          companyId: true,
        },
      },
    },
  },
  assignments: {
    where: { isActive: true },
    select: {
      id: true,
      companyId: true,
      isPrimary: true,
      designation: true,
      company: {
        select: {
          code: true,
          name: true,
        },
      },
    },
    orderBy: { isPrimary: 'desc' as const },
  },
} satisfies Prisma.EmployeeSelect

export type EmployeeQuickProfileRecord = Prisma.EmployeeGetPayload<{
  select: typeof EMPLOYEE_QUICK_PROFILE_SELECT
}>

export interface EmployeeQuickProfile {
  id: string
  employeeCode: string
  name: string
  email: string
  phone: string | null
  designation: string
  status: string
  joinedAt: string
  exitDate: string | null
  manager: {
    employeeCode: string
    name: string
  } | null
  assignments: Array<{
    id: string
    companyId: string
    isPrimary: boolean
    designation: string | null
    company: {
      code: string
      name: string
    }
  }>
}

/**
 * Projects a strictly allowlisted Employee record into a Quick Profile DTO.
 * For non-Super-Admin callers (`administeredCompanyIds !== null`), company
 * assignments are filtered to the caller's authorized companies; returns null
 * if no authorized assignment exists.
 */
export function serializeEmployeeQuickProfile(
  employee: EmployeeQuickProfileRecord,
  administeredCompanyIds: string[] | null
): EmployeeQuickProfile | null {
  const visibleAssignments =
    administeredCompanyIds === null
      ? employee.assignments
      : employee.assignments.filter((a) => administeredCompanyIds.includes(a.companyId))

  if (administeredCompanyIds !== null && visibleAssignments.length === 0) {
    return null
  }

  const visibleManager =
    employee.manager &&
    (administeredCompanyIds === null ||
      employee.manager.assignments.some((a) => administeredCompanyIds.includes(a.companyId)))
      ? {
          employeeCode: employee.manager.employeeCode,
          name: employee.manager.user.name,
        }
      : null

  const empCompanyIds = employee.assignments.map((a) => a.companyId)
  const isPartialScopeAdmin =
    administeredCompanyIds !== null &&
    !empCompanyIds.every((cid) => administeredCompanyIds.includes(cid))
  const focusAssignment =
    visibleAssignments.find((a) => a.isPrimary) ?? visibleAssignments[0]
  const visibleDesignation = isPartialScopeAdmin
    ? (focusAssignment?.designation ?? '-')
    : employee.designation

  return {
    id: employee.id,
    employeeCode: employee.employeeCode,
    name: employee.user.name,
    email: employee.user.email,
    phone: employee.user.phone,
    designation: visibleDesignation,
    status: employee.status,
    joinedAt: employee.joinedAt.toISOString(),
    exitDate: employee.exitDate ? employee.exitDate.toISOString() : null,
    manager: visibleManager,
    assignments: visibleAssignments.map((a) => ({
      id: a.id,
      companyId: a.companyId,
      isPrimary: a.isPrimary,
      designation: a.designation,
      company: {
        code: a.company.code,
        name: a.company.name,
      },
    })),
  }
}
