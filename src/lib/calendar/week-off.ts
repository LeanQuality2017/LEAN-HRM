export interface WeekdayOption {
  readonly value: number
  readonly label: string
  readonly shortLabel: string
}

export const WEEKDAY_OPTIONS: readonly WeekdayOption[] = [
  { value: 0, label: 'Sunday', shortLabel: 'Sun' },
  { value: 1, label: 'Monday', shortLabel: 'Mon' },
  { value: 2, label: 'Tuesday', shortLabel: 'Tue' },
  { value: 3, label: 'Wednesday', shortLabel: 'Wed' },
  { value: 4, label: 'Thursday', shortLabel: 'Thu' },
  { value: 5, label: 'Friday', shortLabel: 'Fri' },
  { value: 6, label: 'Saturday', shortLabel: 'Sat' },
] as const

export const DEFAULT_WEEKLY_OFF_DAYS = [0] as const

export const COMPANY_WEEK_OFF_POLICY = {
  LQS: [0],
  LKE: [0],
  YBW: [0],
} as const

const WEEKDAY_LABEL_MAP = new Map<number, string>(
  WEEKDAY_OPTIONS.map((option) => [option.value, option.label])
)

/**
 * Normalizes weekday indices into a sorted, deduplicated list of integers 0..6.
 * Falls back to Sunday ([0]) when input is null, undefined, or contains no valid days.
 */
export function normalizeWeeklyOffDays(days: readonly number[] | null | undefined): number[] {
  if (!days || days.length === 0) {
    return [...DEFAULT_WEEKLY_OFF_DAYS]
  }
  const unique = new Set<number>()
  for (const day of days) {
    if (Number.isInteger(day) && day >= 0 && day <= 6) {
      unique.add(day)
    }
  }
  if (unique.size === 0) {
    return [...DEFAULT_WEEKLY_OFF_DAYS]
  }
  return Array.from(unique).sort((a, b) => a - b)
}

/**
 * Formats normalized weekly off days into a human-readable comma-separated string.
 */
export function formatWeeklyOffDays(days: readonly number[] | null | undefined): string {
  return normalizeWeeklyOffDays(days)
    .map((day) => WEEKDAY_LABEL_MAP.get(day) ?? String(day))
    .join(', ')
}

/**
 * Returns the number of standard working days per week after subtracting weekly off days.
 */
export function workingDaysPerWeek(days: readonly number[] | null | undefined): number {
  return 7 - normalizeWeeklyOffDays(days).length
}
