export interface EmployeeEligibilityRecord {
  id?: string
  joinedAt?: Date | string | null
  exitDate?: Date | string | null
  resignedAt?: Date | string | null
  status?: string | null
}

export interface CompanyAssignmentEligibilityRecord {
  companyId: string
  isActive: boolean
  joinedAt?: Date | string | null
  endedAt?: Date | string | null
}

export interface CompanyEmployeeEligibilityRecord extends EmployeeEligibilityRecord {
  assignments?: ReadonlyArray<CompanyAssignmentEligibilityRecord> | null
}

export interface ResolvedCompanyEmploymentRecord {
  joinedAt: Date | string | null | undefined
  exitDate: Date | string | null
  status: string
}

/**
 * Pure function: determines if an employee was employed during a given date range [periodStart, periodEnd].
 *
 * Rules:
 * - A mid-month joiner (joined 15th) is eligible for a run for that month.
 * - A mid-month leaver (exitDate 15th) is eligible for that month.
 * - An employee who joined after periodEnd is NOT eligible.
 * - An employee who left before periodStart is NOT eligible.
 * - status === 'ACTIVE' alone is NOT sufficient: an employee whose exitDate is
 *   inside the month is eligible even if their status is already INACTIVE.
 */
export function isEmployedDuring(
  employee: EmployeeEligibilityRecord,
  periodStart: Date | string,
  periodEnd: Date | string
): boolean {
  const pStart = new Date(periodStart)
  const pEnd = new Date(periodEnd)

  if (employee.joinedAt) {
    const joinDate = new Date(employee.joinedAt)
    if (joinDate > pEnd) {
      return false
    }
  }

  const exitRaw = employee.exitDate ?? employee.resignedAt
  if (exitRaw) {
    const exitDate = new Date(exitRaw)
    if (exitDate < pStart) {
      return false
    }
    return true
  }

  if (employee.status && employee.status !== 'ACTIVE') {
    return false
  }

  return true
}

/**
 * Resolves company-specific employment dates and status from EmployeeCompanyAssignment.
 * Prevents exits/resignations in one company from corrupting eligibility or proration
 * in another company while preserving historical and exit-month evaluation for ended
 * assignments with endedAt.
 */
export function resolveCompanyEmploymentRecord(
  employee: CompanyEmployeeEligibilityRecord,
  companyId: string
): ResolvedCompanyEmploymentRecord | null {
  const assignments = employee.assignments ?? []
  const assignment = assignments.find((a) => a.companyId === companyId)
  if (!assignment) {
    return null
  }

  const joinedAt = assignment.joinedAt ?? employee.joinedAt

  if (assignment.endedAt != null) {
    return {
      joinedAt,
      exitDate: assignment.endedAt,
      // Exit-month and historical eligibility is bounded by [joinedAt, endedAt].
      status: 'ACTIVE',
    }
  }

  if (assignment.isActive === false) {
    // Legacy deactivated assignment with no endedAt has no period boundary; treat as ineligible.
    return null
  }

  const isSingleCompany = assignments.length <= 1
  const allActiveUnended = assignments.every((a) => a.isActive && a.endedAt == null)
  const fallbackToGlobalExit =
    isSingleCompany ||
    (allActiveUnended && Boolean(employee.status) && employee.status !== 'ACTIVE')
  const exitDate = fallbackToGlobalExit
    ? (employee.exitDate ?? employee.resignedAt ?? null)
    : null
  const status =
    !isSingleCompany && !allActiveUnended && employee.status === 'INACTIVE'
      ? 'ACTIVE'
      : (employee.status ?? 'ACTIVE')

  return {
    joinedAt,
    exitDate,
    status,
  }
}

/**
 * Pure function: determines whether an employee was employed in a specific company
 * during [periodStart, periodEnd] using company-specific assignment dates first.
 */
export function isEmployedInCompanyDuring(
  employee: CompanyEmployeeEligibilityRecord,
  companyId: string,
  periodStart: Date | string,
  periodEnd: Date | string
): boolean {
  const resolved = resolveCompanyEmploymentRecord(employee, companyId)
  if (!resolved) {
    return false
  }
  return isEmployedDuring(resolved, periodStart, periodEnd)
}

/**
 * Pure function: resolves authoritative company ownership for a legacy Payroll record
 * (which has no companyId column) across ALL employee assignments for a period.
 * Never shrinks by caller visibility scope or falls back to an arbitrary assignment.
 */
export function resolveLegacyCompanyScope(
  assignments: ReadonlyArray<{
    companyId: string
    isActive?: boolean
    isPrimary?: boolean
    joinedAt?: Date | string | null
    endedAt?: Date | string | null
  }>,
  employeeMeta: {
    joinedAt?: Date | string | null
    exitDate?: Date | string | null
    status?: string | null
  },
  period: { year: number; month: number }
): {
  targetCompanyId: string | null
  periodCompanyIds: string[]
  allCompanyIds: string[]
  isAmbiguous: boolean
} {
  const allCompanyIds = Array.from(new Set(assignments.map((a) => a.companyId)))
  if (allCompanyIds.length === 0) {
    return { targetCompanyId: null, periodCompanyIds: [], allCompanyIds: [], isAmbiguous: false }
  }

  const monthStart = new Date(Date.UTC(period.year, period.month - 1, 1, 0, 0, 0, 0))
  const monthEnd = new Date(Date.UTC(period.year, period.month, 0, 23, 59, 59, 999))
  const empRecord: CompanyEmployeeEligibilityRecord = {
    joinedAt: employeeMeta.joinedAt,
    exitDate: employeeMeta.exitDate,
    status: employeeMeta.status,
    assignments: assignments.map((a) => ({
      companyId: a.companyId,
      isActive: a.isActive !== false,
      joinedAt: a.joinedAt,
      endedAt: a.endedAt,
    })),
  }

  // Evaluate authoritative employment across ALL companies for this payroll period;
  // NEVER discard historical exited assignments or shrink by caller visibility scope.
  const periodCompanyIds = allCompanyIds.filter((companyId) =>
    isEmployedInCompanyDuring(empRecord, companyId, monthStart, monthEnd)
  )

  if (periodCompanyIds.length === 1) {
    return {
      targetCompanyId: periodCompanyIds[0],
      periodCompanyIds,
      allCompanyIds,
      isAmbiguous: false,
    }
  }
  if (periodCompanyIds.length > 1) {
    return {
      targetCompanyId: null,
      periodCompanyIds,
      allCompanyIds,
      isAmbiguous: true,
    }
  }
  // No company overlapped the payroll period (e.g. POST_EXIT). Keep unambiguous identity
  // only when the employee has a single historical company; multi-company stays ambiguous.
  if (allCompanyIds.length === 1) {
    return {
      targetCompanyId: allCompanyIds[0],
      periodCompanyIds,
      allCompanyIds,
      isAmbiguous: false,
    }
  }
  return {
    targetCompanyId: null,
    periodCompanyIds,
    allCompanyIds,
    isAmbiguous: true,
  }
}
