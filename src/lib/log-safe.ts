const PRISMA_TRUNCATE_LEN = 200
const TRUNCATED_SUFFIX = '...<truncated>'

const MULTI_TOKEN_PII_KEY_PATTERN = [
  'aadhaar(?:[-_]?(?:no|num|number))?',
  'emergency[-_]?phone',
  'account[-_]?number',
  'bank[-_]?account',
].join('|')

const SECRET_AND_PII_KEY_PATTERN = [
  'password',
  'passwd',
  'passphrase',
  'secret',
  'token',
  'x[-_]?api[-_]?key',
  'api[-_]?key',
  'biometric[-_]?key',
  'private[-_]?key',
  'encryption[-_]?key',
  'signing[-_]?key',
  'recovery[-_]?code',
  'session[-_]?id',
  'credentials?',
  'totp',
  'otp',
  'mpin',
  'passport(?:[-_]?(?:no|num|number))?',
  'ifsc(?:[-_]?code)?',
  'cvv',
  'cheque[-_]?(?:no|number)',
  'payment[-_]?(?:reference|ref)',
  MULTI_TOKEN_PII_KEY_PATTERN,
].join('|')

const DOB_KEY_PATTERN = 'date[-_]?of[-_]?birth|dob'

const SAFE_ID_KEY_PATTERN = [
  'company[-_]?id',
  'employee[-_]?id',
  'user[-_]?id',
  'student[-_]?id',
  'account\\.id',
  'mail[-_]?account[-_]?id',
  'request[-_]?id',
  'entity[-_]?id',
  'row',
  'id',
  'count',
  'status',
  'code',
].join('|')

const UUID_RE = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g
const ISO_DATETIME_RE = /\b\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g
const SAFE_LABELED_ID_RE = new RegExp(
  `(?<![A-Za-z0-9_.-])(${SAFE_ID_KEY_PATTERN})(["']?[\\s=:]+["']?)\\d+(?=\\b|["'])`,
  'gi'
)

const CARD_RE = /(?<!\d)\d{4}[\s-]\d{4}[\s-]\d{4}[\s-]\d{4}(?!\d)/g
const AADHAAR_SPACED_RE = /(?<![\da-fA-F-])\d{4}[\s-]\d{4}[\s-]\d{4}(?![\da-fA-F-])/g
const PHONE_IN_RE = /(?:\+?91[\s-]?(?:\(0\)\s?)?|\b)\d{5}[\s-]?\d{5}\b/g
const PHONE_PAREN_RE = /(?:\+\d{1,3}[\s.-]?)?\(\d{2,5}\)[\s.-]?\d{3,5}[\s.-]?\d{3,5}\b/g
const PHONE_GROUPED_RE = /(?:\+\d{1,3}[\s.-]?)?\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/g
const PHONE_E164_RE = /\+\d{1,3}(?:[\s.-]\d{2,5}){2,4}\b|\+\d{7,15}\b/g
const PAN_RE = /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/g
const IFSC_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g
const CURRENCY_AMOUNT_RE =
  /(?:\b(?:Rs\.?|INR)|₹|€|£)\s*\d+(?:,\d{2,3})*(?:\.\d{1,2})?\b|\$\s*(?:\d{2,}(?:,\d{2,3})*|\d{1,3}(?:,\d{2,3})+)(?:\.\d{1,2})?\b/gi
const COMMA_AMOUNT_RE = /\b\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?\b/g
const LABELED_SALARY_RE =
  /\b(baseSalary|grossSalary|netSalary|netPay|salary|ctc|stipend|bonus)(["']?[\s=:]+["']?)\d{5}(?=\.\d+|["']|\b)/gi
const LONG_NUMBER_RE = /\b\d{6,}\b/g

