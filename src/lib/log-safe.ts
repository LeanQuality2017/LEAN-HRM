const PRISMA_TRUNCATE_LEN = 200
const TRUNCATED_SUFFIX = '...<truncated>'

/**
 * Redacts connection strings, emails, long numeric sequences, secret key-value
 * pairs, and Prisma invocation/Argument blocks from log text.
 */
export function redactSensitiveText(text: string): string {
  let out = text
    .replace(/\b\w+:\/\/[^\s"'`]+/g, '<redacted-url>')
    .replace(/[\w.+-]+@[\w.-]+\.\w+/g, '<redacted-email>')
    .replace(/(?:\+?91[\s-]?|\b)\d{5}[\s-]?\d{5}\b/g, '<redacted-phone>')
    .replace(/\b\d{6,}\b/g, '<redacted-number>')
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '<redacted-pan>')
    .replace(
      /(password|secret|token|api[_-]?key|authorization|biometric[_-]?key)\s*[=:]\s*[^\s,;&]+/gi,
      '$1=<redacted>'
    )

  if (out.includes('Argument') || out.includes('Invalid `db.')) {
    out = out
      .replace(/Invalid\s+`db\.[^`]*`(\s+invocation)?/g, '<redacted-prisma>')
      .replace(/Invalid\s+`db\./g, '<redacted-prisma>')
    if (out.length > PRISMA_TRUNCATE_LEN) {
      out = out.slice(0, PRISMA_TRUNCATE_LEN) + TRUNCATED_SUFFIX
    }
  }

  return out
}

/**
 * Converts an unknown thrown value into a plain, structured object safe for
 * server-side logging without raw Prisma meta, query arguments, or PII.
 */
export function redactErrorForLog(err: unknown): Record<string, unknown> {
  const isProd = process.env.NODE_ENV === 'production'

  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>
    const name = typeof obj.name === 'string' && obj.name.length > 0 ? obj.name : 'Error'
    const rawMessage =
      typeof obj.message === 'string'
        ? obj.message
        : err instanceof Error
          ? err.message
          : String(err)

    const out: Record<string, unknown> = {
      name,
    }

    if (typeof obj.code === 'string' && obj.code.length > 0) {
      out.code = obj.code
    }
    if (typeof obj.status === 'number') {
      out.status = obj.status
    }

    out.message = redactSensitiveText(rawMessage)

    if (!isProd && typeof obj.stack === 'string') {
      out.stack = redactSensitiveText(obj.stack)
    }

    return out
  }

  return {
    name: 'Error',
    message: redactSensitiveText(typeof err === 'string' ? err : String(err)),
  }
}
