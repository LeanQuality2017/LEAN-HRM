export interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

export const DEFAULT_TIMEZONE = 'Asia/Kolkata'

/**
 * Extracts zoned calendar and time parts from a UTC instant in the given IANA timeZone.
 * Deterministic, pure, no third-party libraries.
 */
export function toZonedParts(utcInstant: string, timeZone: string): ZonedParts {
  const d = new Date(utcInstant)
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  })
  const parts = formatter.formatToParts(d)

  let year = 0
  let month = 0
  let day = 0
  let hour = 0
  let minute = 0

  for (const part of parts) {
    if (part.type === 'year') year = parseInt(part.value, 10)
    else if (part.type === 'month') month = parseInt(part.value, 10)
    else if (part.type === 'day') day = parseInt(part.value, 10)
    else if (part.type === 'hour') hour = parseInt(part.value, 10)
    else if (part.type === 'minute') minute = parseInt(part.value, 10)
  }

  return { year, month, day, hour, minute }
}

/**
 * Returns the date key "YYYY-MM-DD" for a UTC instant in the target timeZone (defaults to Asia/Kolkata).
 */
export function zonedDateKey(
  utcInstant: string | Date,
  timeZone: string = DEFAULT_TIMEZONE
): string {
  const str = typeof utcInstant === 'string' ? utcInstant : utcInstant.toISOString()
  const { year, month, day } = toZonedParts(str, timeZone)
  const mm = String(month).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  return `${year}-${mm}-${dd}`
}

/**
 * Returns a UTC Midnight Date representing the start of the zoned day for DB storage/queries.
 */
export function startOfZonedDay(
  instant: string | Date,
  timeZone: string = DEFAULT_TIMEZONE
): Date {
  const dateKey = zonedDateKey(instant, timeZone)
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0))
}

/**
 * Converts local calendar date and time parts in timeZone to a UTC ISO string.
 * Uses an iterative fixed-point projection without external libraries.
 */
export function localToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): string {
  let guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  const desiredLocal = Date.UTC(year, month - 1, day, hour, minute, 0, 0)

  for (let i = 0; i < 4; i++) {
    const zoned = toZonedParts(new Date(guess).toISOString(), timeZone)
    const actualLocal = Date.UTC(
      zoned.year,
      zoned.month - 1,
      zoned.day,
      zoned.hour,
      zoned.minute,
      0,
      0
    )
    const diff = desiredLocal - actualLocal
    if (diff === 0) break
    guess += diff
  }

  return new Date(guess).toISOString()
}

/**
 * Normalizes any Date or ISO/date string into a deterministic YYYY-MM-DD string
 * in the specified IANA timezone (defaults to Asia/Kolkata).
 */
export function normalizeDateKey(
  date: Date | string,
  timeZone: string = DEFAULT_TIMEZONE
): string {
  if (typeof date === 'string') {
    // If already in YYYY-MM-DD format (no time), return directly
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return date
    }
    const iso = date.includes('T') ? date : `${date}T00:00:00.000Z`
    return zonedDateKey(iso, timeZone)
  }
  return zonedDateKey(date.toISOString(), timeZone)
}

/**
 * Converts a YYYY-MM-DD date key into a UTC Midnight Date for DB storage/lookup.
 */
export function dateKeyToUtcDate(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0))
}

/**
 * Returns the UTC calendar date key of a stored date.
 * Holidays and calendar overrides are stored at UTC midnight, so the UTC key is
 * the calendar key of that date (converting through a local timezone would move
 * the date to the previous day).
 */
export function utcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/
const ISO_UTC_MIDNIGHT_RE = /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z$/

/**
 * Resolves a logical business calendar date key ("YYYY-MM-DD") in `timeZone`
 * without shifting UTC-midnight date-only values backward in negative-offset zones.
 *
 * - "YYYY-MM-DD" strings are returned verbatim.
 * - "YYYY-MM-DDT00:00:00(.000)?Z" strings and UTC-midnight Date objects are treated
 *   as canonical stored business dates and keep their UTC calendar day.
 * - Non-midnight instants and explicit non-Z offset strings are projected into `timeZone`.
 */
export function businessDateKey(
  date: Date | string,
  timeZone: string = DEFAULT_TIMEZONE
): string {
  if (typeof date === 'string') {
    if (ISO_DATE_ONLY_RE.test(date)) {
      return date
    }
    if (ISO_UTC_MIDNIGHT_RE.test(date)) {
      return date.slice(0, 10)
    }
    const iso = date.includes('T') ? date : `${date}T00:00:00.000Z`
    return zonedDateKey(iso, timeZone)
  }
  if (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  ) {
    return utcDateKey(date)
  }
  return zonedDateKey(date.toISOString(), timeZone)
}
