import { test as base, expect } from '@playwright/test'
import {
  createFreshRoleSession,
  deleteOwnedTestSessions,
  resolveRoleKeyFromStorageState,
} from './role-auth'

/**
 * Shared Playwright test fixture that isolates `.playwright/auth/<role>.json` usages.
 *
 * NOTE: In Playwright, overriding the `storageState` option fixture directly is bypassed
 * whenever a spec calls `test.use({ storageState: '...' })` (because Playwright replaces
 * option fixtures with the static option value). Overriding `context` guarantees EVERY
 * `test.use({ storageState: '.playwright/auth/<role>.json' })` test receives a brand-new
 * isolated UserSession via NextAuth credentials rather than sharing a long-lived session
 * file across tests, and deletes ONLY that exact test-owned UserSession ID in `finally`.
 * Real 30-minute inactivity expiry, 12-hour absolute cap, MFA, network restrictions, and
 * server-side revocation remain completely untouched with zero keep-alive requests.
 */
export const test = base.extend({
  context: async ({ browser, storageState, contextOptions, baseURL }, provide) => {
    const usesRoleState =
      typeof storageState === 'string' && resolveRoleKeyFromStorageState(storageState) !== null
    const freshSession = usesRoleState
      ? await createFreshRoleSession(baseURL, storageState)
      : null
    const resolvedState = freshSession ? freshSession.storageState : storageState
    const context = await browser.newContext({
      ...contextOptions,
      ...(resolvedState !== undefined ? { storageState: resolvedState } : {}),
    })
    try {
      await provide(context)
    } finally {
      try {
        await context.close()
      } finally {
        if (freshSession?.sessionId) {
          await deleteOwnedTestSessions([freshSession.sessionId])
        }
      }
    }
  },
})

export { expect }
export type {
  APIRequestContext,
  Browser,
  BrowserContext,
  Locator,
  Page,
  Request,
  Response,
  Route,
} from '@playwright/test'
