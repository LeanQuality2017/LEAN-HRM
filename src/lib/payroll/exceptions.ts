import { Prisma, PrismaClient } from '@prisma/client'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { getWorkingDaysInRange } from '@/lib/calendar'
import { businessDateKey, dateKeyToUtcDate, DEFAULT_TIMEZONE, utcDateKey } from '@/lib/shared/timezone'
import {
  isEmployedDuring,
  resolveCompanyEmploymentRecord,
  type CompanyAssignmentEligibilityRecord,
} from '@/lib/payroll/eligibility'
import { resolveCompanyPayRuleForPeriod } from '@/lib/payroll/policy'

export interface AttendanceExceptionItem {
  employeeId: string
  date: string
  type: 'MISSING_ATTENDANCE'
}

export interface EmployeeExceptionFilterInput {
  id: string
  joinedAt?: Date | string | null
  exitDate?: Date | string | null
  resignedAt?: Date | string | null
  status?: string | null
  assignments?: ReadonlyArray<CompanyAssignmentEligibilityRecord> | null
}

/**
 * Finds all working days in Asia/Kolkata where an
 * employee has NO attendance record and NO approved leave request.
 * - Skips employees with joinedAt > periodEnd or (resignedAt/exitDate < periodStart).
 * - For employees joining mid-month: evaluates only dates >= joinedAt.
 * - For employees exiting mid-month: evaluates only dates <= exitDate.
 */
export async function getUnresolvedAttendanceExceptions(
  companyId: string,
  month: number,
  year: number,
  tx?: Prisma.TransactionClient | PrismaClient,
  customEmployees?: EmployeeExceptionFilterInput[]
): Promise<AttendanceExceptionItem[]> {
  const client = tx || db

  const payRule = await resolveCompanyPayRuleForPeriod(client, companyId, year, month)
  if (!payRule) {
    throw new ApiError(400, 'Company pay rule is not configured')
  }
  const timeZone = payRule.timezone || DEFAULT_TIMEZONE

  const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
  const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))
  const monthEndDay = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0))

  const rangeRes = await getWorkingDaysInRange(companyId, monthStart, monthEndDay, client)
  const expectedWorkingDates = rangeRes.workingDates
  if (expectedWorkingDates.length === 0) {
    return []
  }

  // Active employees assigned to this company (exclude SUPER_ADMIN owners; preserve custom test list)
  const employees: EmployeeExceptionFilterInput[] =
    customEmployees ||
    (await client.employee.findMany({
      where: {
        assignments: { some: { companyId } },
        ...EXCLUDE_OWNER_EMPLOYEE_WHERE,
        OR: [
          { status: 'ACTIVE' },
          { exitDate: { gte: monthStart } },
          { assignments: { some: { companyId, endedAt: { gte: monthStart } } } },
        ],
      },
      select: {
        id: true,
        joinedAt: true,
        exitDate: true,
        status: true,
        assignments: {
          select: { companyId: true, isActive: true, joinedAt: true, endedAt: true },
        },
      },
    }))

  if (employees.length === 0) {
    return []
  }

  // Filter out employees who were not employed in this company during this month
  const activeMonthEmployees = employees.flatMap((e) => {
    if (e.assignments != null) {
      const resolved = resolveCompanyEmploymentRecord(e, companyId)
      if (!resolved || !isEmployedDuring(resolved, monthStart, monthEnd)) {
        return []
      }
      return [
        {
          ...e,
          joinedAt: resolved.joinedAt,
          exitDate: resolved.exitDate,
          resignedAt: null,
          status: resolved.status,
        },
      ]
    }
    return isEmployedDuring(e, monthStart, monthEnd) ? [e] : []
  })

  if (activeMonthEmployees.length === 0) {
    return []
  }

  const employeeIds = activeMonthEmployees.map((e) => e.id)

  const paddedStart = new Date(monthStart.getTime() - 86400000)
  const paddedEnd = new Date(monthEnd.getTime() + 86400000)
  const monthStartKey = monthStart.toISOString().slice(0, 10)
  const monthEndKey = monthEnd.toISOString().slice(0, 10)

  // Fetch all attendances in padded window and filter strictly to business month in company timezone
  const attendances = await client.attendance.findMany({
    where: {
      companyId,
      employeeId: { in: employeeIds },
      date: { gte: paddedStart, lte: paddedEnd },
    },
    select: { employeeId: true, date: true, status: true },
  })

  const attendanceMap = new Map<string, Set<string>>()
  for (const a of attendances) {
    const k = businessDateKey(a.date, timeZone)
    if (k < monthStartKey || k > monthEndKey) continue
    if (!attendanceMap.has(a.employeeId)) {
      attendanceMap.set(a.employeeId, new Set())
    }
    attendanceMap.get(a.employeeId)!.add(k)
  }

  // Fetch all approved leaves for this company in padded window
  const leaves = await client.leaveRequest.findMany({
    where: {
      employeeId: { in: employeeIds },
      status: 'APPROVED',
      leaveType: { companyId },
      startDate: { lte: paddedEnd },
      endDate: { gte: paddedStart },
    },
    select: { employeeId: true, startDate: true, endDate: true },
  })

  const leaveMap = new Map<string, Set<string>>()
  for (const l of leaves) {
    const startK = businessDateKey(l.startDate, timeZone)
    const endK = businessDateKey(l.endDate, timeZone)
    const sDate = dateKeyToUtcDate(startK)
    const eDate = dateKeyToUtcDate(endK)

    if (!leaveMap.has(l.employeeId)) {
      leaveMap.set(l.employeeId, new Set())
    }
    const set = leaveMap.get(l.employeeId)!

    const cur = new Date(sDate)
    while (cur.getTime() <= eDate.getTime()) {
      const k = utcDateKey(cur)
      if (k >= monthStartKey && k <= monthEndKey) {
        set.add(k)
      }
      cur.setUTCDate(cur.getUTCDate() + 1)
    }
  }

  const exceptions: AttendanceExceptionItem[] = []

  for (const emp of activeMonthEmployees) {
    const empAtt = attendanceMap.get(emp.id)
    const empLeave = leaveMap.get(emp.id)

    const joinKey = emp.joinedAt ? businessDateKey(emp.joinedAt, timeZone) : null
    const exitRaw = emp.exitDate || emp.resignedAt
    const exitKey = exitRaw ? businessDateKey(exitRaw, timeZone) : null

    for (const workingDate of expectedWorkingDates) {
      // Mid-month joiner: evaluate only dates >= joinedAt
      if (joinKey && workingDate < joinKey) {
        continue
      }
      // Mid-month leaver: evaluate only dates <= exitDate
      if (exitKey && workingDate > exitKey) {
        continue
      }

      const hasAttendance = empAtt?.has(workingDate) ?? false
      const hasLeave = empLeave?.has(workingDate) ?? false

      if (!hasAttendance && !hasLeave) {
        exceptions.push({
          employeeId: emp.id,
          date: workingDate,
          type: 'MISSING_ATTENDANCE',
        })
      }
    }
  }

  return exceptions
}

export const detectPayrollExceptions = getUnresolvedAttendanceExceptions

