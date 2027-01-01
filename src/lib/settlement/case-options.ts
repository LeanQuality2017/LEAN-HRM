import { extractCompanyIds } from '@/lib/employees/lifecycle-policy'
import { zonedDateKey } from '@/lib/shared/timezone'

export interface SettlementCompanyOption {
  id: string
  code: string
  name: string
}

export type SettlementExitDatePolicyKind =
  | 'EDITABLE'
  | 'LOCKED_ASSIGNMENT'
  | 'LOCKED_GLOBAL_LEGACY'
  | 'CONFLICT_REQUIRES_REVIEW'

export interface SettlementEmployeeAssignmentOption {
  companyId: string
  joinedAt: string
  recordedExitDate: string | null
  isHistorical: boolean
  policyKind: SettlementExitDatePolicyKind
  conflictMessage: string | null
}

export interface SettlementEmployeeOption {
  id: string
  employeeCode: string
  name: string
  companyIds: string[]
  assignments: SettlementEmployeeAssignmentOption[]
}

export interface SettlementEmployeeAssignmentSource {
  companyId: string
  isActive: boolean
  joinedAt: Date | string | null
  endedAt: Date | string | null
}

export interface SettlementExitRecordSource {
  companyIds: unknown
}

export interface SettlementEmployeeSource {
  id: string
  employeeCode: string
  status?: string | null
  joinedAt: Date | string
  exitDate: Date | string | null
  user: { name: string | null }
  assignments: ReadonlyArray<SettlementEmployeeAssignmentSource>
  exitRecords?: ReadonlyArray<SettlementExitRecordSource>
}

export type ResolvedSettlementExitPolicy =
  | {
      kind: 'LOCKED_ASSIGNMENT'
      recordedExitDate: string
      conflictMessage: null
    }
  | {
      kind: 'LOCKED_GLOBAL_LEGACY'
      recordedExitDate: string
      conflictMessage: null
    }
  | {
      kind: 'CONFLICT_REQUIRES_REVIEW'
      recordedExitDate: string
      conflictMessage: string
    }
  | {
      kind: 'EDITABLE'
      recordedExitDate: null
      conflictMessage: null
    }

/**
 * Single authoritative company-specific exit-date policy shared by both the New
 * Settlement Case UI and POST /api/payroll/settlement.
 *
 * Rules:
 * 1. If the target company assignment already has endedAt, that date is authoritative
 *    and locked (even after full exit with a later global Employee.exitDate).
 * 2. Single-company employees with global Employee.exitDate and no assignment endedAt
 *    remain locked to the legacy global exitDate.
 * 3. Shared employees with no global exitDate are editable.
 * 4. Shared employees whose target assignment is active and un-ended, employee status is
 *    ACTIVE, and no COMPLETED lifecycle exit covers this company are editable when either:
 *    - another company assignment is still active and un-ended, OR
 *    - the existing global exitDate exactly matches another company's endedAt
 *      (demonstrably inherited from that other company's exit, not this company).
 *    Existing global Employee.exitDate is still never overwritten by settlement creation.
 * 5. Any remaining contradictory global exitDate (e.g. matches no ended assignment,
 *    employee INACTIVE, inactive target assignment without endedAt, or COMPLETED
 *    lifecycle exit covering this company without endedAt) requires Owner/Super Admin
 *    reconciliation instead of silently permitting or misrepresenting editability.
 */
