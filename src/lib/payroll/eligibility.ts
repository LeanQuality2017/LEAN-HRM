export interface EmployeeEligibilityRecord {
  id?: string
  joinedAt?: Date | string | null
  exitDate?: Date | string | null
  resignedAt?: Date | string | null
  status?: string | null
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
