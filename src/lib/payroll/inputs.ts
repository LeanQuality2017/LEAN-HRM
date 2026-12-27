import { Prisma } from '@prisma/client'
import { DEFAULT_TIMEZONE, normalizeDateKey } from '@/lib/shared/timezone'
import { computeMonthlyLateMarkSummary } from '@/lib/attendance/late-marks'
import { PayrollCalculationError } from './errors'
import { toDecimal } from './money'
import { DeclaredDeductionsInput } from './tds'

/**
 * Shared payroll input assembly.
 *
 * The monthly payroll run and the full & final final-period salary both feed the
 * same pure `computePayslip` engine. These loaders keep the attendance and TDS
 * inputs identical so the two callers can never drift into a second formula.
 */

const ZERO = new Prisma.Decimal('0.00')
const ONE = new Prisma.Decimal('1.00')
const HALF = new Prisma.Decimal('0.50')

export interface AttendanceRecordForSummary {
  date?: Date | string | null
  status: string
  isLop: boolean
  checkIn: Date | null
  checkOut: Date | null
}

export interface ApprovedLeaveForSummary {
  status?: string | null
  startDate?: Date | string | null
  endDate?: Date | string | null
  deductibleDays: Prisma.Decimal | string | number
  leaveType: { isUnpaid: boolean; companyId?: string | null } | null
}

export interface SummarizeAttendanceOptions {
  /** Inclusive payroll period start boundary (UTC calendar date YYYY-MM-DD or Date). */
  periodStart?: Date | string | null
  /** Inclusive payroll period end boundary (UTC calendar date YYYY-MM-DD or Date). */
  periodEnd?: Date | string | null
  /** Enforce leaveType.companyId matches this company when present on leave records. */
  companyId?: string | null
  /** Business timezone for normalizing attendance/leave dates (defaults to Asia/Kolkata). */
  timeZone?: string
  /** Optional employment start date to avoid double-counting unworked pre-join days. */
  joinedAt?: Date | string | null
  /** Optional employment exit date to avoid double-counting unworked post-exit days. */
  exitDate?: Date | string | null
  /** L02: Apply 3-late-marks -> 0.50 LOP deduction across the period. */
  applyLateMarkDeduction?: boolean
}

export interface AttendanceSummaryCounts {
  presentDays: Prisma.Decimal
  lopDays: Prisma.Decimal
  otHours: Prisma.Decimal
  lateMarkCount?: number
  lateMarkLopDays?: Prisma.Decimal
}

function toBoundaryDateKey(value: Date | string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value
  }
  const d = typeof value === 'string' ? new Date(value) : value
  return d.toISOString().slice(0, 10)
}

