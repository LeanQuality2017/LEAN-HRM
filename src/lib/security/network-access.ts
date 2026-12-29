/**
 * Centralized Office Network Access Control policy (DEP-01C).
 *
 * Pure module — zero database imports, safe in Edge/Proxy, RSC, Route Handlers, and unit tests.
 *
 * Approved policy:
 * - SUPER_ADMIN: Remote access permitted (requires MFA).
 * - COMPANY_ADMIN, HR, EMPLOYEE: Authorized office network only.
 * - No non-owner emergency remote bypass.
 * - Never hardcode an observed CGNAT or public IP address.
 * - Production enforcement fails closed when required config is missing or invalid.
 */

export type NetworkAccessMode = 'ENFORCE' | 'DISABLED'
export type TrustedProxyMode =
  | 'DIRECT'
  | 'X_REAL_IP'
  | 'X_FORWARDED_FOR_FIRST'
  | 'X_FORWARDED_FOR_LAST'
  | 'CF_CONNECTING_IP'

export interface ParsedCidr {
  raw: string
  family: 4 | 6
  network: bigint
  prefixLength: number
  mask: bigint
}

export interface NetworkAccessConfig {
  enforced: boolean
  mode: NetworkAccessMode
  proxyMode: TrustedProxyMode
  cidrs: ParsedCidr[]
  configError: string | null
}

export interface NetworkAccessDecision {
  allowed: boolean
  enforced: boolean
  clientIp: string | null
  reason: 'NOT_ENFORCED' | 'AUTHORIZED_OFFICE_IP' | 'MISSING_CLIENT_IP' | 'IP_NOT_ALLOWED' | 'CONFIG_ERROR'
  configError: string | null
}

type EnvLike = Record<string, string | undefined>

const VALID_PROXY_MODES = new Set<TrustedProxyMode>([
  'DIRECT',
  'X_REAL_IP',
  'X_FORWARDED_FOR_FIRST',
  'X_FORWARDED_FOR_LAST',
  'CF_CONNECTING_IP',
])

const IPV4_BITS = 32
const IPV6_BITS = 128
const ZERO = BigInt(0)
const ONE = BigInt(1)
const EIGHT = BigInt(8)
const SIXTEEN = BigInt(16)
const TWENTY_FOUR = BigInt(24)
const THIRTY_TWO = BigInt(32)
const MASK_FF = BigInt(0xff)
const MASK_FFFF = BigInt(0xffff)
const IPV4_FULL_MASK = (ONE << BigInt(IPV4_BITS)) - ONE
const IPV6_FULL_MASK = (ONE << BigInt(IPV6_BITS)) - ONE

function parseIpv4ToBigInt(ip: string): bigint | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = ZERO
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    if (part.length > 1 && part.startsWith('0')) return null
    const octet = Number(part)
    if (octet < 0 || octet > 255) return null
    value = (value << EIGHT) | BigInt(octet)
  }
  return value
}

function bigIntToIpv4(value: bigint): string {
  return [
    Number((value >> TWENTY_FOUR) & MASK_FF),
    Number((value >> SIXTEEN) & MASK_FF),
    Number((value >> EIGHT) & MASK_FF),
    Number(value & MASK_FF),
  ].join('.')
}

function expandIpv6(ip: string): number[] | null {
  const doubleColonParts = ip.split('::')
  if (doubleColonParts.length > 2) return null

  const parseSide = (side: string): number[] | null => {
    if (!side) return []
    const tokens = side.split(':')
    const groups: number[] = []
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.includes('.')) {
        // Dotted-quad IPv4 suffix allowed only in final position
        if (i !== tokens.length - 1) return null
        const v4 = parseIpv4ToBigInt(token)
        if (v4 === null) return null
        groups.push(Number((v4 >> SIXTEEN) & MASK_FFFF))
        groups.push(Number(v4 & MASK_FFFF))
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null
        groups.push(parseInt(token, 16))
      }
    }
    return groups
  }

  if (doubleColonParts.length === 1) {
    const groups = parseSide(doubleColonParts[0])
    return groups && groups.length === 8 ? groups : null
  }

  const left = parseSide(doubleColonParts[0])
  const right = parseSide(doubleColonParts[1])
  if (!left || !right) return null
  const missing = 8 - (left.length + right.length)
  if (missing < 1) return null
  return [...left, ...Array<number>(missing).fill(0), ...right]
}

