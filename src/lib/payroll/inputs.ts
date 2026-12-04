import { Prisma } from '@prisma/client'
import { toDecimal } from './money'
import { DeclaredDeductionsInput } from './tds'

/**
 * Shared payroll input assembly.
 *
 * The monthly payroll run and the full & final final-period salary both feed the
 * same pure `computePayslip` engine. These loaders keep the attendance and TDS
 * inputs identical so the two callers can never drift into a second formula.
 */

export interface AttendanceRecordForSummary {
  status: string
  isLop: boolean
  checkIn: Date | null
  checkOut: Date | null
}

export interface ApprovedLeaveForSummary {
  days: Prisma.Decimal | string | number
  leaveType: { isUnpaid: boolean } | null
}

export interface AttendanceSummaryCounts {
  presentDays: Prisma.Decimal
  lopDays: Prisma.Decimal
  otHours: Prisma.Decimal
}

/**
 * Pure attendance summarisation shared by payroll runs and full & final salary
 * computation. Days stay Decimal; OT hours remain a non-monetary duration.
 */
export function summarizeAttendance(
  attendances: readonly AttendanceRecordForSummary[],
  approvedLeaves: readonly ApprovedLeaveForSummary[]
): AttendanceSummaryCounts {
  let presentDays = new Prisma.Decimal(0)
  let lopDays = new Prisma.Decimal(0)
  let otHoursCount = 0

  for (const att of attendances) {
    if (att.status === 'PRESENT' || att.status === 'LATE' || att.status === 'WFH') {
      presentDays = presentDays.add(1)
    } else if (att.status === 'HALF_DAY') {
      presentDays = presentDays.add('0.5')
      lopDays = lopDays.add('0.5')
    } else if (att.status === 'ABSENT' || att.status === 'LOP' || att.isLop) {
      lopDays = lopDays.add(1)
    }

    if (att.checkIn && att.checkOut) {
      const diffMs = att.checkOut.getTime() - att.checkIn.getTime()
      const workedHours = diffMs / (1000 * 60 * 60)
      if (workedHours > 9) {
        otHoursCount += workedHours - 9
      }
    }
  }

  for (const leave of approvedLeaves) {
    if (leave.leaveType?.isUnpaid) {
      lopDays = lopDays.add(toDecimal(leave.days))
    }
  }

  return {
    presentDays,
    lopDays,
    otHours: new Prisma.Decimal(otHoursCount),
  }
}

export async function loadAttendanceSummary(
  tx: Prisma.TransactionClient,
  params: {
    employeeId: string
    companyId: string
    monthStart: Date
    monthEnd: Date
  }
): Promise<AttendanceSummaryCounts> {
  const attendances = await tx.attendance.findMany({
    where: {
      employeeId: params.employeeId,
      companyId: params.companyId,
      date: { gte: params.monthStart, lte: params.monthEnd },
    },
  })

  const approvedLeaves = await tx.leaveRequest.findMany({
    where: {
      employeeId: params.employeeId,
      status: 'APPROVED',
      startDate: { lte: params.monthEnd },
      endDate: { gte: params.monthStart },
    },
    include: { leaveType: true },
  })

  return summarizeAttendance(attendances, approvedLeaves)
}

export interface TdsContext {
  previousTdsDeducted: Prisma.Decimal
  declaredDeductions: DeclaredDeductionsInput | null
}

/**
 * Prior financial-year TDS and declared deductions for the payroll month, using
 * exactly the same financial-year window as the payroll run.
 */
export async function loadTdsContext(
  tx: Prisma.TransactionClient,
  params: {
    employeeId: string
    companyId: string
    month: number
    year: number
    declarations: string | null | undefined
  }
): Promise<TdsContext> {
  const { employeeId, companyId, month, year, declarations } = params

  const fyStartYear = month >= 4 ? year : year - 1
  const fyEndYear = fyStartYear + 1

  const priorLines = await tx.payrollLine.findMany({
    where: {
      employeeId,
      run: {
        companyId,
        OR: [
          {
            year: fyStartYear,
            month: { gte: 4, ...(month >= 4 ? { lt: month } : {}) },
          },
          ...(month < 4
            ? [
                {
                  year: fyEndYear,
                  month: { lt: month },
                },
              ]
            : []),
        ],
      },
    },
    select: { tds: true },
  })

  const previousTdsDeducted = (priorLines || []).reduce(
    (sum, line) => sum.add(line.tds ?? new Prisma.Decimal('0.00')),
    new Prisma.Decimal('0.00')
  )

  let declaredDeductions: DeclaredDeductionsInput | null = null
  if (declarations) {
    try {
      declaredDeductions = JSON.parse(declarations)
    } catch {
      declaredDeductions = null
    }
  }

  return { previousTdsDeducted, declaredDeductions }
}
