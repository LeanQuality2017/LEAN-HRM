import { test, expect } from '@playwright/test'
import { deleteOwnedTestSessions } from './role-auth'
import { loginViaUi } from './ui-login'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'

test.describe('OPT-03B.4C (OPT03-F07): Audit History Management UI', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('renders company, outcome, archive, and date filters at 1440px and 390px with SUPER_ADMIN archive dialog', async ({
    browser,
  }) => {
    const ctx1440 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ctx390 = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const ownedSessionIds: string[] = []

    try {
      const page = await ctx1440.newPage()
      const desktopLogin = await loginViaUi(page, {
        email: 'superadmin@unihr.test',
        password: PASSWORD,
        expectedPath: '/dashboard',
        navigationTimeoutMs: 30_000,
      })
      if (desktopLogin.sessionId) ownedSessionIds.push(desktopLogin.sessionId)

      await page.goto('/audit')
      await expect(page.getByRole('heading', { name: 'Audit Log' })).toBeVisible({ timeout: 20_000 })
      await expect(page.locator('#audit-company')).toBeVisible()
      await expect(page.locator('#audit-outcome')).toBeVisible()
      await expect(page.locator('#audit-archive')).toBeVisible()
      await expect(page.locator('#audit-from')).toBeVisible()
      await expect(page.locator('#audit-to')).toBeVisible()

      // Archive dialog copy confirms non-destructive behavior
      await page.getByRole('button', { name: /archive logs/i }).click()
      await expect(page.getByRole('heading', { name: 'Archive audit logs' })).toBeVisible()
      await expect(page.getByText(/nothing is deleted/i)).toBeVisible()
      await page.getByRole('button', { name: 'Cancel' }).click()

      const overflow1440 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow1440).toBeLessThanOrEqual(1)

      // Mobile 390px check
      const mPage = await ctx390.newPage()
      const mobileLogin = await loginViaUi(mPage, {
        email: 'superadmin@unihr.test',
        password: PASSWORD,
        expectedPath: '/dashboard',
        navigationTimeoutMs: 30_000,
      })
      if (mobileLogin.sessionId) ownedSessionIds.push(mobileLogin.sessionId)

      await mPage.goto('/audit')
      await expect(mPage.getByRole('heading', { name: 'Audit Log' })).toBeVisible({ timeout: 20_000 })
      const overflow390 = await mPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow390).toBeLessThanOrEqual(1)
    } finally {
      try {
        await ctx1440.close()
        await ctx390.close()
      } finally {
        await deleteOwnedTestSessions(ownedSessionIds)
      }
    }
  })
})
