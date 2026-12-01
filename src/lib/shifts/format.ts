/**
 * Pure formatting and guard helpers for shift display and actions.
 */

export function isOvernightShift(startTime: string, endTime: string): boolean {
  return endTime <= startTime
}

export function formatMultiplier(value: string | number | { toString(): string }): string {
  const str = String(value).trim()
  if (!str) return '1x'
  const normalized = str.includes('.') ? str.replace(/\.?0+$/, '') : str
  return `${normalized}x`
}

export function canDeleteShift(assignmentCount: number): boolean {
  return assignmentCount <= 0
}

// Today's date in the company timezone, as a YYYY-MM-DD string suitable for
// <input type="date">. Never use toISOString() for this: it is UTC and will
// return the previous day between 00:00 and 05:30 IST.
export function todayInKolkata(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}
