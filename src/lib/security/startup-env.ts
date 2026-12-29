/**
 * Production startup environment and secret validation (OPT03-F08).
 *
 * Pure module — zero database imports and zero runtime dependencies.
 * Never includes secret values in error messages.
 */

import { getMfaEncryptionKey } from '@/lib/security/mfa'
import {
  isIsolatedLocalDemo,
  isValidTrustedProxyMode,
  parseCidrEntry,
} from '@/lib/security/network-access'

export interface StartupEnvIssue {
  key: string
  message: string
}

export interface StartupEnvValidationResult {
  skipped: boolean
  valid: boolean
  issues: StartupEnvIssue[]
}

type EnvLike = Record<string, string | undefined>

const HEX_ONLY_RE = /^[0-9a-fA-F]+$/
const CALENDAR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CANONICAL_B64_32_RE = /^[A-Za-z0-9+/]{43}=$/
const SUPPORTED_ZOHO_REGIONS = new Set(['com', 'in', 'eu', 'com.au', 'jp', 'ca'])
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const PLACEHOLDER_SECRET_PATTERNS = [
  'your-',
  'change-me',
  'changeme',
  'placeholder',
  'ci-only',
  'test-only',
  'demo-only',
  'dev-secret',
  'not-used-for-real',
] as const

const MIN_SECRET_LENGTH = 32
const MIN_HEX_SECRET_LENGTH = 64
const MIN_DISTINCT_SECRET_CHARS = 8
const MIN_DISTINCT_KEY_BYTES = 4

export function shouldValidateProductionStartupEnv(env: EnvLike = process.env): boolean {
  if (env.NODE_ENV !== 'production') return false
  if (env.NEXT_PHASE === 'phase-production-build') return false
  if (isIsolatedLocalDemo(env)) return false
  return true
}

function validateSecretStrength(
  key: string,
  raw: string | undefined,
  options: { required: boolean }
): StartupEnvIssue | null {
  const value = raw?.trim() ?? ''
  if (!value) {
    return options.required ? { key, message: `${key} is required in production.` } : null
  }
  if (/\s/.test(value)) {
    return { key, message: `${key} must not contain whitespace.` }
  }
  const lower = value.toLowerCase()
  if (PLACEHOLDER_SECRET_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return { key, message: `${key} must not use a placeholder, test, demo, or CI secret value.` }
  }
  if (HEX_ONLY_RE.test(value)) {
    if (value.length < MIN_HEX_SECRET_LENGTH) {
      return {
        key,
        message: `${key} hex secrets must be at least ${MIN_HEX_SECRET_LENGTH} characters (256 bits).`,
      }
    }
  } else if (value.length < MIN_SECRET_LENGTH) {
    return {
      key,
      message: `${key} must be at least ${MIN_SECRET_LENGTH} characters (64 hex chars recommended).`,
    }
  }
  if (new Set(value).size < MIN_DISTINCT_SECRET_CHARS) {
    return {
      key,
      message: `${key} has insufficient character diversity; use a cryptographically random value.`,
    }
  }
  return null
}

function isValidCalendarDate(day: string): boolean {
  if (!CALENDAR_DATE_RE.test(day)) return false
  const ts = Date.parse(day)
  if (!Number.isFinite(ts)) return false
  return new Date(ts).toISOString().slice(0, 10) === day
}

/**
 * Validates required and configured production secrets and security settings.
 * Returns structured issues containing variable names and reasons only (never values).
 */
