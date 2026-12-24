/**
 * Pure personalized display-name resolution (SA-04.1).
 *
 * Priority:
 *   1. Preferred Name
 *   2. Registered First Name
 *   3. First meaningful part of the account full name
 *   4. Safely formatted email prefix (split only on explicit separators)
 *   5. Neutral fallback
 *
 * Official/registered full names are never overwritten; callers use this only
 * for greetings, account chrome, onboarding, tutorial intros, and personal
 * notifications.
 */

export const NEUTRAL_DISPLAY_NAME = 'User'

export interface DisplayNameSource {
  preferredName?: string | null
  firstName?: string | null
  name?: string | null
  email?: string | null
}

function cleanText(value: string | null | undefined): string {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Capitalizes all-lowercase names word-by-word (including hyphen/apostrophe
 * segments). Mixed-case or intentionally capitalized names are preserved.
 * Uncased scripts (for example Tamil) pass through unchanged.
 */
export function normalizeNameCase(value: string): string {
  const cleaned = cleanText(value)
  if (!cleaned) return ''
  if (!/\p{Ll}/u.test(cleaned) || /\p{Lu}/u.test(cleaned)) return cleaned
  return cleaned.replace(
    /(^|[\s\-'\u2019])(\p{Ll})/gu,
    (_match, prefix: string, letter: string) => `${prefix}${letter.toUpperCase()}`
  )
}

function hasLetter(value: string): boolean {
  return /\p{L}/u.test(value)
}

function firstMeaningfulPart(fullName: string): string {
  for (const token of fullName.split(' ')) {
    if (hasLetter(token)) return token
  }
  return ''
}

function formatEmailPrefix(email: string): string {
  const atIndex = email.indexOf('@')
  const localRaw = atIndex >= 0 ? email.slice(0, atIndex) : email
  const local = localRaw.split('+')[0] ?? ''
  if (!local) return ''
  const parts = local
    .split(/[._-]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && hasLetter(part))
  if (parts.length === 0) return ''
  return parts.map((part) => normalizeNameCase(part)).join(' ')
}

export function resolveDisplayName(source: DisplayNameSource): string {
  const preferred = normalizeNameCase(source.preferredName ?? '')
  if (hasLetter(preferred)) return preferred

  const first = normalizeNameCase(source.firstName ?? '')
  if (hasLetter(first)) return first

  const fullName = cleanText(source.name ?? '')
  const firstPart = firstMeaningfulPart(fullName)
  if (firstPart) {
    const normalized = normalizeNameCase(firstPart)
    if (hasLetter(normalized)) return normalized
  }

  const emailPrefix = formatEmailPrefix(cleanText(source.email ?? ''))
  if (hasLetter(emailPrefix)) return emailPrefix

  return NEUTRAL_DISPLAY_NAME
}
