import { getLeaveYear, getLeaveYearBoundaries } from '../../src/lib/leave/accrual'
import { dateKeyToUtcDate, DEFAULT_TIMEZONE, zonedDateKey } from '../../src/lib/shared/timezone'

export interface LeaveDateOverride {
  date: Date | string
  type: string
}

export interface LeaveDateRange {
  startDate: Date | string
  endDate: Date | string
}

export interface PickEligibleLeaveDateParams {
  referenceNow: Date
  timeZone?: string | null
  weeklyOffDays?: number[]
  holidays?: Array<Date | string>
  overrides?: LeaveDateOverride[]
  existingLeaves?: LeaveDateRange[]
  preferredOffsetDays?: number
  searchWindowDays?: number
}

export interface PickedLeaveDate {
  dateKey: string
  leaveYear: number
  todayKey: string
  usedNextLeaveYear: boolean
  isSameDay: boolean
}

function toIsoDateKey(value: Date | string): string {
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)
}

function addUtcDays(dateKey: string, days: number): string {
  const dt = dateKeyToUtcDate(dateKey)
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString().slice(0, 10)
}

/**
 * Selects a deterministic eligible working date aligned with UniHR's leave policy:
 * - Evaluated in the company's timezone (`startDate >= todayKey` for non-HR).
 * - Honors `weeklyOffDays`, public `holidays`, `calendarOverrides`, and overlapping leaves.
 * - Prefers +45..+104 days ahead inside the current Apr-Mar leave year;
 *   near March 31 falls back to remaining days in the current leave year (inclusive of today).
 * - If zero eligible working days remain in the current leave year, spills cleanly to the
 *   first eligible working day of the next leave year (`usedNextLeaveYear: true`).
 */
export function pickEligibleLeaveDate(params: PickEligibleLeaveDateParams): PickedLeaveDate {
  const timeZone = params.timeZone || DEFAULT_TIMEZONE
  const weeklyOffSet = new Set(params.weeklyOffDays ?? [0, 6])
  const holidaySet = new Set((params.holidays ?? []).map(toIsoDateKey))
  const overrideMap = new Map<string, string>()
  for (const ov of params.overrides ?? []) {
    overrideMap.set(toIsoDateKey(ov.date), ov.type)
  }
  const leaveRanges = (params.existingLeaves ?? []).map((l) => ({
    start: toIsoDateKey(l.startDate),
    end: toIsoDateKey(l.endDate),
  }))

  const todayKey = zonedDateKey(params.referenceNow, timeZone)
  const currentLeaveYear = getLeaveYear(dateKeyToUtcDate(todayKey))
  const { yearEnd } = getLeaveYearBoundaries(currentLeaveYear)
  const yearEndKey = yearEnd.toISOString().slice(0, 10)

  const preferredOffsetDays = params.preferredOffsetDays ?? 45
  const searchWindowDays = params.searchWindowDays ?? 60

  const isEligible = (iso: string): boolean => {
    if (iso < todayKey) return false
    const overrideType = overrideMap.get(iso)
    if (overrideType === 'HOLIDAY' || overrideType === 'WEEK_OFF') return false
    if (holidaySet.has(iso) && overrideType !== 'WORKING_DAY') return false
    const dow = dateKeyToUtcDate(iso).getUTCDay()
    if (overrideType !== 'WORKING_DAY' && weeklyOffSet.has(dow)) return false
    const overlaps = leaveRanges.some((l) => iso >= l.start && iso <= l.end)
    return !overlaps
  }

  // 1. Preferred window inside the current Apr-Mar leave year.
  for (let i = 0; i < searchWindowDays; i += 1) {
    const iso = addUtcDays(todayKey, preferredOffsetDays + i)
    if (iso > yearEndKey) break
    if (isEligible(iso)) {
      return {
        dateKey: iso,
        leaveYear: currentLeaveYear,
        todayKey,
        usedNextLeaveYear: false,
        isSameDay: iso === todayKey,
      }
    }
  }

  // 2. Remaining working days in current leave year, inclusive of same-day `todayKey`.
  let candidate = yearEndKey
  while (candidate >= todayKey) {
    if (isEligible(candidate)) {
      return {
        dateKey: candidate,
        leaveYear: currentLeaveYear,
        todayKey,
        usedNextLeaveYear: false,
        isSameDay: candidate === todayKey,
      }
    }
    candidate = addUtcDays(candidate, -1)
  }

  // 3. No eligible working days remain in current leave year -> first eligible day of next leave year.
  const nextLeaveYear = currentLeaveYear + 1
  const nextYearStartKey = getLeaveYearBoundaries(nextLeaveYear).yearStart.toISOString().slice(0, 10)
  for (let i = 0; i < 365; i += 1) {
    const iso = addUtcDays(nextYearStartKey, i)
    if (isEligible(iso)) {
      return {
        dateKey: iso,
        leaveYear: nextLeaveYear,
        todayKey,
        usedNextLeaveYear: true,
        isSameDay: iso === todayKey,
      }
    }
  }

  throw new Error(
    `Could not find an eligible working date in leave years ${currentLeaveYear} or ${nextLeaveYear}`
  )
}