export function validateProductionStartupEnv(
  env: EnvLike = process.env
): StartupEnvValidationResult {
  if (!shouldValidateProductionStartupEnv(env)) {
    return { skipped: true, valid: true, issues: [] }
  }

  const issues: StartupEnvIssue[] = []

  // APP_ENV: forbid local-demo (non-loopback/HTTPS), development, or test under NODE_ENV=production.
  const appEnv = env.APP_ENV?.trim().toLowerCase() ?? ''
  if (appEnv === 'local-demo') {
    issues.push({
      key: 'APP_ENV',
      message: 'APP_ENV=local-demo is not permitted outside isolated loopback HTTP local-demo runs.',
    })
  } else if (appEnv === 'development' || appEnv === 'test') {
    issues.push({
      key: 'APP_ENV',
      message: 'APP_ENV must not be set to "development" or "test" when NODE_ENV=production.',
    })
  }

  // NEXTAUTH_URL: canonical HTTPS origin without embedded credentials.
  const nextAuthUrlRaw = env.NEXTAUTH_URL?.trim() ?? ''
  if (!nextAuthUrlRaw) {
    issues.push({
      key: 'NEXTAUTH_URL',
      message: 'NEXTAUTH_URL is required and must be a canonical https:// origin in production.',
    })
  } else {
    try {
      const parsed = new URL(nextAuthUrlRaw)
      if (parsed.protocol !== 'https:' || !parsed.hostname) {
        issues.push({
          key: 'NEXTAUTH_URL',
          message: 'NEXTAUTH_URL must be a canonical https:// URL in production.',
        })
      } else if (parsed.username || parsed.password) {
        issues.push({
          key: 'NEXTAUTH_URL',
          message: 'NEXTAUTH_URL must not contain embedded credentials.',
        })
      }
    } catch {
      issues.push({
        key: 'NEXTAUTH_URL',
        message: 'NEXTAUTH_URL must be a valid https:// URL in production.',
      })
    }
  }

  // NEXTAUTH_SECRET: required high-entropy JWT signing secret.
  const nextAuthSecret = env.NEXTAUTH_SECRET?.trim() ?? ''
  const nextAuthSecretIssue = validateSecretStrength('NEXTAUTH_SECRET', nextAuthSecret, {
    required: true,
  })
  if (nextAuthSecretIssue) {
    issues.push(nextAuthSecretIssue)
  }

  // MFA_ENCRYPTION_KEY: required 32-byte key (64 hex chars or canonical base64), distinct from NEXTAUTH_SECRET.
  const mfaKeyRaw = env.MFA_ENCRYPTION_KEY?.trim() ?? ''
  if (!mfaKeyRaw) {
    issues.push({
      key: 'MFA_ENCRYPTION_KEY',
      message: 'MFA_ENCRYPTION_KEY is required (64 hex chars or canonical 32-byte base64).',
    })
  } else {
    try {
      const decoded = getMfaEncryptionKey(env)
      if (new Set(decoded).size < MIN_DISTINCT_KEY_BYTES) {
        issues.push({
          key: 'MFA_ENCRYPTION_KEY',
          message: 'MFA_ENCRYPTION_KEY has insufficient entropy; use 32 cryptographically random bytes.',
        })
      } else if (nextAuthSecret && mfaKeyRaw === nextAuthSecret) {
        issues.push({
          key: 'MFA_ENCRYPTION_KEY',
          message: 'MFA_ENCRYPTION_KEY must be distinct from NEXTAUTH_SECRET.',
        })
      }
    } catch (err) {
      issues.push({
        key: 'MFA_ENCRYPTION_KEY',
        message:
          err instanceof Error
            ? err.message
            : 'MFA_ENCRYPTION_KEY must be 32 bytes (64 hex chars or canonical base64).',
      })
    }
  }

  // NETWORK_ACCESS_POLICY: optional in production; if set, only ENFORCE is permitted.
  const rawNetworkPolicy = env.NETWORK_ACCESS_POLICY?.trim().toUpperCase() ?? ''
  if (rawNetworkPolicy && rawNetworkPolicy !== 'ENFORCE') {
    issues.push({
      key: 'NETWORK_ACCESS_POLICY',
      message: 'NETWORK_ACCESS_POLICY must be ENFORCE or unset in production (DISABLED is forbidden).',
    })
  }

  // TRUSTED_PROXY_MODE: must be explicitly configured and match reverse proxy header contract.
  const rawProxyMode = env.TRUSTED_PROXY_MODE?.trim().toUpperCase() ?? ''
  if (!rawProxyMode) {
    issues.push({
      key: 'TRUSTED_PROXY_MODE',
      message: 'TRUSTED_PROXY_MODE must be explicitly configured in production (e.g. X_REAL_IP).',
    })
  } else if (!isValidTrustedProxyMode(rawProxyMode)) {
    issues.push({
      key: 'TRUSTED_PROXY_MODE',
      message:
        'TRUSTED_PROXY_MODE must be one of DIRECT, X_REAL_IP, X_FORWARDED_FOR_FIRST, X_FORWARDED_FOR_LAST, CF_CONNECTING_IP.',
    })
  }

  // OFFICE_ALLOWED_CIDRS: required non-empty valid IP/CIDR list; reject wildcard /0 entries.
  const rawCidrs = env.OFFICE_ALLOWED_CIDRS?.trim() ?? ''
  if (!rawCidrs) {
    issues.push({
      key: 'OFFICE_ALLOWED_CIDRS',
      message: 'OFFICE_ALLOWED_CIDRS is required in production.',
    })
  } else {
    const entries = rawCidrs.split(',').map((s) => s.trim()).filter(Boolean)
    if (entries.length === 0) {
      issues.push({
        key: 'OFFICE_ALLOWED_CIDRS',
        message: 'OFFICE_ALLOWED_CIDRS must contain at least one valid IP or CIDR range.',
      })
    } else {
      for (const entry of entries) {
        try {
          const parsed = parseCidrEntry(entry)
          if (parsed.prefixLength === 0) {
            issues.push({
              key: 'OFFICE_ALLOWED_CIDRS',
              message: 'OFFICE_ALLOWED_CIDRS must not contain wildcard /0 entries.',
            })
            break
          }
        } catch {
          issues.push({
            key: 'OFFICE_ALLOWED_CIDRS',
            message: 'OFFICE_ALLOWED_CIDRS contains a malformed IP or CIDR entry.',
          })
          break
        }
      }
    }
  }

  // SALARY_JOB_SECRET & SALARY_NOTIFICATIONS_FROM: optional integration.
  // Removing SALARY_JOB_SECRET cleanly disables delivery (HTTP 503); validate format when set.
  const salaryJobSecret = env.SALARY_JOB_SECRET?.trim() ?? ''
  if (salaryJobSecret) {
    const salaryIssue = validateSecretStrength('SALARY_JOB_SECRET', salaryJobSecret, {
      required: false,
    })
    if (salaryIssue) {
      issues.push(salaryIssue)
    } else if (
      (nextAuthSecret && salaryJobSecret === nextAuthSecret) ||
      (mfaKeyRaw && salaryJobSecret === mfaKeyRaw)
    ) {
      issues.push({
        key: 'SALARY_JOB_SECRET',
        message: 'SALARY_JOB_SECRET must be distinct from NEXTAUTH_SECRET and MFA_ENCRYPTION_KEY.',
      })
    }
  }

  const salaryFrom = env.SALARY_NOTIFICATIONS_FROM?.trim() ?? ''
  if (salaryFrom && !isValidCalendarDate(salaryFrom)) {
    issues.push({
      key: 'SALARY_NOTIFICATIONS_FROM',
      message: 'SALARY_NOTIFICATIONS_FROM must be a valid YYYY-MM-DD calendar date.',
    })
  }

  // SUPER_ADMIN_* bootstrap variables: CLI-only; initial password must not linger in runtime env.
  if (env.SUPER_ADMIN_INITIAL_PASSWORD !== undefined && env.SUPER_ADMIN_INITIAL_PASSWORD !== '') {
    issues.push({
      key: 'SUPER_ADMIN_INITIAL_PASSWORD',
      message:
        'SUPER_ADMIN_INITIAL_PASSWORD is for the one-shot bootstrap CLI only and must not be set in the running production server.',
    })
  }
  const superAdminEmail = env.SUPER_ADMIN_EMAIL?.trim() ?? ''
  if (superAdminEmail && !EMAIL_RE.test(superAdminEmail)) {
    issues.push({
      key: 'SUPER_ADMIN_EMAIL',
      message: 'SUPER_ADMIN_EMAIL must be a valid email address when set (CLI bootstrap only).',
    })
  }

  // ENABLE_COMPANY_MAIL: optional; validate Zoho OAuth, key, and domain policy only when explicitly enabled.
  if (env.ENABLE_COMPANY_MAIL?.trim().toLowerCase() === 'true') {
    issues.push(...validateCompanyMailStartupEnv(env, nextAuthSecret, mfaKeyRaw))
  }

  return {
    skipped: false,
    valid: issues.length === 0,
    issues,
  }
}

