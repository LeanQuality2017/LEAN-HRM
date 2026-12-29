import path from 'node:path'
import {
  request,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
} from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv, resolvePlaywrightBaseUrl } from './test-env'

export const E2E_ROLE_PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'
export const AUTH_DIR = path.resolve(process.cwd(), '.playwright/auth')

export const ROLE_ACCOUNTS = [
  { key: 'superadmin', email: 'superadmin@unihr.test', expectedPath: '/dashboard' },
  { key: 'cadmin', email: 'cadmin@unihr.test', expectedPath: '/dashboard' },
  { key: 'hr-primary', email: 'hr.alpha@unihr.test', expectedPath: '/dashboard' },
  { key: 'hr-ybw', email: 'hr.ybw@unihr.test', expectedPath: '/dashboard' },
  { key: 'manager', email: 'manager@unihr.test', expectedPath: '/dashboard' },
  { key: 'employee', email: 'employee@unihr.test', expectedPath: '/dashboard' },
] as const

export type RoleKey = (typeof ROLE_ACCOUNTS)[number]['key']

type StorageStateValue = Awaited<ReturnType<APIRequestContext['storageState']>>

const ROLE_ACCOUNT_BY_KEY = new Map<string, (typeof ROLE_ACCOUNTS)[number]>(
  ROLE_ACCOUNTS.map((account) => [account.key, account])
)

/**
 * Extracts a RoleKey from a shared `.playwright/auth/<role>.json` storageState path
 * (relative or absolute), or returns null for custom/empty storage states.
 */
export function resolveRoleKeyFromStorageState(input: string): RoleKey | null {
  const normalized = input.replaceAll('\\', '/').trim()
  const match = /(?:^|\/)\.playwright\/auth\/([^/]+)\.json$/.exec(normalized)
  if (!match) return null
  const account = ROLE_ACCOUNT_BY_KEY.get(match[1])
  return account ? account.key : null
}

function resolveRoleAccount(roleOrStorageState: RoleKey | string) {
  const direct = ROLE_ACCOUNT_BY_KEY.get(roleOrStorageState)
  if (direct) return direct
  const resolved = resolveRoleKeyFromStorageState(roleOrStorageState)
  if (resolved) {
    const fromPath = ROLE_ACCOUNT_BY_KEY.get(resolved)
    if (fromPath) return fromPath
  }
  throw new Error(`Unknown E2E role or auth state path: "${roleOrStorageState}"`)
}

function getEffectiveBaseUrl(explicitBaseUrl?: string): string {
  if (explicitBaseUrl?.trim()) {
    const trimmed = explicitBaseUrl.trim().replace(/\/+$/, '')
    const parsed = new URL(trimmed)
    if (Number(parsed.port) === 3001) {
      throw new Error(`FATAL: Playwright E2E must not use port 3001 (got "${trimmed}").`)
    }
    return trimmed
  }
  return resolvePlaywrightBaseUrl().baseUrl
}

export interface FreshRoleSession {
  storageState: StorageStateValue
  sessionId: string | null
}

/**
 * Deletes ONLY the explicitly tracked test-owned UserSession IDs from unihr_test.
 * Idempotent: already-revoked or cascade-deleted IDs are safely ignored.
 */
export async function deleteOwnedTestSessions(
  sessionIds: ReadonlyArray<string | null | undefined>
): Promise<number> {
  const uniqueIds = Array.from(
    new Set(
      sessionIds
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter((id) => id.length > 0)
    )
  )
  if (uniqueIds.length === 0) return 0

  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  try {
    const result = await prisma.userSession.deleteMany({
      where: { id: { in: uniqueIds } },
    })
    return result.count
  } finally {
    await prisma.$disconnect()
  }
}

function hasErrorOrCsrfUrlParam(rawUrl: string | undefined, baseUrl: string): {
  hasErrorParam: boolean
  hasCsrfParam: boolean
} {
  if (!rawUrl) return { hasErrorParam: false, hasCsrfParam: false }
  try {
    const parsed = new URL(rawUrl, baseUrl)
    return {
      hasErrorParam: parsed.searchParams.has('error'),
      hasCsrfParam: parsed.searchParams.get('csrf') === 'true',
    }
  } catch {
    return {
      hasErrorParam: /(?:^|[?&])error=/.test(rawUrl),
      hasCsrfParam: /(?:^|[?&])csrf=true(?:&|$)/.test(rawUrl),
    }
  }
}