function parseIpv6ToBigInt(ip: string): bigint | null {
  const groups = expandIpv6(ip)
  if (!groups) return null
  let value = ZERO
  for (const g of groups) {
    value = (value << SIXTEEN) | BigInt(g)
  }
  return value
}

function parseIpInternal(raw: string): { family: 4 | 6; value: bigint; normalized: string } | null {
  let cleaned = raw.trim()
  if (!cleaned) return null

  // Strip surrounding brackets from IPv6 literals like [::1]
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
    cleaned = cleaned.slice(1, -1)
  }
  // Strip IPv6 zone index (e.g., fe80::1%eth0)
  const zoneIdx = cleaned.indexOf('%')
  if (zoneIdx !== -1) {
    cleaned = cleaned.slice(0, zoneIdx)
  }

  const v4 = parseIpv4ToBigInt(cleaned)
  if (v4 !== null) {
    return { family: 4, value: v4, normalized: bigIntToIpv4(v4) }
  }

  const v6 = parseIpv6ToBigInt(cleaned)
  if (v6 !== null) {
    // Normalize IPv4-mapped IPv6 addresses (::ffff:0:0/96) to IPv4
    if ((v6 >> THIRTY_TWO) === MASK_FFFF) {
      const mappedV4 = v6 & IPV4_FULL_MASK
      return { family: 4, value: mappedV4, normalized: bigIntToIpv4(mappedV4) }
    }
    return { family: 6, value: v6, normalized: cleaned.toLowerCase() }
  }

  return null
}

/**
 * Normalizes an IPv4, IPv6, or IPv4-mapped IPv6 literal to canonical form.
 * Returns null for invalid input.
 */
export function normalizeIpAddress(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null
  const parsed = parseIpInternal(raw)
  return parsed ? parsed.normalized : null
}

function makeMask(family: 4 | 6, prefixLength: number): bigint {
  const totalBits = family === 4 ? IPV4_BITS : IPV6_BITS
  const fullMask = family === 4 ? IPV4_FULL_MASK : IPV6_FULL_MASK
  if (prefixLength === 0) return ZERO
  if (prefixLength === totalBits) return fullMask
  return (fullMask << BigInt(totalBits - prefixLength)) & fullMask
}

/**
 * Parses a single IPv4/IPv6 address or CIDR entry.
 * Throws Error on malformed input so production fails closed.
 */
export function parseCidrEntry(entry: string): ParsedCidr {
  const trimmed = entry.trim()
  if (!trimmed) {
    throw new Error('Empty CIDR entry')
  }

  const parts = trimmed.split('/')
  if (parts.length > 2) {
    throw new Error(`Invalid CIDR entry: ${trimmed}`)
  }

  const parsedIp = parseIpInternal(parts[0])
  if (!parsedIp) {
    throw new Error(`Invalid IP address in CIDR entry: ${trimmed}`)
  }

  const maxBits = parsedIp.family === 4 ? IPV4_BITS : IPV6_BITS
  let prefixLength = maxBits

  if (parts.length === 2) {
    const rawPrefix = parts[1].trim()
    if (!/^\d{1,3}$/.test(rawPrefix)) {
      throw new Error(`Invalid CIDR prefix length: ${trimmed}`)
    }
    prefixLength = Number(rawPrefix)
    if (prefixLength < 0 || prefixLength > maxBits) {
      throw new Error(`CIDR prefix out of range (${parsedIp.family === 4 ? '0-32' : '0-128'}): ${trimmed}`)
    }
  }

  const mask = makeMask(parsedIp.family, prefixLength)
  return {
    raw: trimmed,
    family: parsedIp.family,
    network: parsedIp.value & mask,
    prefixLength,
    mask,
  }
}

export function isValidTrustedProxyMode(value: string): value is TrustedProxyMode {
  return VALID_PROXY_MODES.has(value as TrustedProxyMode)
}

export function isIsolatedLocalDemo(env: EnvLike): boolean {
  if (env.APP_ENV?.trim() !== 'local-demo') return false
  const rawUrl = env.NEXTAUTH_URL?.trim()
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    const isLoopbackHost =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    return parsed.protocol === 'http:' && isLoopbackHost
  } catch {
    return false
  }
}

function isProductionRuntime(env: EnvLike): boolean {
  return env.NODE_ENV === 'production' && !isIsolatedLocalDemo(env)
}

export function isOfficeNetworkEnforced(env: EnvLike = process.env): boolean {
  // Production ALWAYS enforces office network access and cannot silently inherit a dev bypass.
  if (isProductionRuntime(env)) {
    return true
  }
  return env.NETWORK_ACCESS_POLICY?.trim().toUpperCase() === 'ENFORCE'
}