const QUOTED_COOKIE_KV_RE = new RegExp(
  `(["'])([A-Za-z0-9_.-]*(?:set[-_]?cookie|cookie))\\1(\\s*:\\s*)(["'])(?:\\\\.|(?!\\4)[^\\\\])*\\4`,
  'gi'
)
const COOKIE_HEADER_RE = /\b(set[-_]?cookie|cookie)\s*:\s*[^\r\n]+/gi
const COOKIE_PARAM_RE = /\b(set[-_]?cookie|cookie)\s*=\s*[^\s,;&"']+/gi

const QUOTED_AUTH_KV_RE = new RegExp(
  `(["'])([A-Za-z0-9_.-]*(?:proxy[-_]?)?authorization)\\1(\\s*:\\s*)(["'])(?:\\\\.|(?!\\4)[^\\\\])*\\4`,
  'gi'
)
const AUTH_HEADER_VALUE_SRC = `(?:"[^"\\r\\n\\\\]*(?:\\\\.[^"\\r\\n\\\\]*)*(?:"|$)|'[^'\\r\\n\\\\]*(?:\\\\.[^'\\r\\n\\\\]*)*(?:'|$)|[^\\s,;&"']+)`
const AUTH_HEADER_RE = new RegExp(
  `\\b((?:proxy[-_]?)?authorization)\\s*[=:]\\s*(?:(?:Bearer|Basic|Zoho-oauthtoken|Digest|Token)\\s+)?${AUTH_HEADER_VALUE_SRC}`,
  'gi'
)

const STANDALONE_AUTH_SCHEME_RE =
  /\b(Bearer|Zoho-oauthtoken)\s+(?:"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|[^\s"',;}\]]+)/gi
const STANDALONE_BASIC_AUTH_RE =
  /\b([Bb]asic)\s+(["']?)(?=[A-Za-z0-9+/=]{4,}\2(?=$|[\s"',;}\]&]))(?:[A-Za-z0-9+/=]*[0-9+/=][A-Za-z0-9+/=]*|[A-Za-z0-9+/=]*[a-z][A-Z][A-Za-z0-9+/=]*)\2(?=$|[\s"',;}\]&])/g

const QUOTED_ADDRESS_KV_RE =
  /(["'])([A-Za-z0-9_.-]*(?:address|guardian[-_]?name|date[-_]?of[-_]?birth|dob))\1(\s*:\s*)(["'])(?:\\.|(?!\4)[^\\])*\4/gi
const ADDRESS_KV_RE =
  /\b(address)\s*[=:]\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^;\r\n&]+)/gi
const GUARDIAN_KV_RE =
  /\b(guardian[-_]?name)\s*[=:]\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^,;\r\n&]+)/gi
const DOB_KV_RE = new RegExp(
  `\\b(${DOB_KEY_PATTERN})\\s*[=:]\\s*(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\\d{1,2}[\\s/-][A-Za-z]{3,9}[\\s/-]\\d{2,4}|[^\\s,;&"']+)`,
  'gi'
)

const QUOTED_SECRET_STRING_RE = new RegExp(
  `(["'])([A-Za-z0-9_.-]*(?:${SECRET_AND_PII_KEY_PATTERN}))\\1(\\s*:\\s*)(["'])(?:\\\\.|(?!\\4)[^\\\\])*\\4`,
  'gi'
)
const QUOTED_SECRET_BARE_RE = new RegExp(
  `(["'])([A-Za-z0-9_.-]*(?:${SECRET_AND_PII_KEY_PATTERN}|${DOB_KEY_PATTERN}))\\1(\\s*:\\s*)(?!["'<])[^\\s,;}\\]"']+`,
  'gi'
)
const UNQUOTED_MULTI_TOKEN_PII_RE = new RegExp(
  `(${MULTI_TOKEN_PII_KEY_PATTERN})\\s*[=:]\\s*(?:"[^"\\\\]*(?:\\\\.[^"\\\\]*)*"|'[^'\\\\]*(?:\\\\.[^'\\\\]*)*'|(?:\\+\\d{1,3}[\\s.-]?)?\\(\\d{2,5}\\)[\\s.-]?\\d{3,5}[\\s.-]?\\d{3,5}|(?:\\+\\d{1,3}[\\s.-]?)?\\d{2,5}(?:[\\s.-]\\d{2,5}){1,3}|[^\\s,;&"']+)`,
  'gi'
)
const UNQUOTED_SECRET_KV_RE = new RegExp(
  `(${SECRET_AND_PII_KEY_PATTERN})\\s*[=:]\\s*(?:"[^"\\\\]*(?:\\\\.[^"\\\\]*)*"|'[^'\\\\]*(?:\\\\.[^'\\\\]*)*'|[^\\s,;&"']+)`,
  'gi'
)

