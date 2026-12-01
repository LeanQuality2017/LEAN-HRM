/**
 * Pure date formatting helpers for holidays in Asia/Kolkata.
 */

const KOLKATA_TZ = 'Asia/Kolkata'

const dateFormatter = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: KOLKATA_TZ,
})

const dayFormatter = new Intl.DateTimeFormat('en-IN', {
  weekday: 'long',
  timeZone: KOLKATA_TZ,
})

const inputDateFormatter = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: KOLKATA_TZ,
})

export function formatHolidayDate(date: Date): string {
  return dateFormatter.format(date)
}

export function formatHolidayDay(date: Date): string {
  return dayFormatter.format(date)
}

export function toHolidayDateInput(date: Date): string {
  return inputDateFormatter.format(date)
}