export function getNetworkAccessConfig(env: EnvLike = process.env): NetworkAccessConfig {
  const enforced = isOfficeNetworkEnforced(env)
  const rawProxyMode = (env.TRUSTED_PROXY_MODE?.trim().toUpperCase() || 'X_FORWARDED_FOR_FIRST') as TrustedProxyMode
  const proxyModeValid = VALID_PROXY_MODES.has(rawProxyMode)

  if (!enforced) {
    return {
      enforced: false,
      mode: 'DISABLED',
      proxyMode: proxyModeValid ? rawProxyMode : 'DIRECT',
      cidrs: [],
      configError: null,
    }
  }

  // Reject accidental APP_ENV=local-demo in non-loopback/production deployments.
  if (env.NODE_ENV === 'production' && env.APP_ENV?.trim() === 'local-demo') {
    return {
      enforced: true,
      mode: 'ENFORCE',
      proxyMode: proxyModeValid ? rawProxyMode : 'DIRECT',
      cidrs: [],
      configError: 'APP_ENV=local-demo is not permitted in production',
    }
  }

  if (!proxyModeValid) {
    return {
      enforced: true,
      mode: 'ENFORCE',
      proxyMode: 'DIRECT',
      cidrs: [],
      configError: `Invalid TRUSTED_PROXY_MODE: ${rawProxyMode}`,
    }
  }

  const rawList = env.OFFICE_ALLOWED_CIDRS?.trim() ?? ''
  if (!rawList) {
    return {
      enforced: true,
      mode: 'ENFORCE',
      proxyMode: rawProxyMode,
      cidrs: [],
      configError: 'OFFICE_ALLOWED_CIDRS is required when office network access enforcement is active',
    }
  }

  const entries = rawList.split(',').map((s) => s.trim()).filter(Boolean)
  if (entries.length === 0) {
    return {
      enforced: true,
      mode: 'ENFORCE',
      proxyMode: rawProxyMode,
      cidrs: [],
      configError: 'OFFICE_ALLOWED_CIDRS must contain at least one valid IP or CIDR range',
    }
  }

  const cidrs: ParsedCidr[] = []
  for (const entry of entries) {
    try {
      cidrs.push(parseCidrEntry(entry))
    } catch (err) {
      return {
        enforced: true,
        mode: 'ENFORCE',
        proxyMode: rawProxyMode,
        cidrs: [],
        configError: err instanceof Error ? err.message : 'Invalid OFFICE_ALLOWED_CIDRS entry',
      }
    }
  }

  return {
    enforced: true,
    mode: 'ENFORCE',
    proxyMode: rawProxyMode,
    cidrs,
    configError: null,
  }
}

function readHeader(reqOrHeaders: unknown, name: string): string | null {
  if (!reqOrHeaders || typeof reqOrHeaders !== 'object') return null
  const lower = name.toLowerCase()

  const candidate = reqOrHeaders as Record<string, unknown>
  const headers = 'headers' in candidate && candidate.headers && typeof candidate.headers === 'object'
    ? (candidate.headers as Record<string, unknown>)
    : candidate

  if (typeof (headers as { get?: (k: string) => string | null }).get === 'function') {
    const val = (headers as { get: (k: string) => string | null }).get(lower)
    return typeof val === 'string' && val.trim() ? val.trim() : null
  }

  const direct = headers[lower] ?? headers[name]
  if (typeof direct === 'string' && direct.trim()) return direct.trim()
  if (Array.isArray(direct) && typeof direct[0] === 'string' && direct[0].trim()) return direct[0].trim()
  return null
}

/**
 * Extracts client IP using ONLY the configured trusted proxy header mode.
 * Returns null if the expected header is missing or malformed (never falls back
 * to untrusted forwarding headers or loopback in enforced mode).
 */