function isValidExactDomain(raw: string): boolean {
  let value = raw.trim().toLowerCase()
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
    return false
  }
  const labels = value.split('.')
  return labels.length >= 2 && labels.every((label) => DOMAIN_LABEL_RE.test(label))
}

function hasValidCompanyMailDomainPolicy(env: EnvLike): boolean {
  let validCount = 0
  for (const [key, val] of Object.entries(env)) {
    if (!key.startsWith('COMPANY_MAIL_ALLOWED_DOMAINS_')) continue
    if (typeof val !== 'string' || val.trim() === '') continue
    const domains = val.split(/[,;\s]+/).filter(Boolean)
    if (domains.length === 0 || !domains.every(isValidExactDomain)) {
      return false
    }
    validCount += domains.length
  }

  const rawJson = env.COMPANY_MAIL_ALLOWED_DOMAINS?.trim() ?? ''
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return false
      }
      for (const value of Object.values(parsed as Record<string, unknown>)) {
        const list = Array.isArray(value)
          ? value
          : typeof value === 'string'
            ? value.split(/[,;\s]+/).filter(Boolean)
            : null
        if (!list || list.length === 0) return false
        for (const entry of list) {
          if (typeof entry !== 'string' || !isValidExactDomain(entry)) return false
          validCount += 1
        }
      }
    } catch {
      return false
    }
  }

  return validCount > 0
}

