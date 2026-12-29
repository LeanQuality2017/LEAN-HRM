import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'
const EMAIL = 'superadmin@unihr.test'

async function loginFresh(page: Page) {
  await page.goto('/login')
  await page.locator('#email').fill(EMAIL)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
}

test.describe('OPT-03B.4B (OPT03-F06): Active Devices, revocation, and expiry warning', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('renders Active Devices at 1440px and 390px and revokes another isolated browser context immediately', async ({
    browser,
  }) => {
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } })

    try {
      const page1 = await ctx1.newPage()
      const page2 = await ctx2.newPage()

      await loginFresh(page1)
      await loginFresh(page2)

      await page1.goto('/profile')
      const card1 = page1.getByTestId('active-devices-card')
      await expect(card1).toBeVisible({ timeout: 20_000 })
      await expect(card1.getByText('Current device')).toBeVisible()

      // Check 1440px horizontal overflow
      const overflow1440 = await page1.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow1440).toBeLessThanOrEqual(1)

      // Check 390px mobile layout on context 2
      await page2.goto('/profile')
      await expect(page2.getByTestId('active-devices-card')).toBeVisible({ timeout: 20_000 })
      const overflow390 = await page2.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow390).toBeLessThanOrEqual(1)

      // Revoke the non-current device from context 1
      await page1.reload()
      const revokeButtons = page1.getByTestId('active-devices-card').getByRole('button', { name: /^Revoke\b/i })
      await expect(revokeButtons.first()).toBeVisible({ timeout: 15_000 })
      await revokeButtons.first().click()
      await page1.getByRole('button', { name: 'Confirm' }).click()
      await expect(page1.getByText('Session revoked', { exact: true })).toBeVisible({ timeout: 10_000 })

      // Context 2 MUST now be rejected immediately
      const apiRes = await page2.request.get('/api/auth/sessions')
      expect(apiRes.status()).toBe(401)
      await page2.goto('/dashboard')
      await page2.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 20_000 })
    } finally {
      await ctx1.close()
      await ctx2.close()
    }
  })

  test('shows 2-minute expiry warning when idle 29m and extends idle without extending 12h absolute cap', async ({
    browser,
  }) => {
    const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
    if (!dbUrl) throw new Error('TEST_DATABASE_URL is required')
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    try {
      const page = await ctx.newPage()
      await loginFresh(page)

      const user = await prisma.user.findUnique({ where: { email: EMAIL }, select: { id: true } })
      expect(user).not.toBeNull()

      const sessions = await prisma.userSession.findMany({
        where: { userId: user!.id, revokedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 1,
      })
      expect(sessions).toHaveLength(1)
      const sessionRow = sessions[0]
      const originalAbsoluteMs = sessionRow.absoluteExpiresAt.getTime()

      // Backdate lastActivityAt by 29 minutes (deterministic — no 30-min wait)
      await prisma.userSession.update({
        where: { id: sessionRow.id },
        data: { lastActivityAt: new Date(Date.now() - 29 * 60 * 1000) },
      })

      await page.goto('/dashboard')
      const warning = page.getByTestId('session-expiry-warning')
      await expect(warning).toBeVisible({ timeout: 15_000 })
      await expect(warning.getByRole('button', { name: 'Continue Session' })).toBeVisible()
      await expect(warning.getByRole('button', { name: 'Logout' })).toBeVisible()

      await warning.getByRole('button', { name: 'Continue Session' }).click()
      await expect(warning).toBeHidden({ timeout: 10_000 })

      const afterExtend = await prisma.userSession.findUnique({ where: { id: sessionRow.id } })
      expect(afterExtend!.absoluteExpiresAt.getTime()).toBe(originalAbsoluteMs)
      expect(afterExtend!.lastActivityAt.getTime()).toBeGreaterThan(sessionRow.lastActivityAt.getTime() - 10_000)
    } finally {
      await ctx.close()
      await prisma.$disconnect()
    }
  })
})
