import { test as setup, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { AUTH_DIR, E2E_ROLE_PASSWORD, ROLE_ACCOUNTS } from './role-auth'
import { loginViaUi } from './ui-login'

setup('authenticate standard role accounts', async ({ browser }) => {
  setup.setTimeout(180_000)
  fs.mkdirSync(AUTH_DIR, { recursive: true })

  for (const account of ROLE_ACCOUNTS) {
    const context = await browser.newContext()
    const page = await context.newPage()
    try {
      try {
        await loginViaUi(page, {
          email: account.email,
          password: E2E_ROLE_PASSWORD,
          expectedPath: account.expectedPath,
          navigationTimeoutMs: 30_000,
          // Keep these seeded storageState sessions alive for warmup.setup.ts.
          trackSession: false,
        })
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'login failed'
        throw new Error(
          `Role accounts missing or inactive (${detail}). Ensure TEST_DATABASE_URL points to unihr_test:5433 and run: NODE_ENV=test ALLOW_DEMO_SEED=true SEED_ROLE_ACCOUNTS=true DATABASE_URL=$TEST_DATABASE_URL npx tsx scripts/seed-role-accounts.ts`
        )
      }

      await expect(page).toHaveURL(new RegExp(`${account.expectedPath}$`))
      await context.storageState({ path: path.join(AUTH_DIR, `${account.key}.json`) })
    } finally {
      await context.close()
    }
  }
})
