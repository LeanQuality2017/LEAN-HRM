import { test as setup, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'
const AUTH_DIR = path.resolve(process.cwd(), '.playwright/auth')

const ROLE_ACCOUNTS = [
  { key: 'superadmin', email: 'superadmin@unihr.test', expectedPath: '/dashboard' },
  { key: 'cadmin', email: 'cadmin@unihr.test', expectedPath: '/dashboard' },
  { key: 'hr-primary', email: 'hr.alpha@unihr.test', expectedPath: '/dashboard' },
  { key: 'hr-ybw', email: 'hr.ybw@unihr.test', expectedPath: '/dashboard' },
  { key: 'manager', email: 'manager@unihr.test', expectedPath: '/dashboard' },
  { key: 'employee', email: 'employee@unihr.test', expectedPath: '/dashboard' },
] as const

setup('authenticate standard role accounts', async ({ browser }) => {
  setup.setTimeout(180_000)
  fs.mkdirSync(AUTH_DIR, { recursive: true })

  for (const account of ROLE_ACCOUNTS) {
    const context = await browser.newContext()
    const page = await context.newPage()
    try {
      await page.goto('/login', { waitUntil: 'networkidle' })
      await page.locator('#email').fill(account.email)
      await page.locator('#password').fill(PASSWORD)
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
