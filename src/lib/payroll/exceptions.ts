import { Prisma, PrismaClient } from '@prisma/client'
import { db } from '@/lib/db'
import { getWorkingDaysInRange, normalizeDateKey, dateKeyToUtcDate, DEFAULT_TIMEZONE } from '@/lib/calendar'

export interface AttendanceExceptionItem {
  employeeId: string
  date: string
  type: 'MISSING_ATTENDANCE'
}

/**
 * Finds all working days up to min(today, lastDayOfMonth) in Asia/Kolkata where an
 * employee has NO attendance record and NO approved leave request.
 */
export async function getUnresolvedAttendanceExceptions(
  companyId: string,
  month: number,
  year: number,
  tx?: Prisma.TransactionClient | PrismaClient
): Promise<AttendanceExceptionItem[]> {
  const client = tx || db
  const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
  const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))

  const rangeRes = await getWorkingDaysInRange(companyId, monthStart, monthEnd, client)
  const todayKey = normalizeDateKey(new Date(), DEFAULT_TIMEZONE)
  const lastDayKey = normalizeDateKey(monthEnd, DEFAULT_TIMEZONE)
  const cutoffKey = lastDayKey < todayKey ? lastDayKey : todayKey

  const expectedWorkingDates = rangeRes.workingDates.filter((d) => d <= cutoffKey)
  if (expectedWorkingDates.length === 0) {
    return []
  }

  // Active employees assigned to this company
  const employees = await client.employee.findMany({
    where: {
      status: 'ACTIVE',
      assignments: { some: { companyId } },
    },
    select: { id: true },
  })

  if (employees.length === 0) {
    return []
  }

  const employeeIds = employees.map((e) => e.id)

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
    const k = normalizeDateKey(a.date, DEFAULT_TIMEZONE)
    if (!attendanceMap.has(a.employeeId)) {
      attendanceMap.set(a.employeeId, new Set())
    }
    attendanceMap.get(a.employeeId)!.add(k)
  }

  // Fetch all approved leaves in month
  const leaves = await client.leaveRequest.findMany({
    where: {
      employeeId: { in: employeeIds },
      status: 'APPROVED',
      startDate: { lte: monthEnd },
      endDate: { gte: monthStart },
    },
    select: { employeeId: true, startDate: true, endDate: true },
  })

  const leaveMap = new Map<string, Set<string>>()
  for (const l of leaves) {
    const startK = normalizeDateKey(l.startDate, DEFAULT_TIMEZONE)
    const endK = normalizeDateKey(l.endDate, DEFAULT_TIMEZONE)
    const sDate = dateKeyToUtcDate(startK)
    const eDate = dateKeyToUtcDate(endK)

    if (!leaveMap.has(l.employeeId)) {
      leaveMap.set(l.employeeId, new Set())
    }
    const set = leaveMap.get(l.employeeId)!

    let cur = new Date(sDate)
    while (cur.getTime() <= eDate.getTime()) {
      const k = normalizeDateKey(cur, DEFAULT_TIMEZONE)
      set.add(k)
      cur.setUTCDate(cur.getUTCDate() + 1)
    }
  }

  const exceptions: AttendanceExceptionItem[] = []

  for (const empId of employeeIds) {
    const empAtt = attendanceMap.get(empId)
    const empLeave = leaveMap.get(empId)

    for (const workingDate of expectedWorkingDates) {
      const hasAttendance = empAtt?.has(workingDate) ?? false
      const hasLeave = empLeave?.has(workingDate) ?? false

      if (!hasAttendance && !hasLeave) {
        exceptions.push({
          employeeId: empId,
          date: workingDate,
          type: 'MISSING_ATTENDANCE',
        })
      }
    }
  }

  return exceptions
}

