import { isSalarySensitiveAuditKey } from '@/lib/shared/salary-visibility'

const MAX_AUDIT_META_DEPTH = 12

/**
 * Keys that look like sensitive keys but carry non-sensitive business evidence.
 * Booleans are preserved separately so flags such as salaryReductionConfirmed,
 * includesSalary, hasCtc, finalSalaryIncluded and mustChangePassword survive.
 */
const PRESERVED_KEYS = new Set([
  'recoverycodesissued',
  'tokenversion',
  'lopdeductionmode',
  'emergencycontactcount',
  'mustchangepassword',
  'salaryreductionconfirmed',
  'includessalary',
  'hasctc',
  'finalsalaryincluded',
])

const CREDENTIAL_KEY_FRAGMENTS = [
  'password',
  'passwd',
  'passphrase',
  'passcode',
  'secret',
  'token',
  'apikey',
  'privatekey',
  'encryptionkey',
  'signingkey',
  'authorization',
  'cookie',
  'credential',
  'recoverycode',
  'sessionid',
  'biometrickey',
] as const

const CREDENTIAL_EXACT_KEYS = new Set([
  'pin',
  'mpin',
  'otp',
  'otpcode',
  'totpcode',
  'totpsecret',
])

const BANKING_KEY_FRAGMENTS = [
  'bankaccount',
  'accountnumber',
  'accountno',
  'ifsc',
  'micr',
  'iban',
  'swift',
  'routingnumber',
  'sortcode',
  'cardnumber',
  'cardno',
  'cvv',
  'cvc',
  'upiid',
  'paymentreference',
  'paymentmode',
  'paymentnote',
  'paidbyuserid',
  'chequeno',
  'chequenumber',
  'chequebank',
  'bankname',
  'bankbranch',
  'bankdetails',
  'paymentdetails',
  'payoutdetails',
] as const

const PII_KEY_FRAGMENTS = [
  'email',
  'phone',
  'mobile',
  'telephone',
  'whatsapp',
  'contactnumber',
  'contactno',
  'address',
  'dateofbirth',
  'birthdate',
  'birthday',
  'aadhaar',
  'aadhar',
  'passport',
  'drivinglicense',
  'drivinglicence',
  'voterid',
  'socialsecurity',
  'nationalid',
  'pannumber',
  'panno',
  'pancard',
  'pfnumber',
  'pfaccount',
  'esinumber',
  'fathername',
  'mothername',
  'spousename',
  'guardianname',
  'emergencycontactname',
  'emergencyphone',
  'emergencycontactphone',
  'personalemail',
  'workemail',
  'alternateemail',
  'alternatephone',
  'currentaddress',
  'permanentaddress',
  'residentialaddress',
  'postaladdress',
  'pincode',
  'zipcode',
  'postalcode',
] as const

const SALARY_VALUE_SUFFIXES = ['gross', 'net', 'basic', 'netpay', 'netpayable', 'pay'] as const
const SALARY_VALUE_KEYS = new Set(['totaladditions', 'recoverablebalance'])

const SECRET_ASSIGNMENT_PATTERN =
  /\b(password|passwd|secret|token|api[_-]?key|authorization|biometric[_-]?key)\s*[=:]\s*[^\s,;&]+/gi
const EMAIL_PATTERN = /[\w.+-]+@[\w.-]+\.\w+/g
const PAN_PATTERN = /\b[A-Z]{5}\d{4}[A-Z]\b/g
const AADHAAR_PATTERN = /\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/g
const INDIA_PHONE_PATTERN = /(?:\+91[\s-]?)[6-9]\d{4}[\s-]?\d{5}\b/g
const PHONE_PATTERN = /\b[6-9]\d{4}[\s-]?\d{5}\b/g

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function hasFragment(normalizedKey: string, fragments: readonly string[]): boolean {
  return fragments.some((fragment) => normalizedKey.includes(fragment))
}

function isCredentialKey(normalizedKey: string): boolean {
  return (
    CREDENTIAL_EXACT_KEYS.has(normalizedKey) ||
    hasFragment(normalizedKey, CREDENTIAL_KEY_FRAGMENTS)
  )
}

function isBankingKey(normalizedKey: string): boolean {
  return hasFragment(normalizedKey, BANKING_KEY_FRAGMENTS)
}

