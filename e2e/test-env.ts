import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { PrismaClient } from '@prisma/client'

export interface ValidatedTestDb {
  url: string
  host: string
  port: string
  database: string
  user: string
}

const ALLOWED_TEST_HOSTS = new Set(['127.0.0.1'])
const EXPECTED_TEST_HOST = '127.0.0.1'
const EXPECTED_TEST_PORT = '5433'
const EXPECTED_TEST_DB = 'unihr_test'
const EXPECTED_TEST_USER = 'unihr_tester'
const DEV_SERVER_PORT = 3001
const CANDIDATE_E2E_PORTS = [3002, 3003, 3004, 3005, 3100, 3101, 3102]

function readEnvKeyFromFile(fileName: string, key: string): string | undefined {
  const filePath = path.resolve(process.cwd(), fileName)
  if (!fs.existsSync(filePath)) return undefined
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (trimmed.startsWith(`${key}=`)) {
      return trimmed
        .slice(key.length + 1)
        .trim()
        .replace(/^["']|["']$/g, '')
    }
  }
  return undefined
}

export function validateIsolatedTestDatabaseUrl(
  rawUrl: string | undefined,
  label = 'TEST_DATABASE_URL'
): ValidatedTestDb {
  const trimmed = rawUrl?.trim()
  if (!trimmed) {
    throw new Error(
      `FATAL: ${label} is missing. Configure TEST_DATABASE_URL for ${EXPECTED_TEST_USER}@127.0.0.1:${EXPECTED_TEST_PORT}/${EXPECTED_TEST_DB}.`
    )
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`FATAL: ${label} is not a valid PostgreSQL connection URL.`)
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(`FATAL: ${label} protocol "${parsed.protocol}" is not allowed.`)
  }

  const host = parsed.hostname.toLowerCase()
  const port = parsed.port || '5432'
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''))
  const user = decodeURIComponent(parsed.username)

  if (!ALLOWED_TEST_HOSTS.has(host)) {
    throw new Error(
      `FATAL: ${label} host "${host}" is not allowed (expected ${EXPECTED_TEST_HOST}).`
    )
  }
  if (port !== EXPECTED_TEST_PORT) {
    throw new Error(
      `FATAL: ${label} port "${port}" is not allowed (expected isolated test port ${EXPECTED_TEST_PORT}).`
    )
  }
  if (database !== EXPECTED_TEST_DB) {
    throw new Error(
      `FATAL: ${label} database "${database}" is not allowed (expected "${EXPECTED_TEST_DB}").`
    )
  }
  if (user !== EXPECTED_TEST_USER) {
    throw new Error(
      `FATAL: ${label} user "${user || '(empty)'}" is not allowed (expected "${EXPECTED_TEST_USER}").`
    )
  }

  // Reject connection-string query parameters that could redirect host/port/db/user.
  for (const paramKey of ['host', 'hostaddr', 'port', 'dbname', 'database', 'user', 'options'] as const) {
    if (parsed.searchParams.has(paramKey)) {
      throw new Error(
        `FATAL: ${label} query parameter "${paramKey}" is not allowed on isolated test URLs.`
      )
    }
  }

  return { url: trimmed, host, port, database, user }
}

/**
 * Resolves TEST_DATABASE_URL from process.env (if explicitly defined, never falling back),
 * otherwise from .env.test -> .env (never reading DATABASE_URL from any file),
 * validates it strictly against unihr_tester@127.0.0.1:5433/unihr_test, and enforces that
 * process.env.DATABASE_URL cannot target any development or production database.
 */
export function resolveAndEnforceTestDbEnv(): ValidatedTestDb {
  const hasExplicitTestEnv = Object.prototype.hasOwnProperty.call(process.env, 'TEST_DATABASE_URL')
  const rawTestUrl = hasExplicitTestEnv
    ? process.env.TEST_DATABASE_URL?.trim()
    : readEnvKeyFromFile('.env.test', 'TEST_DATABASE_URL') ||
      readEnvKeyFromFile('.env', 'TEST_DATABASE_URL')

  const testDb = validateIsolatedTestDatabaseUrl(rawTestUrl, 'TEST_DATABASE_URL')

  const hasExplicitDbEnv = Object.prototype.hasOwnProperty.call(process.env, 'DATABASE_URL')
  const callerDatabaseUrl = hasExplicitDbEnv ? process.env.DATABASE_URL?.trim() : undefined
  if (callerDatabaseUrl) {
    const validatedCallerDb = validateIsolatedTestDatabaseUrl(callerDatabaseUrl, 'DATABASE_URL')
    if (
      validatedCallerDb.host !== testDb.host ||
      validatedCallerDb.port !== testDb.port ||
      validatedCallerDb.database !== testDb.database ||
      validatedCallerDb.user !== testDb.user
    ) {
      throw new Error(
        `FATAL: DATABASE_URL (${validatedCallerDb.user}@${validatedCallerDb.host}:${validatedCallerDb.port}/${validatedCallerDb.database}) does not match TEST_DATABASE_URL.`
      )
    }
  } else if (hasExplicitDbEnv && process.env.DATABASE_URL !== undefined) {
    // Explicit empty DATABASE_URL is harmless once overwritten with validated testDb.url.
  }

  process.env.TEST_DATABASE_URL = testDb.url
  process.env.DATABASE_URL = testDb.url

  for (const fallbackKey of ['NEXTAUTH_SECRET', 'BIOMETRIC_API_KEY'] as const) {
    if (!process.env[fallbackKey]?.trim()) {
      const fromTestEnv = readEnvKeyFromFile('.env.test', fallbackKey)
      if (fromTestEnv) process.env[fallbackKey] = fromTestEnv
    }
  }

  return testDb
}

