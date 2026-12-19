import { Prisma } from '@prisma/client'
import { add, div, max, min, round, sub, toDecimal, ZERO } from './money'
import { getLopDivisor } from './rate'

export interface AttendanceSummaryInput {
  presentDays?: Prisma.Decimal | string | number | null
  lopDays?: Prisma.Decimal | string | number | null
  otHours?: Prisma.Decimal | string | number | null
}

export interface CompanyPayRuleInput {
  workingDaysBasis: string // 'CALENDAR' | 'FIXED_26' | 'FIXED_30'
  lopDivisor?: Prisma.Decimal | string | number | null
  otMultiplier?: Prisma.Decimal | string | number | null
  lopDeductionMode?: string | null // 'GROSS' | 'BASIC'
}

export interface EmployeeDatesInput {
  startDate?: Date | string | null
  endDate?: Date | string | null
  joinedAt?: Date | string | null
  exitDate?: Date | string | null
  resignedAt?: Date | string | null
}

export interface LopResult {
  totalMonthDays: Prisma.Decimal
  lopDays: Prisma.Decimal
  paidDays: Prisma.Decimal
  lopDivisor: Prisma.Decimal
  prorationFactor: Prisma.Decimal
  otHours: Prisma.Decimal
  /** Employment-only proration factor (pre-join / post-exit only; excludes attendance LOP). */
  employmentProrationFactor: Prisma.Decimal
  /** Unworked days due to mid-month join/exit on the pay rule's basis. */
  unworkedEmploymentDays: Prisma.Decimal
  /** Attendance & approved unpaid leave LOP days rounded to 2dp. */
  attendanceLopDays: Prisma.Decimal
  /** Actual calendar days in the payroll month (28/29/30/31). */
  calendarDaysInMonth: Prisma.Decimal
  /** Actual calendar days outside employment window (capped at calendarDaysInMonth). */
  unworkedCalendarDays: Prisma.Decimal
}

export interface ComputeLopOptions {
  employee?: EmployeeDatesInput | null
  month?: number
  year?: number
  totalWorkingDays?: Prisma.Decimal | number
}

/**
 * Computes Loss of Pay (LOP) days, Paid days, and proration factor.
 * Pure function: supports CALENDAR, FIXED_26, FIXED_30 basis, explicit lopDivisor,
 * attendance LOP, full LOP months, and mid-month join / mid-month exit proration.
 */
export function computeLop(
  summary: AttendanceSummaryInput | null | undefined,
  payRule: CompanyPayRuleInput,
  options?: ComputeLopOptions
): LopResult {
  const now = new Date()
  const month = options?.month ?? now.getUTCMonth() + 1
  const year = options?.year ?? now.getUTCFullYear()

  // Calendar days in the payroll month (e.g., 28 in Feb, 30 in Apr, 31 in May)
  const calendarDaysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const calendarDaysDecimal = new Prisma.Decimal(calendarDaysInMonth)

  // Determine working days basis (PayRule.workingDaysBasis determines divisor and basis)
  let totalMonthDays: Prisma.Decimal
  const basis = payRule.workingDaysBasis?.toUpperCase() ?? 'CALENDAR'
  if (basis === 'FIXED_26') {
    totalMonthDays = new Prisma.Decimal('26.00')
  } else if (basis === 'FIXED_30') {
    totalMonthDays = new Prisma.Decimal('30.00')
  } else {
    // Default: 'CALENDAR' (actual calendar days in month)
    totalMonthDays = calendarDaysDecimal
  }

  // Divisor for per-day calculations
  const lopDivisor = getLopDivisor(payRule, month, year)

  // Calculate unworked calendar days due to mid-month join or exit
  const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0))
  const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999))

  let unworkedCalendarDays = ZERO

  const joinDateRaw = options?.employee?.joinedAt ?? options?.employee?.startDate
  if (joinDateRaw) {
    const start = new Date(joinDateRaw)
    if (start > monthEnd) {
      // Not yet joined in this month
      unworkedCalendarDays = calendarDaysDecimal
    } else if (start > monthStart) {
      // Joined mid-month on day start.getUTCDate()
      const daysBeforeJoin = start.getUTCDate() - 1
      unworkedCalendarDays = add(unworkedCalendarDays, new Prisma.Decimal(daysBeforeJoin))
    }
  }

  const exitDateRaw = options?.employee?.exitDate ?? options?.employee?.resignedAt ?? options?.employee?.endDate
  if (exitDateRaw) {
    const end = new Date(exitDateRaw)
    if (end < monthStart) {
      // Already exited before this month
      unworkedCalendarDays = calendarDaysDecimal
    } else if (end < monthEnd) {
      // Exited mid-month on day end.getUTCDate()
      const daysAfterExit = calendarDaysInMonth - end.getUTCDate()
      unworkedCalendarDays = add(unworkedCalendarDays, new Prisma.Decimal(daysAfterExit))
    }
  }

  // Cap unworked calendar days to total calendar days
  unworkedCalendarDays = min(unworkedCalendarDays, calendarDaysDecimal)

  // ROUNDING POLICY: per-component round, then sum. Each LOP component is rounded to
  // 2dp on its own and the total is the SUM of those rounded components. The payslip
  // prints the components, so the printed components must add up to the printed total.
  // Do NOT switch this to exact-sum-then-round: it can make the printed lines disagree
  // with the printed total.

  // Convert unworked calendar days to the pay rule's basis
  const unworkedBasisDays = round(
    div(unworkedCalendarDays.mul(totalMonthDays), calendarDaysDecimal),
    2
  )

  // Employment-only proration factor (separate from attendance LOP)
  const employedCalendarDays = max(ZERO, sub(calendarDaysDecimal, unworkedCalendarDays))
  const employmentPaidDays = round(max(ZERO, sub(totalMonthDays, unworkedBasisDays)), 2)
  let employmentProrationFactor: Prisma.Decimal
  if (employedCalendarDays.isZero() || employmentPaidDays.isZero()) {
    employmentProrationFactor = ZERO
  } else if (unworkedCalendarDays.isZero() || employmentPaidDays.greaterThanOrEqualTo(lopDivisor)) {
    employmentProrationFactor = new Prisma.Decimal('1.00')
  } else {
    employmentProrationFactor = div(employmentPaidDays, lopDivisor)
  }

  // Add attendance LOP (loss-of-pay reported during active employment)
  const attendanceLop = round(toDecimal(summary?.lopDays ?? 0), 2)

  // Total LOP is the sum of unworked join/exit days and attendance LOP, capped at totalMonthDays
  const lopDaysRaw = add(unworkedBasisDays, attendanceLop)
  const lopDays = min(totalMonthDays, lopDaysRaw)

  // Paid days = totalMonthDays - lopDays
  const paidDays = round(max(ZERO, sub(totalMonthDays, lopDays)), 2)

  // Proration factor (paidDays / lopDivisor)
  let prorationFactor: Prisma.Decimal
  if (paidDays.isZero()) {
    prorationFactor = ZERO
  } else if (paidDays.greaterThanOrEqualTo(lopDivisor)) {
    prorationFactor = new Prisma.Decimal('1.00')
  } else {
    prorationFactor = div(paidDays, lopDivisor)
  }

  const otHours = toDecimal(summary?.otHours ?? 0)

  return {
    totalMonthDays,
    lopDays,
    paidDays,
    lopDivisor,
    prorationFactor,
    otHours,
    employmentProrationFactor,
    unworkedEmploymentDays: unworkedBasisDays,
    attendanceLopDays: attendanceLop,
    calendarDaysInMonth: calendarDaysDecimal,
    unworkedCalendarDays,
  }
}

