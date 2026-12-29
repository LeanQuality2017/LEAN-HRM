import { test as setup, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { AUTH_DIR, E2E_ROLE_PASSWORD, ROLE_ACCOUNTS } from './role-auth'

setup('authenticate standard role accounts', async ({ browser }) => {
  setup.setTimeout(180_000)
  fs.mkdirSync(AUTH_DIR, { recursive: true })

  for (const account of ROLE_ACCOUNTS) {
    const context = await browser.newContext()
    const page = await context.newPage()
    try {
      await page.goto('/login', { waitUntil: 'networkidle' })
      await page.locator('#email').fill(account.email)
      await page.locator('#password').fill(E2E_ROLE_PASSWORD)
      await page.getByRole('button', { name: 'Sign in' }).click()

      try {
        await page.waitForURL((url) => url.pathname === account.expectedPath, { timeout: 30_000 })
      } catch {
        const alertText = await page.getByRole('alert').textContent({ timeout: 1_000 }).catch(() => '')
        throw new Error(
          `Role accounts missing or inactive (${account.email}, url=${page.url()}${alertText ? `: ${alertText}` : ''}). Ensure TEST_DATABASE_URL points to unihr_test:5433 and run: NODE_ENV=test ALLOW_DEMO_SEED=true SEED_ROLE_ACCOUNTS=true DATABASE_URL=$TEST_DATABASE_URL npx tsx scripts/seed-role-accounts.ts`
        )
      }

      await expect(page).toHaveURL(new RegExp(`${account.expectedPath}$`))
      await context.storageState({ path: path.join(AUTH_DIR, `${account.key}.json`) })
    } finally {
      await context.close()
    }
  }
})
