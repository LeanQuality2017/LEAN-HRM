import path from 'node:path'
import {
  request,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
} from '@playwright/test'
import { resolvePlaywrightBaseUrl } from './test-env'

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

/**
 * Performs a real fresh NextAuth credentials sign-in and returns an isolated storageState
 * backed by its own PostgreSQL UserSession row (never reads/mutates shared `.playwright/auth/*.json`
 * and never sends artificial keep-alive requests).
 */
export async function createFreshRoleStorageState(
  baseUrl: string | undefined,
  roleOrStorageState: RoleKey | string
): Promise<StorageStateValue> {
  const account = resolveRoleAccount(roleOrStorageState)
  const targetBaseUrl = getEffectiveBaseUrl(baseUrl)
  const api = await request.newContext({ baseURL: targetBaseUrl })

  try {
    const csrfRes = await api.get('/api/auth/csrf')
    if (!csrfRes.ok()) {
      throw new Error(
        `Failed to fetch CSRF token for ${account.email} (${csrfRes.status()} at ${targetBaseUrl})`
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
    if (!callbackRes.ok()) {
      throw new Error(
        `Fresh E2E sign-in failed for ${account.email} (${callbackRes.status()} at ${targetBaseUrl})`
      )
    }

    const sessionRes = await api.get('/api/auth/session')
    if (!sessionRes.ok()) {
      throw new Error(
        `Failed to verify fresh E2E session for ${account.email} (${sessionRes.status()})`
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

    return await api.storageState()
  } finally {
    await api.dispose()
  }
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