export function extractTrustedClientIp(
  reqOrHeaders: unknown,
  env: EnvLike = process.env
): string | null {
  const rawProxyMode = (env.TRUSTED_PROXY_MODE?.trim().toUpperCase() || 'X_FORWARDED_FOR_FIRST') as TrustedProxyMode
  if (!VALID_PROXY_MODES.has(rawProxyMode)) return null

  switch (rawProxyMode) {
    case 'DIRECT': {
      // Next.js Request / Node does not expose raw socket IP reliably on Web Request.
      // Only accept explicit x-real-ip set by a trusted local socket adapter if present.
      const directIp = readHeader(reqOrHeaders, 'x-direct-client-ip')
      return normalizeIpAddress(directIp)
    }
    case 'X_REAL_IP': {
      return normalizeIpAddress(readHeader(reqOrHeaders, 'x-real-ip'))
    }
    case 'CF_CONNECTING_IP': {
      return normalizeIpAddress(readHeader(reqOrHeaders, 'cf-connecting-ip'))
    }
    case 'X_FORWARDED_FOR_FIRST': {
      const fwd = readHeader(reqOrHeaders, 'x-forwarded-for')
      if (!fwd) return null
      const first = fwd.split(',')[0]?.trim()
      return normalizeIpAddress(first)
    }
    case 'X_FORWARDED_FOR_LAST': {
      const fwd = readHeader(reqOrHeaders, 'x-forwarded-for')
      if (!fwd) return null
      const parts = fwd.split(',').map((p) => p.trim()).filter(Boolean)
      const last = parts[parts.length - 1]
      return normalizeIpAddress(last)
    }
    default:
      return null
  }
}

export function isIpAllowedInOffice(rawIp: string | null | undefined, cidrs: ParsedCidr[]): boolean {
  if (!rawIp || cidrs.length === 0) return false
  const parsed = parseIpInternal(rawIp)
  if (!parsed) return false

  for (const cidr of cidrs) {
    if (cidr.family !== parsed.family) continue
    if ((parsed.value & cidr.mask) === cidr.network) {
      return true
    }
  }
  return false
}

export function evaluateOfficeNetworkAccess(
  reqOrHeaders: unknown,
  env: EnvLike = process.env
): NetworkAccessDecision {
  const config = getNetworkAccessConfig(env)

  if (!config.enforced) {
    return {
      allowed: true,
      enforced: false,
      clientIp: extractTrustedClientIp(reqOrHeaders, env),
      reason: 'NOT_ENFORCED',
      configError: null,
    }
  }

  if (config.configError) {
    return {
      allowed: false,
      enforced: true,
      clientIp: null,
      reason: 'CONFIG_ERROR',
      configError: config.configError,
    }
  }

  const clientIp = extractTrustedClientIp(reqOrHeaders, env)
  if (!clientIp) {
    return {
      allowed: false,
      enforced: true,
      clientIp: null,
      reason: 'MISSING_CLIENT_IP',
      configError: null,
    }
  }

  if (isIpAllowedInOffice(clientIp, config.cidrs)) {
    return {
      allowed: true,
      enforced: true,
      clientIp,
      reason: 'AUTHORIZED_OFFICE_IP',
      configError: null,
    }
  }

  return {
    allowed: false,
    enforced: true,
    clientIp,
    reason: 'IP_NOT_ALLOWED',
    configError: null,
  }
}

/**
 * Only SUPER_ADMIN is exempt from the office-network restriction (and requires MFA remotely).
 * COMPANY_ADMIN, HR, and EMPLOYEE are strictly office-network-only.
 */
export function isRoleExemptFromOfficeNetwork(role: string | null | undefined): boolean {
  return role === 'SUPER_ADMIN'
}

/**
 * Routes with their own independent authentication / liveness controls
 * that are NOT gated by the user office-network policy:
 * - /api/health: liveness probe (no sensitive data)
 * - /api/attendance/sync POST: machine-to-machine x-api-key (GET stays admin+office protected)
 * - /api/internal/jobs/*: internal bearer secret auth
 * - /api/auth/*: NextAuth callbacks, CSRF, session, clear-session (sign-in enforces policy inside authorize())
 */
export function isNetworkPolicyExemptApiPath(pathname: string, method?: string): boolean {
  if (pathname === '/api/health') return true
  if (pathname === '/api/attendance/sync' && method?.toUpperCase() === 'POST') return true
  if (pathname.startsWith('/api/internal/jobs/')) return true
  if (
    pathname.startsWith('/api/auth/') &&
    pathname !== '/api/auth/mfa' &&
    !pathname.startsWith('/api/auth/mfa/') &&
    pathname !== '/api/auth/change-password' &&
    pathname !== '/api/auth/sessions' &&
    !pathname.startsWith('/api/auth/sessions/')
  ) {
    return true
  }
  return false
}

export const OFFICE_NETWORK_ERROR_MESSAGE =
  'Access is restricted from this network. Please connect from an authorized office network.'