function validateCompanyMailStartupEnv(
  env: EnvLike,
  nextAuthSecret: string,
  mfaKeyRaw: string
): StartupEnvIssue[] {
  const issues: StartupEnvIssue[] = []
  const rawRegion = env.ZOHO_REGION?.trim().toLowerCase() ?? ''
  if (rawRegion && !SUPPORTED_ZOHO_REGIONS.has(rawRegion)) {
    issues.push({
      key: 'ZOHO_REGION',
      message: 'ZOHO_REGION must be one of com, in, eu, com.au, jp, ca.',
    })
  }

  for (const key of ['ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET'] as const) {
    const value = env[key]?.trim() ?? ''
    if (!value) {
      issues.push({ key, message: `${key} is required when ENABLE_COMPANY_MAIL=true in production.` })
    } else if (/\s/.test(value)) {
      issues.push({ key, message: `${key} must not contain whitespace.` })
    } else {
      const lower = value.toLowerCase()
      if (PLACEHOLDER_SECRET_PATTERNS.some((pattern) => lower.includes(pattern))) {
        issues.push({ key, message: `${key} must not use a placeholder, test, demo, or CI value.` })
      }
    }
  }

  const redirectRaw = env.ZOHO_REDIRECT_URI?.trim() ?? ''
  if (redirectRaw) {
    try {
      const parsed = new URL(redirectRaw)
      if (
        parsed.protocol !== 'https:' ||
        !parsed.hostname ||
        parsed.username ||
        parsed.password ||
        parsed.pathname !== '/api/company-mail/callback'
      ) {
        issues.push({
          key: 'ZOHO_REDIRECT_URI',
          message: 'ZOHO_REDIRECT_URI must be an https:// URL ending in /api/company-mail/callback without credentials.',
        })
      }
    } catch {
      issues.push({
        key: 'ZOHO_REDIRECT_URI',
        message: 'ZOHO_REDIRECT_URI must be a valid https:// URL.',
      })
    }
  }

  const mailKeyRaw = env.COMPANY_MAIL_ENCRYPTION_KEY?.trim() ?? ''
  if (!mailKeyRaw) {
    issues.push({
      key: 'COMPANY_MAIL_ENCRYPTION_KEY',
      message: 'COMPANY_MAIL_ENCRYPTION_KEY is required when ENABLE_COMPANY_MAIL=true in production.',
    })
  } else {
    let decoded: Buffer | null = null
    if (HEX_ONLY_RE.test(mailKeyRaw) && mailKeyRaw.length === 64) {
      decoded = Buffer.from(mailKeyRaw, 'hex')
    } else if (CANONICAL_B64_32_RE.test(mailKeyRaw)) {
      const candidate = Buffer.from(mailKeyRaw, 'base64')
      if (candidate.length === 32 && candidate.toString('base64') === mailKeyRaw) {
        decoded = candidate
      }
    }
    if (!decoded) {
      issues.push({
        key: 'COMPANY_MAIL_ENCRYPTION_KEY',
        message: 'COMPANY_MAIL_ENCRYPTION_KEY must be 32 bytes (64 hex chars or canonical base64).',
      })
    } else if (new Set(decoded).size < MIN_DISTINCT_KEY_BYTES) {
      issues.push({
        key: 'COMPANY_MAIL_ENCRYPTION_KEY',
        message: 'COMPANY_MAIL_ENCRYPTION_KEY has insufficient entropy; use 32 cryptographically random bytes.',
      })
    } else if (
      (nextAuthSecret && mailKeyRaw === nextAuthSecret) ||
      (mfaKeyRaw && mailKeyRaw === mfaKeyRaw)
    ) {
      issues.push({
        key: 'COMPANY_MAIL_ENCRYPTION_KEY',
        message: 'COMPANY_MAIL_ENCRYPTION_KEY must be distinct from NEXTAUTH_SECRET and MFA_ENCRYPTION_KEY.',
      })
    }
  }

  if (!hasValidCompanyMailDomainPolicy(env)) {
    issues.push({
      key: 'COMPANY_MAIL_ALLOWED_DOMAINS',
      message: 'Valid COMPANY_MAIL_ALLOWED_DOMAINS (or COMPANY_MAIL_ALLOWED_DOMAINS_<CODE>) exact domain policy is required when ENABLE_COMPANY_MAIL=true.',
    })
  }

  return issues
}

const STARTUP_INVALID_KEY = '__unihrStartupConfigInvalid'

function setStartupConfigInvalid(invalid: boolean): void {
  const state = globalThis as Record<string, unknown>
  if (invalid) {
    state[STARTUP_INVALID_KEY] = true
  } else {
    delete state[STARTUP_INVALID_KEY]
  }
}

export function isProductionStartupEnvInvalid(): boolean {
  return (globalThis as Record<string, unknown>)[STARTUP_INVALID_KEY] === true
}

/**
 * Throws a concise error listing all invalid production startup configuration items
 * (without ever printing secret values). Called from src/instrumentation.ts on Node.js startup.
 * Marks globalThis so /api/health fails closed with HTTP 503 even when the framework
 * catches register() errors and keeps the listener alive.
 */
export function assertValidProductionStartupEnv(env: EnvLike = process.env): void {
  const result = validateProductionStartupEnv(env)
  if (result.skipped || result.valid) {
    setStartupConfigInvalid(false)
    return
  }

  setStartupConfigInvalid(true)
  const summary = result.issues.map((issue) => `- ${issue.key}: ${issue.message}`).join('\n')
  throw new Error(`Invalid production startup configuration:\n${summary}`)
}