function isPiiKey(normalizedKey: string): boolean {
  if (hasFragment(normalizedKey, PII_KEY_FRAGMENTS)) return true
  if (normalizedKey === 'dob' || normalizedKey.endsWith('dob')) return true
  if (normalizedKey === 'uan' || normalizedKey.endsWith('uannumber') || normalizedKey.endsWith('uanno')) {
    return true
  }
  if (normalizedKey === 'ssn' || normalizedKey.endsWith('ssn')) return true
  return false
}

function isSalaryValueKey(normalizedKey: string): boolean {
  if (PRESERVED_KEYS.has(normalizedKey)) return false
  if (SALARY_VALUE_KEYS.has(normalizedKey)) return true
  if (isSalarySensitiveAuditKey(normalizedKey)) return true
  return SALARY_VALUE_SUFFIXES.some((suffix) => normalizedKey.endsWith(suffix))
}

function isSensitiveWriteKey(rawKey: string, isFeeAction: boolean): boolean {
  const normalizedKey = normalizeKey(rawKey)
  if (!normalizedKey) return false
  if (PRESERVED_KEYS.has(normalizedKey)) return false
  if (isCredentialKey(normalizedKey)) return true
  if (isBankingKey(normalizedKey)) return true
  if (isPiiKey(normalizedKey)) return true
  if (!isFeeAction && isSalaryValueKey(normalizedKey)) return true
  return false
}

/**
 * Redacts free-text PII/credential patterns without removing numeric business
 * evidence such as invoice numbers or amounts.
 */
export function redactAuditMetaString(value: string): string {
  return value
    .replace(SECRET_ASSIGNMENT_PATTERN, '$1=<redacted>')
    .replace(EMAIL_PATTERN, '<redacted-email>')
    .replace(PAN_PATTERN, '<redacted-pan>')
    .replace(AADHAAR_PATTERN, '<redacted-id>')
    .replace(INDIA_PHONE_PATTERN, '<redacted-phone>')
    .replace(PHONE_PATTERN, '<redacted-phone>')
}

function sanitizeValue(
  value: unknown,
  isFeeAction: boolean,
  seen: Set<object>,
  depth: number
): unknown {
  if (value === null) return null

  const valueType = typeof value
  if (valueType === 'string') return redactAuditMetaString(value as string)
  if (valueType === 'number' || valueType === 'boolean') return value
  if (valueType === 'bigint') return (value as bigint).toString()
  if (valueType === 'undefined' || valueType === 'function' || valueType === 'symbol') {
    return undefined
  }

  if (valueType !== 'object') return String(value)

  const objectValue = value as object
  if (objectValue instanceof Date) return objectValue.toISOString()

  if (seen.has(objectValue)) return '[Circular]'
  if (depth >= MAX_AUDIT_META_DEPTH) return '[Truncated]'

  const toJson = (objectValue as { toJSON?: unknown }).toJSON
  if (typeof toJson === 'function') {
    seen.add(objectValue)
    try {
      let jsonValue: unknown
      try {
        jsonValue = toJson.call(objectValue)
      } catch {
        return '[Unserializable]'
      }
      if (jsonValue === objectValue) return '[Unserializable]'
      return sanitizeValue(jsonValue, isFeeAction, seen, depth + 1)
    } finally {
      seen.delete(objectValue)
    }
  }

  seen.add(objectValue)
  try {
    if (Array.isArray(objectValue)) {
      return objectValue.map((item) => {
        const sanitized = sanitizeValue(item, isFeeAction, seen, depth + 1)
        return sanitized === undefined ? null : sanitized
      })
    }

    const sanitized: Record<string, unknown> = {}
    for (const [key, rawValue] of Object.entries(objectValue as Record<string, unknown>)) {
      if (typeof rawValue === 'boolean') {
        sanitized[key] = rawValue
        continue
      }
      if (isSensitiveWriteKey(key, isFeeAction)) continue
      const cleanValue = sanitizeValue(rawValue, isFeeAction, seen, depth + 1)
      if (cleanValue !== undefined) {
        sanitized[key] = cleanValue
      }
    }
    return sanitized
  } finally {
    seen.delete(objectValue)
  }
}

/**
 * Write-time audit metadata redaction applied before persistence.
 * Removes credentials/tokens, banking/payment details, private PII and salary
 * values while preserving booleans, identifiers, statuses, reasons, counts,
 * fee-domain amounts and other required audit evidence.
 */
export function redactAuditMetaForWrite(
  meta: unknown,
  options: { action: string; entity?: string | null }
): unknown {
  const isFeeAction = options.action.startsWith('FEE_')
  return sanitizeValue(meta, isFeeAction, new Set<object>(), 0)
}