function enumerateDateKeys(startKey: string, endKey: string): string[] {
  if (endKey < startKey) return []
  const [sy, sm, sd] = startKey.split('-').map(Number)
  const [ey, em, ed] = endKey.split('-').map(Number)
  const cur = new Date(Date.UTC(sy, sm - 1, sd, 0, 0, 0, 0))
  const endMs = Date.UTC(ey, em - 1, ed, 0, 0, 0, 0)
  const keys: string[] = []
  while (cur.getTime() <= endMs) {
    keys.push(cur.toISOString().slice(0, 10))
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return keys
}

function recordDateLop(lopByDate: Map<string, Prisma.Decimal>, dateKey: string, contribution: Prisma.Decimal): void {
  if (contribution.lessThanOrEqualTo(ZERO)) return
  const capped = contribution.greaterThan(ONE) ? ONE : contribution
  const existing = lopByDate.get(dateKey) ?? ZERO
  if (capped.greaterThan(existing)) {
    lopByDate.set(dateKey, capped)
  }
}

/**
 * Pure attendance summarisation shared by payroll runs and full & final salary
 * computation. Deduplicates LOP per business-calendar date (capped at 1.00/day),
 * clamps overlapping unpaid leaves to the effective payroll/employment window,
 * and enforces leave company isolation when companyId is provided.
 * Days stay Decimal; OT hours remain a non-monetary duration.
 */
export function summarizeAttendance(
  attendances: readonly AttendanceRecordForSummary[],
  approvedLeaves: readonly ApprovedLeaveForSummary[],
  options?: SummarizeAttendanceOptions
): AttendanceSummaryCounts {
  const timeZone = options?.timeZone || DEFAULT_TIMEZONE
  const companyId = options?.companyId ?? null

  let effectiveStartKey = options?.periodStart ? toBoundaryDateKey(options.periodStart) : null
  let effectiveEndKey = options?.periodEnd ? toBoundaryDateKey(options.periodEnd) : null

  if (options?.joinedAt) {
    const joinedKey = normalizeDateKey(options.joinedAt, timeZone)
    if (!effectiveStartKey || joinedKey > effectiveStartKey) {
      effectiveStartKey = joinedKey
    }
  }
  if (options?.exitDate) {
    const exitKey = normalizeDateKey(options.exitDate, timeZone)
    if (!effectiveEndKey || exitKey < effectiveEndKey) {
      effectiveEndKey = exitKey
    }
  }

  const hasEmptyWindow = Boolean(effectiveStartKey && effectiveEndKey && effectiveStartKey > effectiveEndKey)
  const isInEffectiveWindow = (dateKey: string): boolean => {
    if (hasEmptyWindow) return false
    if (effectiveStartKey && dateKey < effectiveStartKey) return false
    if (effectiveEndKey && dateKey > effectiveEndKey) return false
    return true
  }

  let presentDays = ZERO
  let undatedLopDays = ZERO
  const lopByDate = new Map<string, Prisma.Decimal>()
  let otHoursCount = 0

  for (const att of attendances) {
    if (hasEmptyWindow) continue

    let attDateKey: string | null = null
    if (att.date != null) {
      attDateKey = normalizeDateKey(att.date, timeZone)
      if (!isInEffectiveWindow(attDateKey)) continue
    }

    let attLop = ZERO
    if (att.status === 'PRESENT' || att.status === 'LATE' || att.status === 'WFH') {
      presentDays = presentDays.add(ONE)
    } else if (att.status === 'HALF_DAY') {
      presentDays = presentDays.add(HALF)
      attLop = HALF
    } else if (att.status === 'ABSENT' || att.status === 'LOP' || att.isLop) {
      attLop = ONE
    }

    if (attLop.greaterThan(ZERO)) {
      if (attDateKey != null) {
        recordDateLop(lopByDate, attDateKey, attLop)
      } else {
        undatedLopDays = undatedLopDays.add(attLop)
      }
    }

    if (att.checkIn && att.checkOut) {
      const diffMs = att.checkOut.getTime() - att.checkIn.getTime()
      const workedHours = diffMs / (1000 * 60 * 60)
      if (workedHours > 9) {
        otHoursCount += workedHours - 9
      }
    }
  }

  // Pass 2: unambiguous dated leaves & undated legacy inputs.
  // Ambiguous multi-day leaves (days < calendarSpan) are collected for order-independent Pass 3.
  const ambiguousLeavesByKey = new Map<
    string,
    {
      leaveStartKey: string
      leaveEndKey: string
      clampedStart: string
      clampedEnd: string
      fullSpanKeys: string[]
      rawLeaveDays: Prisma.Decimal
    }
  >()

  for (const leave of approvedLeaves) {
    // Only approved unpaid leaves contribute to LOP
    if (leave.status != null && leave.status !== 'APPROVED') continue
    if (!leave.leaveType?.isUnpaid) continue
    // Defense-in-depth company isolation
    if (companyId && leave.leaveType.companyId != null && leave.leaveType.companyId !== companyId) continue

    const rawLeaveDays = toDecimal(leave.deductibleDays)
    if (rawLeaveDays.lessThanOrEqualTo(ZERO)) continue

    if (leave.startDate != null && leave.endDate != null) {
      if (hasEmptyWindow) continue

      const leaveStartKey = normalizeDateKey(leave.startDate, timeZone)
      const leaveEndKey = normalizeDateKey(leave.endDate, timeZone)
      if (leaveEndKey < leaveStartKey) continue

      const clampedStart = effectiveStartKey && effectiveStartKey > leaveStartKey ? effectiveStartKey : leaveStartKey
      const clampedEnd = effectiveEndKey && effectiveEndKey < leaveEndKey ? effectiveEndKey : leaveEndKey
      if (clampedEnd < clampedStart) continue

      const fullSpanKeys = enumerateDateKeys(leaveStartKey, leaveEndKey)
      const totalSpan = new Prisma.Decimal(fullSpanKeys.length)

      if (fullSpanKeys.length === 1) {
        const charge = rawLeaveDays.greaterThan(ONE) ? ONE : rawLeaveDays
        recordDateLop(lopByDate, fullSpanKeys[0], charge)
      } else if (rawLeaveDays.greaterThanOrEqualTo(totalSpan)) {
        const periodKeys = enumerateDateKeys(clampedStart, clampedEnd)
        for (const dk of periodKeys) {
          recordDateLop(lopByDate, dk, ONE)
        }
      } else {
        const canonicalKey = `${leaveStartKey}|${leaveEndKey}|${rawLeaveDays.toFixed(2)}`
        if (!ambiguousLeavesByKey.has(canonicalKey)) {
          ambiguousLeavesByKey.set(canonicalKey, {
            leaveStartKey,
            leaveEndKey,
            clampedStart,
            clampedEnd,
            fullSpanKeys,
            rawLeaveDays,
          })
        }
      }
    } else if (!hasEmptyWindow) {
      undatedLopDays = undatedLopDays.add(rawLeaveDays)
    }
  }

  // Pass 3: reconcile unique ambiguous multi-day fractional leaves deterministically.
  const ambiguousLeaves = Array.from(ambiguousLeavesByKey.values()).sort((a, b) => {
    if (a.leaveStartKey !== b.leaveStartKey) return a.leaveStartKey.localeCompare(b.leaveStartKey)
    if (a.leaveEndKey !== b.leaveEndKey) return a.leaveEndKey.localeCompare(b.leaveEndKey)
    return a.rawLeaveDays.comparedTo(b.rawLeaveDays)
  })

  for (let i = 0; i < ambiguousLeaves.length; i++) {
    const entry = ambiguousLeaves[i]
    if (entry.clampedStart !== entry.leaveStartKey || entry.clampedEnd !== entry.leaveEndKey) {
      throw new PayrollCalculationError(
        `Ambiguous cross-period fractional unpaid leave (${entry.leaveStartKey} to ${entry.leaveEndKey}, ${entry.rawLeaveDays.toString()} days over ${entry.fullSpanKeys.length} calendar days) requires per-date breakdown`
      )
    }

    if (i > 0) {
      const prev = ambiguousLeaves[i - 1]
      if (entry.leaveStartKey <= prev.leaveEndKey) {
        throw new PayrollCalculationError(
          `Ambiguous overlapping fractional unpaid leaves (${prev.leaveStartKey} to ${prev.leaveEndKey} and ${entry.leaveStartKey} to ${entry.leaveEndKey}) require per-date breakdown`
        )
      }
    }

    const hasDatedOverlap = entry.fullSpanKeys.some((dk) => (lopByDate.get(dk) ?? ZERO).greaterThan(ZERO))
    if (hasDatedOverlap) {
      throw new PayrollCalculationError(
        `Ambiguous fractional unpaid leave (${entry.leaveStartKey} to ${entry.leaveEndKey}, ${entry.rawLeaveDays.toString()} days over ${entry.fullSpanKeys.length} calendar days) overlaps existing dated LOP records and requires per-date breakdown`
      )
    }

    undatedLopDays = undatedLopDays.add(entry.rawLeaveDays)
  }

  let datedLopDays = ZERO
  for (const val of lopByDate.values()) {
    datedLopDays = datedLopDays.add(val)
  }

  let lateMarkCount = 0
  let lateMarkLopDays = ZERO
  if (options?.applyLateMarkDeduction) {
    const windowAttendances = hasEmptyWindow
      ? []
      : attendances.filter((att) => {
          if (att.date == null) return true
          return isInEffectiveWindow(normalizeDateKey(att.date, timeZone))
        })
    const lateSummary = computeMonthlyLateMarkSummary(windowAttendances, timeZone)
    lateMarkCount = lateSummary.eligibleLateCount
    lateMarkLopDays = lateSummary.lateMarkLopDays
  }

  return {
    presentDays,
    lopDays: datedLopDays.add(undatedLopDays).add(lateMarkLopDays),
    otHours: new Prisma.Decimal(otHoursCount),
    lateMarkCount,
    lateMarkLopDays,
  }
}

export async function loadAttendanceSummary(
  tx: Prisma.TransactionClient,
  params: {
    employeeId: string
    companyId: string
    monthStart: Date
    monthEnd: Date
    timeZone?: string
    joinedAt?: Date | string | null
    exitDate?: Date | string | null
  }
): Promise<AttendanceSummaryCounts> {
  const attendances = await tx.attendance.findMany({
    where: {
      employeeId: params.employeeId,
      companyId: params.companyId,
      date: { gte: params.monthStart, lte: params.monthEnd },
    },
  })

  // Widen fetch by ±1 day so timezone-shifted single-day leaves on period edges are not missed;
  // summarizeAttendance clamps strictly to [monthStart, monthEnd] in business timeZone.
  const paddedStart = new Date(params.monthStart.getTime() - 86400000)
  const paddedEnd = new Date(params.monthEnd.getTime() + 86400000)

  const approvedLeaves = await tx.leaveRequest.findMany({
    where: {
      employeeId: params.employeeId,
      status: 'APPROVED',
      leaveType: { companyId: params.companyId },
      startDate: { lte: paddedEnd },
      endDate: { gte: paddedStart },
    },
    include: { leaveType: true },
  })

  return summarizeAttendance(attendances, approvedLeaves, {
    periodStart: params.monthStart,
    periodEnd: params.monthEnd,
    companyId: params.companyId,
    timeZone: params.timeZone ?? DEFAULT_TIMEZONE,
    joinedAt: params.joinedAt,
    exitDate: params.exitDate,
    applyLateMarkDeduction: true,
  })
}

export interface BatchAttendanceInputs {
  attendancesByEmployee: Map<string, AttendanceRecordForSummary[]>
  leavesByEmployee: Map<string, ApprovedLeaveForSummary[]>
}

/**
 * Batch-loads Attendance and approved LeaveRequest rows for a list of employees
 * within one payroll month, eliminating per-employee N+1 reads in payroll runs.
 */
export async function loadBatchAttendanceInputs(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string
    employeeIds: string[]
    monthStart: Date
    monthEnd: Date
  }
): Promise<BatchAttendanceInputs> {
  const attendancesByEmployee = new Map<string, AttendanceRecordForSummary[]>()
  const leavesByEmployee = new Map<string, ApprovedLeaveForSummary[]>()
  if (params.employeeIds.length === 0) {
    return { attendancesByEmployee, leavesByEmployee }
  }

  const paddedStart = new Date(params.monthStart.getTime() - 86400000)
  const paddedEnd = new Date(params.monthEnd.getTime() + 86400000)

  const [attendances, approvedLeaves] = await Promise.all([
    tx.attendance.findMany({
      where: {
        companyId: params.companyId,
        employeeId: { in: params.employeeIds },
        date: { gte: params.monthStart, lte: params.monthEnd },
      },
      select: {
        employeeId: true,
        date: true,
        status: true,
        isLop: true,
        checkIn: true,
        checkOut: true,
      },
    }),
    tx.leaveRequest.findMany({
      where: {
        employeeId: { in: params.employeeIds },
        status: 'APPROVED',
        leaveType: { companyId: params.companyId },
        startDate: { lte: paddedEnd },
        endDate: { gte: paddedStart },
      },
      select: {
        employeeId: true,
        status: true,
        startDate: true,
        endDate: true,
        deductibleDays: true,
        leaveType: { select: { isUnpaid: true, companyId: true } },
      },
    }),
  ])

  for (const att of attendances) {
    const list = attendancesByEmployee.get(att.employeeId) ?? []
    list.push(att)
    attendancesByEmployee.set(att.employeeId, list)
  }

  for (const leave of approvedLeaves) {
    const list = leavesByEmployee.get(leave.employeeId) ?? []
    list.push(leave)
    leavesByEmployee.set(leave.employeeId, list)
  }

  return { attendancesByEmployee, leavesByEmployee }
}