function isLocalHostAllowed(hostNorm: string): boolean {
  if (hostNorm === '127.0.0.1' || hostNorm === '::1' || hostNorm === 'localhost') return true
  if (hostNorm.startsWith('10.') || hostNorm.startsWith('192.168.')) return true
  const m = /^172\.(\d+)\./.exec(hostNorm)
  if (m) {
    const secondOctet = Number(m[1])
    return secondOctet >= 16 && secondOctet <= 31
  }
  return false
}

export async function verifyLiveIsolatedTestDb(
  prisma: PrismaClient
): Promise<{ db: string; host: string; usr: string }> {
  const rows = await prisma.$queryRawUnsafe<
    Array<{ db: string; host: string | null; usr: string }>
  >('SELECT current_database() AS db, inet_server_addr()::text AS host, current_user AS usr')
  const row = rows[0]
  const db = row?.db ?? ''
  const usr = row?.usr ?? ''
  const hostNorm = String(row?.host ?? 'localhost').replace(/\/32$/, '')

  if (db !== EXPECTED_TEST_DB) {
    throw new Error(`GATE FAIL: current_database()="${db}", expected "${EXPECTED_TEST_DB}".`)
  }
  if (usr !== EXPECTED_TEST_USER) {
    throw new Error(`GATE FAIL: current_user="${usr}", expected "${EXPECTED_TEST_USER}".`)
  }

  const allowlist = (process.env.TEST_DB_ALLOWLIST || '')
    .split(',')
    .map((s) => s.trim().replace(/\/32$/, ''))
    .filter(Boolean)

  if (allowlist.length > 0) {
    if (!allowlist.includes(hostNorm)) {
      throw new Error(`GATE FAIL: inet_server_addr()="${hostNorm}" is not in TEST_DB_ALLOWLIST.`)
    }
  } else if (!isLocalHostAllowed(hostNorm)) {
    throw new Error(`GATE FAIL: inet_server_addr()="${hostNorm}" is not a local/Docker test host.`)
  }

  return { db, host: hostNorm, usr }
}

function isPortAvailableSync(port: number): boolean {
  const probeScript = `
    const net = require('node:net');
    const port = Number(process.argv[1]);
    const srv = net.createServer();
    srv.once('error', () => process.exit(1));
    srv.listen(port, () => {
      srv.close(() => process.exit(0));
    });
  `
  try {
    execFileSync(process.execPath, ['-e', probeScript, String(port)], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export function resolvePlaywrightBaseUrl(): { port: number; baseUrl: string } {
  const explicitUrl = process.env.PLAYWRIGHT_BASE_URL?.trim()
  if (explicitUrl) {
    const parsed = new URL(explicitUrl)
    const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80))
    if (port === DEV_SERVER_PORT) {
      throw new Error(
        `FATAL: PLAYWRIGHT_BASE_URL must not target port ${DEV_SERVER_PORT} (reserved for the owner's dev server).`
      )
    }
    process.env.PLAYWRIGHT_E2E_PORT = String(port)
    return { port, baseUrl: explicitUrl.replace(/\/+$/, '') }
  }

  const inherited = process.env.PLAYWRIGHT_E2E_PORT?.trim()
  if (inherited) {
    const port = Number(inherited)
    if (!Number.isInteger(port) || port <= 0 || port === DEV_SERVER_PORT) {
      throw new Error(`FATAL: Invalid PLAYWRIGHT_E2E_PORT="${inherited}".`)
    }
    return { port, baseUrl: `http://localhost:${port}` }
  }

  const requested = process.env.PLAYWRIGHT_PORT?.trim()
  if (requested) {
    const port = Number(requested)
    if (!Number.isInteger(port) || port <= 0 || port === DEV_SERVER_PORT) {
      throw new Error(
        `FATAL: PLAYWRIGHT_PORT="${requested}" is invalid or uses reserved dev port ${DEV_SERVER_PORT}.`
      )
    }
    process.env.PLAYWRIGHT_E2E_PORT = String(port)
    return { port, baseUrl: `http://localhost:${port}` }
  }

  for (const candidate of CANDIDATE_E2E_PORTS) {
    if (candidate !== DEV_SERVER_PORT && isPortAvailableSync(candidate)) {
      process.env.PLAYWRIGHT_E2E_PORT = String(candidate)
      return { port: candidate, baseUrl: `http://localhost:${candidate}` }
    }
  }

  throw new Error(
    `FATAL: No available Playwright E2E test port found in [${CANDIDATE_E2E_PORTS.join(', ')}].`
  )
}

export function ensurePlaywrightTsconfig(): void {
  const playwrightDir = path.resolve(process.cwd(), '.playwright')
  fs.mkdirSync(playwrightDir, { recursive: true })
  const e2eTsconfigPath = path.join(playwrightDir, 'tsconfig.e2e.json')
  const content = JSON.stringify(
    {
      extends: '../tsconfig.json',
      compilerOptions: {
        baseUrl: '..',
        paths: {
          '@/*': ['src/*'],
        },
      },
      include: [
        '../next-env.d.ts',
        '../src/**/*.ts',
        '../src/**/*.tsx',
        'next-e2e/types/**/*.ts',
        'next-e2e/dev/types/**/*.ts',
      ],
      exclude: ['../node_modules', '../examples'],
    },
    null,
    2
  )
  fs.writeFileSync(e2eTsconfigPath, `${content}\n`, 'utf8')
}
