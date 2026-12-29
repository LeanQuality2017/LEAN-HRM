import { test as base, expect } from '@playwright/test'
import { createFreshRoleStorageState, resolveRoleKeyFromStorageState } from './role-auth'

/**
 * Shared Playwright test fixture that isolates `.playwright/auth/<role>.json` usages.
 *
 * NOTE: In Playwright, overriding the `storageState` option fixture directly is bypassed
 * whenever a spec calls `test.use({ storageState: '...' })` (because Playwright replaces
 * option fixtures with the static option value). Overriding `context` guarantees EVERY
 * `test.use({ storageState: '.playwright/auth/<role>.json' })` test receives a brand-new
 * isolated UserSession via NextAuth credentials rather than sharing a long-lived session
 * file across tests. Real 30-minute inactivity expiry, 12-hour absolute cap, MFA, network
 * restrictions, and server-side revocation remain completely untouched with zero keep-alive
 * requests.
 */
export const test = base.extend({
  context: async ({ browser, storageState, contextOptions, baseURL }, provide) => {
    const resolvedState =
      typeof storageState === 'string' && resolveRoleKeyFromStorageState(storageState)
        ? await createFreshRoleStorageState(baseURL, storageState)
        : storageState
    const context = await browser.newContext({
      ...contextOptions,
      ...(resolvedState !== undefined ? { storageState: resolvedState } : {}),
    })
    try {
      await provide(context)
    } finally {
      await context.close()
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