/**
 * Performs a real fresh NextAuth credentials sign-in and returns an isolated storageState
 * plus the exact PostgreSQL UserSession ID so callers can clean up only owned sessions.
 */
export async function createFreshRoleSession(
  baseUrl: string | undefined,
  roleOrStorageState: RoleKey | string
): Promise<FreshRoleSession> {
  const account = resolveRoleAccount(roleOrStorageState)
  const targetBaseUrl = getEffectiveBaseUrl(baseUrl)
  const api = await request.newContext({ baseURL: targetBaseUrl })
  let createdSessionId: string | null = null

  try {
    const csrfRes = await api.get('/api/auth/csrf')
    if (!csrfRes.ok()) {
      throw new Error(
        `Failed to fetch CSRF token for ${account.email} (status=${csrfRes.status()} at ${targetBaseUrl})`
      )
    }
    const csrfJson = (await csrfRes.json()) as { csrfToken?: string }
    if (!csrfJson.csrfToken) {
      throw new Error(`Missing CSRF token for ${account.email} at ${targetBaseUrl}`)
    }

    const callbackRes = await api.post('/api/auth/callback/credentials', {
      form: {
        csrfToken: csrfJson.csrfToken,
        email: account.email,
        password: E2E_ROLE_PASSWORD,
        json: 'true',
        redirect: 'false',
      },
    })
    const callbackJson = (await callbackRes.json().catch(() => ({}))) as {
      url?: string
      error?: string
    }
    const urlFlags = hasErrorOrCsrfUrlParam(callbackJson.url, targetBaseUrl)
    if (
      callbackRes.status() !== 200 ||
      Boolean(callbackJson.error) ||
      urlFlags.hasErrorParam ||
      urlFlags.hasCsrfParam
    ) {
      throw new Error(
        `Fresh E2E sign-in failed for ${account.email} (status=${callbackRes.status()}, hasErrorParam=${urlFlags.hasErrorParam}, hasCsrfParam=${urlFlags.hasCsrfParam})`
      )
    }

    const sessionRes = await api.get('/api/auth/session')
    if (!sessionRes.ok()) {
      throw new Error(
        `Failed to verify fresh E2E session for ${account.email} (status=${sessionRes.status()})`
      )
    }
    const sessionJson = (await sessionRes.json().catch(() => ({}))) as {
      user?: { email?: string }
    }
    if (sessionJson.user?.email?.toLowerCase() !== account.email.toLowerCase()) {
      throw new Error(
        `Fresh E2E session mismatch for ${account.email} (got "${sessionJson.user?.email ?? ''}"). Ensure TEST_DATABASE_URL points to unihr_test:5433 and role accounts are seeded.`
      )
    }

    // Read-only lookup: never updates lastActivityAt.
    const sessionsRes = await api.get('/api/auth/sessions')
    if (sessionsRes.ok()) {
      const sessionsJson = (await sessionsRes.json().catch(() => ({}))) as {
        ok?: boolean
        data?: { currentSession?: { sessionId?: string } | null }
      }
      createdSessionId = sessionsJson.data?.currentSession?.sessionId ?? null
    }

    return {
      storageState: await api.storageState(),
      sessionId: createdSessionId,
    }
  } catch (err) {
    if (createdSessionId) {
      await deleteOwnedTestSessions([createdSessionId]).catch(() => {})
    }
    throw err
  } finally {
    await api.dispose()
  }
}

/**
 * Performs a real fresh NextAuth credentials sign-in and returns an isolated storageState
 * backed by its own PostgreSQL UserSession row (never reads/mutates shared `.playwright/auth/*.json`
 * and never sends artificial keep-alive requests).
 */
export async function createFreshRoleStorageState(
  baseUrl: string | undefined,
  roleOrStorageState: RoleKey | string
): Promise<StorageStateValue> {
  const { storageState } = await createFreshRoleSession(baseUrl, roleOrStorageState)
  return storageState
}

/**
 * Opens a new Playwright BrowserContext authenticated with a brand-new isolated UserSession.
 * Safe for logout, revocation, password-change, and >30-minute sequential runs.
 */
export async function createIsolatedRoleContext(
  browser: Browser,
  roleOrStorageState: RoleKey | string,
  options?: Omit<BrowserContextOptions, 'storageState'>
): Promise<BrowserContext> {
  const storageState = await createFreshRoleStorageState(options?.baseURL, roleOrStorageState)
  return browser.newContext({ ...options, storageState })
}
