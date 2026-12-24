import { Prisma, PrismaClient } from '@prisma/client'
import { EXCLUDE_OWNER_EMPLOYEE_WHERE } from '@/lib/employees/owner-eligibility'
import { db } from '@/lib/db'
import { ApiError } from '@/lib/api-auth'
import { getWorkingDaysInRange } from '@/lib/calendar'
import { normalizeDateKey, dateKeyToUtcDate, DEFAULT_TIMEZONE } from '@/lib/shared/timezone'
import { isEmployedDuring } from '@/lib/payroll/eligibility'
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
        ],
      },
      select: { id: true, joinedAt: true, exitDate: true, status: true },
    }))

  if (employees.length === 0) {
    return []
  }

  // Filter out employees who were not employed during this month
  const activeMonthEmployees = employees.filter((e) => isEmployedDuring(e, monthStart, monthEnd))

  if (activeMonthEmployees.length === 0) {
    return []
  }

  const employeeIds = activeMonthEmployees.map((e) => e.id)

  // Fetch all attendances in month
  const attendances = await client.attendance.findMany({
    where: {
      companyId,
      employeeId: { in: employeeIds },
      date: { gte: monthStart, lte: monthEnd },
    },
    select: { employeeId: true, date: true, status: true },
  })

  const attendanceMap = new Map<string, Set<string>>()
  for (const a of attendances) {
    const k = normalizeDateKey(a.date, timeZone)
    if (!attendanceMap.has(a.employeeId)) {
      attendanceMap.set(a.employeeId, new Set())
    }
    attendanceMap.get(a.employeeId)!.add(k)
  }

  // Fetch all approved leaves for this company in month
  const leaves = await client.leaveRequest.findMany({
    where: {
      employeeId: { in: employeeIds },
      status: 'APPROVED',
      leaveType: { companyId },
      startDate: { lte: monthEnd },
      endDate: { gte: monthStart },
    },
    select: { employeeId: true, startDate: true, endDate: true },
  })

  const leaveMap = new Map<string, Set<string>>()
  for (const l of leaves) {
    const startK = normalizeDateKey(l.startDate, timeZone)
    const endK = normalizeDateKey(l.endDate, timeZone)
    const sDate = dateKeyToUtcDate(startK)
    const eDate = dateKeyToUtcDate(endK)

    if (!leaveMap.has(l.employeeId)) {
      leaveMap.set(l.employeeId, new Set())
    }
    const set = leaveMap.get(l.employeeId)!

    const cur = new Date(sDate)
    while (cur.getTime() <= eDate.getTime()) {
      const k = normalizeDateKey(cur, timeZone)
      set.add(k)
      cur.setUTCDate(cur.getUTCDate() + 1)
    }
  }

  const exceptions: AttendanceExceptionItem[] = []

  for (const emp of activeMonthEmployees) {
    const empAtt = attendanceMap.get(emp.id)
    const empLeave = leaveMap.get(emp.id)

    const joinKey = emp.joinedAt ? normalizeDateKey(emp.joinedAt, timeZone) : null
    const exitRaw = emp.exitDate || emp.resignedAt
    const exitKey = exitRaw ? normalizeDateKey(exitRaw, timeZone) : null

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