export function resolveCompanySettlementExitPolicy(params: {
  companyId: string
  employeeStatus: string | null | undefined
  globalExitDate: Date | string | null
  assignments: ReadonlyArray<SettlementEmployeeAssignmentSource>
  timeZone: string
  completedExitRecords?: ReadonlyArray<SettlementExitRecordSource>
}): ResolvedSettlementExitPolicy {
  const {
    companyId,
    employeeStatus,
    globalExitDate,
    assignments,
    timeZone,
    completedExitRecords,
  } = params
  const target = assignments.find((assignment) => assignment.companyId === companyId)
  if (!target) {
    throw new Error(`Assignment not found for company ${companyId}`)
  }

  if (target.endedAt !== null) {
    return {
      kind: 'LOCKED_ASSIGNMENT',
      recordedExitDate: zonedDateKey(target.endedAt, timeZone),
      conflictMessage: null,
    }
  }

  if (globalExitDate === null) {
    return {
      kind: 'EDITABLE',
      recordedExitDate: null,
      conflictMessage: null,
    }
  }

  const globalExitKey = zonedDateKey(globalExitDate, timeZone)
  if (assignments.length <= 1) {
    return {
      kind: 'LOCKED_GLOBAL_LEGACY',
      recordedExitDate: globalExitKey,
      conflictMessage: null,
    }
  }

  const hasCompletedExitForCompany = (completedExitRecords ?? []).some((record) =>
    extractCompanyIds(record.companyIds).includes(companyId)
  )
  const hasOtherActiveUnended = assignments.some(
    (other) =>
      other.companyId !== companyId &&
      other.isActive &&
      other.endedAt === null
  )
  const matchesOtherEndedAssignment = assignments.some(
    (other) =>
      other.companyId !== companyId &&
      other.endedAt !== null &&
      zonedDateKey(other.endedAt, timeZone) === globalExitKey
  )

  const canProceedIndependently =
    target.isActive &&
    (employeeStatus ?? 'ACTIVE') === 'ACTIVE' &&
    !hasCompletedExitForCompany &&
    (hasOtherActiveUnended || matchesOtherEndedAssignment)

  if (canProceedIndependently) {
    return {
      kind: 'EDITABLE',
      recordedExitDate: null,
      conflictMessage: null,
    }
  }

  return {
    kind: 'CONFLICT_REQUIRES_REVIEW',
    recordedExitDate: globalExitKey,
    conflictMessage: `Conflicting recorded exit date (${globalExitKey}) requires Super Admin lifecycle reconciliation before creating a settlement for this company.`,
  }
}

/**
 * Resolves company-specific joining and recorded exit dates for the New Settlement Case
 * dialog, matching POST /api/payroll/settlement rules without leaking out-of-scope
 * company IDs or dates to scoped HR users.
 */
export function buildSettlementEmployeeOptions(
  employees: ReadonlyArray<SettlementEmployeeSource>,
  params: {
    companyFilterIds: ReadonlyArray<string> | null
    companyTimezoneById: ReadonlyMap<string, string>
  }
): SettlementEmployeeOption[] {
  const { companyFilterIds, companyTimezoneById } = params
  const options: SettlementEmployeeOption[] = []

  for (const employee of employees) {
    const visibleAssignments = employee.assignments.filter(
      (assignment) =>
        companyFilterIds === null || companyFilterIds.includes(assignment.companyId)
    )
    if (visibleAssignments.length === 0) continue

    const assignments: SettlementEmployeeAssignmentOption[] = visibleAssignments.map(
      (assignment) => {
        const timeZone = companyTimezoneById.get(assignment.companyId) || 'Asia/Kolkata'
        const joinedAt = zonedDateKey(assignment.joinedAt ?? employee.joinedAt, timeZone)
        const policy = resolveCompanySettlementExitPolicy({
          companyId: assignment.companyId,
          employeeStatus: employee.status,
          globalExitDate: employee.exitDate,
          assignments: employee.assignments,
          timeZone,
          completedExitRecords: employee.exitRecords,
        })

        return {
          companyId: assignment.companyId,
          joinedAt,
          recordedExitDate: policy.recordedExitDate,
          isHistorical: assignment.endedAt !== null || !assignment.isActive,
          policyKind: policy.kind,
          conflictMessage: policy.conflictMessage,
        }
      }
    )

    options.push({
      id: employee.id,
      employeeCode: employee.employeeCode,
      name: employee.user.name ?? employee.employeeCode,
      companyIds: assignments.map((assignment) => assignment.companyId),
      assignments,
    })
  }

  return options
}

export function resolveEmployeeOptionForCompany(
  employee: SettlementEmployeeOption | undefined,
  companyId: string
): SettlementEmployeeAssignmentOption | null {
  if (!employee || !companyId) return null
  return employee.assignments.find((assignment) => assignment.companyId === companyId) ?? null
}