export interface TdsContext {
  previousTdsDeducted: Prisma.Decimal
  declaredDeductions: DeclaredDeductionsInput | null
}

/**
 * Batch-loads prior financial-year TDS sums per employee for a payroll run.
 */
export async function loadBatchPriorTdsByEmployee(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string
    employeeIds: string[]
    month: number
    year: number
    excludeRunId?: string
  }
): Promise<Map<string, Prisma.Decimal>> {
  const result = new Map<string, Prisma.Decimal>()
  if (params.employeeIds.length === 0) return result

  const { employeeIds, companyId, month, year, excludeRunId } = params
  const fyStartYear = month >= 4 ? year : year - 1
  const fyEndYear = fyStartYear + 1

  const priorLines = await tx.payrollLine.findMany({
    where: {
      employeeId: { in: employeeIds },
      ...(excludeRunId ? { runId: { not: excludeRunId } } : {}),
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
    select: { employeeId: true, tds: true },
  })

  for (const line of priorLines) {
    const prev = result.get(line.employeeId) ?? ZERO
    result.set(line.employeeId, prev.add(line.tds ?? ZERO))
  }

  return result
}

export function parseDeclaredDeductions(
  declarations: string | null | undefined
): DeclaredDeductionsInput | null {
  if (!declarations) return null
  try {
    return JSON.parse(declarations)
  } catch {
    return null
  }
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
    excludeRunId?: string
  }
): Promise<TdsContext> {
  const { employeeId, companyId, month, year, declarations, excludeRunId } = params

  const fyStartYear = month >= 4 ? year : year - 1
  const fyEndYear = fyStartYear + 1

  const priorLines = await tx.payrollLine.findMany({
    where: {
      employeeId,
      ...(excludeRunId ? { runId: { not: excludeRunId } } : {}),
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
