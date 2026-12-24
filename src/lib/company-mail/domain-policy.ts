import { ApiError } from '@/lib/api-auth'

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * Normalizes a single configured domain string for exact comparison.
 * Rejects wildcards, protocols, ports, paths, whitespace, leading/trailing dots,
 * and malformed hostname labels. Returns null when invalid.
 */
export function normalizeAllowedDomain(raw: string): string | null {
  let value = raw.trim().toLowerCase()
  if (!value) return null
  if (value.startsWith('@')) value = value.slice(1).trim()
  if (
    !value ||
    value.includes('*') ||
    value.includes('://') ||
    value.includes('/') ||
    value.includes('\\') ||
    value.includes(':') ||
    value.includes(' ') ||
    value.includes('@') ||
    value.startsWith('.') ||
    value.endsWith('.') ||
    value.includes('..')
  ) {
    return null
  }
  const labels = value.split('.')
  if (labels.length < 2) return null
  if (!labels.every((label) => DOMAIN_LABEL_RE.test(label))) return null
  return value
}

/**
 * Extracts and strictly normalizes the domain part of a verified mailbox email.
 * Returns null if the address is malformed, contains display-name wrappers,
 * whitespace, or multiple '@' characters.
 */
export function extractNormalizedMailboxDomain(rawEmail: string): string | null {
  const email = rawEmail.trim().toLowerCase()
  if (!email || email.includes(' ') || email.includes('<') || email.includes('>')) {
    return null
  }
  const parts = email.split('@')
  if (parts.length !== 2) return null
  const [localPart, domainPart] = parts
  if (!localPart || !domainPart) return null
  return normalizeAllowedDomain(domainPart)
}

function parseDomainList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((entry): entry is string => typeof entry === 'string')
      .map(normalizeAllowedDomain)
      .filter((d): d is string => d !== null)
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,;\s]+/)
      .map(normalizeAllowedDomain)
      .filter((d): d is string => d !== null)
  }
  return []
}

function sanitizeCompanyEnvSuffix(companyCode: string): string {
  return companyCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

/**
 * Reads configured official email domains for a specific company code.
 * Never hardcodes or invents production domains.
 *
 * Configuration sources (highest precedence first):
 * 1. `COMPANY_MAIL_ALLOWED_DOMAINS_<COMPANY_CODE>` — comma-separated domains
 * 2. `COMPANY_MAIL_ALLOWED_DOMAINS` — JSON object mapping company code -> string[] | string
 *
 * Returns a deduplicated list of normalized exact domains. Empty array means
 * unconfigured (callers must fail closed).
 */
export function getAllowedMailDomainsForCompany(
  companyCode: string,
  env: Record<string, string | undefined> = process.env
): string[] {
  const normalizedCode = companyCode.trim().toUpperCase()
  if (!normalizedCode) return []

  const suffix = sanitizeCompanyEnvSuffix(normalizedCode)
  const perCompanyKey = suffix ? `COMPANY_MAIL_ALLOWED_DOMAINS_${suffix}` : ''
  if (perCompanyKey && typeof env[perCompanyKey] === 'string' && env[perCompanyKey]!.trim() !== '') {
    return Array.from(new Set(parseDomainList(env[perCompanyKey])))
  }

  const rawJson = env.COMPANY_MAIL_ALLOWED_DOMAINS?.trim()
  if (!rawJson) return []

  try {
    const parsed = JSON.parse(rawJson) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return []
    }
    const map = parsed as Record<string, unknown>
    for (const [key, value] of Object.entries(map)) {
      if (key.trim().toUpperCase() === normalizedCode) {
        return Array.from(new Set(parseDomainList(value)))
      }
    }
  } catch {
    return []
  }

  return []
}

/**
 * Enforces exact, normalized domain matching for a verified Zoho mailbox address
 * against the target company's configured allowed domains. Fails closed when
 * configuration is missing or malformed.
 */
export function assertMailboxEmailDomainAllowed(
  mailboxEmail: string,
  companyCode: string,
  env: Record<string, string | undefined> = process.env
): { mailboxDomain: string; allowedDomains: string[] } {
  const allowedDomains = getAllowedMailDomainsForCompany(companyCode, env)
  if (allowedDomains.length === 0) {
    throw new ApiError(
      403,
      `Official mail domain policy is not configured for company ${companyCode.trim().toUpperCase() || '(unknown)'}`
    )
  }

  const mailboxDomain = extractNormalizedMailboxDomain(mailboxEmail)
  if (!mailboxDomain) {
    throw new ApiError(403, 'Verified Zoho mailbox email address is invalid')
  }

  if (!allowedDomains.includes(mailboxDomain)) {
    throw new ApiError(
      403,
      `Mailbox domain "${mailboxDomain}" is not approved for company ${companyCode.trim().toUpperCase()}`
    )
  }

  return { mailboxDomain, allowedDomains }
}
