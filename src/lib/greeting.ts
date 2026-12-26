import { DEFAULT_TIMEZONE, toZonedParts } from '@/lib/shared/timezone'

export type TimeZoneGreeting =
  | 'Good Morning'
  | 'Good Afternoon'
  | 'Good Evening'
  | 'Welcome back'

/**
 * Pure timezone-aware greeting based on the company-local hour.
 *   05:00–11:59 Good Morning
 *   12:00–16:59 Good Afternoon
 *   17:00–20:59 Good Evening
 *   otherwise   Welcome back
 *
 * Invalid or missing timezones fall back to DEFAULT_TIMEZONE (Asia/Kolkata).
 */
export function getTimeZoneGreeting(
  timeZone?: string | null,
  now: Date = new Date()
): TimeZoneGreeting {
  const instant = now.toISOString()
  const candidate = typeof timeZone === 'string' ? timeZone.trim() : ''
  let hour: number
  try {
    hour = toZonedParts(instant, candidate || DEFAULT_TIMEZONE).hour
  } catch {
    hour = toZonedParts(instant, DEFAULT_TIMEZONE).hour
  }

  if (hour >= 5 && hour < 12) return 'Good Morning'
  if (hour >= 12 && hour < 17) return 'Good Afternoon'
  if (hour >= 17 && hour < 21) return 'Good Evening'
  return 'Welcome back'
}

export function formatGreetingLine(
  greeting: TimeZoneGreeting,
  displayName: string
): string {
  return `${greeting}, ${displayName}`
}