const PRISMA_INVALID_RE = /Invalid\s+`(?:db|tx|prisma)\./
const PRISMA_INVOCATION_RE = /Invalid\s+`(?:db|tx|prisma)\.[^`]*`(\s+invocation)?/g
const PRISMA_PREFIX_RE = /Invalid\s+`(?:db|tx|prisma)\./g

function isAsciiLetterCode(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isUrlSchemeCharCode(code: number): boolean {
  return isAsciiLetterCode(code) || (code >= 48 && code <= 57) || code === 43 || code === 46 || code === 45
}

function isUrlStopCharCode(code: number): boolean {
  return (
    code === 32 || // space
    code === 9 || // \t
    code === 10 || // \n
    code === 13 || // \r
    code === 12 || // \f
    code === 11 || // \v
    code === 34 || // "
    code === 39 || // '
    code === 96 // `
  )
}

/**
 * Strictly linear-time URL redactor matching /[a-z][a-z0-9+.-]*:\/\/[^\s"'`]+/i
 * semantics without quadratic backtracking on long scheme-like runs lacking '://'.
 */
function redactUrlsLinear(text: string): string {
  if (!text.includes('://')) return text

  let out = ''
  let lastConsumed = 0
  let searchFrom = 0

  while (searchFrom < text.length) {
    const sep = text.indexOf('://', searchFrom)
    if (sep === -1) break

    let left = sep
    while (left > lastConsumed && isUrlSchemeCharCode(text.charCodeAt(left - 1))) {
      left--
    }
    while (left < sep && !isAsciiLetterCode(text.charCodeAt(left))) {
      left++
    }
    if (left === sep) {
      searchFrom = sep + 3
      continue
    }

    let right = sep + 3
    while (right < text.length && !isUrlStopCharCode(text.charCodeAt(right))) {
      right++
    }
    if (right === sep + 3) {
      searchFrom = sep + 3
      continue
    }

    out += text.slice(lastConsumed, left) + '<redacted-url>'
    lastConsumed = right
    searchFrom = right
  }

  return lastConsumed === 0 ? text : out + text.slice(lastConsumed)
}

function isWordCharCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  )
}

function isLocalEmailCharCode(code: number): boolean {
  return isWordCharCode(code) || code === 46 || code === 43 || code === 45 // . + -
}

function isDomainEmailCharCode(code: number): boolean {
  return isWordCharCode(code) || code === 46 || code === 45 // . -
}

/**
 * Strictly linear-time email redactor matching /[\w.+-]+@[\w.-]+\.\w+/
 * semantics without quadratic backtracking on long runs lacking '@'.
 */
function redactEmailsLinear(text: string): string {
  if (!text.includes('@')) return text

  let out = ''
  let lastConsumed = 0
  let searchFrom = 0

  while (searchFrom < text.length) {
    const at = text.indexOf('@', searchFrom)
    if (at === -1) break

    let left = at
    while (left > lastConsumed && isLocalEmailCharCode(text.charCodeAt(left - 1))) {
      left--
    }
    if (left === at) {
      searchFrom = at + 1
      continue
    }

    let right = at + 1
    while (right < text.length && isDomainEmailCharCode(text.charCodeAt(right))) {
      right++
    }

    let domainEnd = -1
    let i = at + 1
    while (i < right) {
      if (
        text.charCodeAt(i) === 46 &&
        i > at + 1 &&
        i + 1 < right &&
        isWordCharCode(text.charCodeAt(i + 1))
      ) {
        let j = i + 1
        while (j < right && isWordCharCode(text.charCodeAt(j))) {
          j++
        }
        domainEnd = j
        i = j
      } else {
        i++
      }
    }

    if (domainEnd === -1) {
      searchFrom = right > at + 1 ? right : at + 1
      continue
    }

    out += text.slice(lastConsumed, left) + '<redacted-email>'
    lastConsumed = domainEnd
    searchFrom = domainEnd
  }

  return lastConsumed === 0 ? text : out + text.slice(lastConsumed)
}

/**
 * Redacts connection strings, emails, auth headers/schemes, secret/PII/banking
 * key-value pairs (including JSON-quoted keys), phone numbers,
 * card/Aadhaar/PAN/IFSC identifiers, currency/long numeric sequences, and
 * Prisma invocation/Argument blocks from log text while preserving UUIDs, ISO
 * timestamps, and non-sensitive labeled numeric diagnostic identifiers.
 */
export function redactSensitiveText(text: string): string {
  let out = redactEmailsLinear(redactUrlsLinear(text))
    .replace(QUOTED_COOKIE_KV_RE, '$1$2$1$3$4<redacted>$4')
    .replace(COOKIE_HEADER_RE, '$1=<redacted>')
    .replace(COOKIE_PARAM_RE, '$1=<redacted>')
    .replace(QUOTED_AUTH_KV_RE, '$1$2$1$3$4<redacted>$4')
    .replace(AUTH_HEADER_RE, '$1=<redacted>')
    .replace(STANDALONE_AUTH_SCHEME_RE, '$1 <redacted>')
    .replace(STANDALONE_BASIC_AUTH_RE, '$1 <redacted>')
    .replace(QUOTED_ADDRESS_KV_RE, '$1$2$1$3$4<redacted>$4')
    .replace(ADDRESS_KV_RE, '$1=<redacted>')
    .replace(GUARDIAN_KV_RE, '$1=<redacted>')
    .replace(DOB_KV_RE, '$1=<redacted>')
    .replace(QUOTED_SECRET_STRING_RE, '$1$2$1$3$4<redacted>$4')
    .replace(QUOTED_SECRET_BARE_RE, '$1$2$1$3<redacted>')
    .replace(UNQUOTED_MULTI_TOKEN_PII_RE, '$1=<redacted>')
    .replace(UNQUOTED_SECRET_KV_RE, '$1=<redacted>')

  let sentinel = '\x01SAFE'
  while (out.includes(sentinel)) {
    sentinel += '_'
  }
  const stash: string[] = []
  const preserve = (match: string): string => {
    const idx = stash.length
    stash.push(match)
    return `${sentinel}${idx}_`
  }

  out = out
    .replace(UUID_RE, preserve)
    .replace(ISO_DATETIME_RE, preserve)
    .replace(SAFE_LABELED_ID_RE, preserve)
    .replace(CARD_RE, '<redacted-card>')
    .replace(AADHAAR_SPACED_RE, '<redacted-aadhaar>')
    .replace(PHONE_IN_RE, '<redacted-phone>')
    .replace(PHONE_PAREN_RE, '<redacted-phone>')
    .replace(PHONE_GROUPED_RE, '<redacted-phone>')
    .replace(PHONE_E164_RE, '<redacted-phone>')
    .replace(PAN_RE, '<redacted-pan>')
    .replace(IFSC_RE, '<redacted-ifsc>')
    .replace(CURRENCY_AMOUNT_RE, '<redacted-amount>')
    .replace(COMMA_AMOUNT_RE, '<redacted-amount>')
    .replace(LABELED_SALARY_RE, '$1$2<redacted-number>')
    .replace(LONG_NUMBER_RE, '<redacted-number>')

  if (stash.length > 0) {
    const restoreRe = new RegExp(`${sentinel}(\\d+)_`, 'g')
    out = out.replace(restoreRe, (_, idxStr: string) => stash[Number(idxStr)] ?? '')
  }

  if (out.includes('Argument') || PRISMA_INVALID_RE.test(out)) {
    out = out
      .replace(PRISMA_INVOCATION_RE, '<redacted-prisma>')
      .replace(PRISMA_PREFIX_RE, '<redacted-prisma>')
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
