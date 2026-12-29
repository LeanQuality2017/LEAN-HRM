import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'
import { deleteOwnedTestSessions } from './role-auth'
import { loginViaUi } from './ui-login'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'
const EMAIL = 'superadmin@unihr.test'

interface SessionDeviceRow {
  id: string
  isCurrent: boolean
}

async function navigateAndCaptureSessions(
  page: Page,
  action: () => Promise<unknown>
): Promise<SessionDeviceRow[]> {
  const [sessionsRes] = await Promise.all([
    page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/auth/sessions' &&
        res.request().method() === 'GET' &&
        res.status() === 200,
      { timeout: 20_000 }
    ),
    action(),
  ])
  const json = (await sessionsRes.json()) as {
    ok?: boolean
    data?: { devices?: SessionDeviceRow[] }
  }
  expect(json.ok).toBe(true)
  return Array.isArray(json.data?.devices) ? json.data.devices : []
}

test.describe('OPT-03B.4B (OPT03-F06): Active Devices, revocation, and expiry warning', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('renders Active Devices at 1440px and 390px and revokes another isolated browser context immediately', async ({
    browser,
  }) => {
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const ownedSessionIds: string[] = []

    try {
      const page1 = await ctx1.newPage()
      const page2 = await ctx2.newPage()

      const login1 = await loginViaUi(page1, {
        email: EMAIL,
        password: PASSWORD,
        expectedPath: '/dashboard',
        navigationTimeoutMs: 30_000,
      })
      if (login1.sessionId) ownedSessionIds.push(login1.sessionId)
      const login2 = await loginViaUi(page2, {
        email: EMAIL,
        password: PASSWORD,
        expectedPath: '/dashboard',
        navigationTimeoutMs: 30_000,
      })
      if (login2.sessionId) ownedSessionIds.push(login2.sessionId)

      expect(login1.sessionId, 'expected tracked sessionId for context 1').toBeTruthy()
      expect(login2.sessionId, 'expected tracked sessionId for context 2').toBeTruthy()
      expect(login2.sessionId).not.toBe(login1.sessionId)
      const targetSessionId = login2.sessionId!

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

      // Revoke the EXACT session belonging to context 2 from context 1
      const renderedDevices = await navigateAndCaptureSessions(page1, () => page1.reload())
      const targetIndex = renderedDevices.findIndex((device) => device.id === targetSessionId)
      expect(targetIndex, 'expected context 2 session in Active Devices list').toBeGreaterThanOrEqual(0)
      expect(renderedDevices[targetIndex].isCurrent).toBe(false)

      const deviceRows = page1
        .getByTestId('active-devices-card')
        .locator('ul[aria-label="Active device sessions"] > li')
      await expect(deviceRows).toHaveCount(renderedDevices.length, { timeout: 15_000 })
      await deviceRows.nth(targetIndex).getByRole('button', { name: /^Revoke\b/i }).click()

      const expectedRevokePath = `/api/auth/sessions/${encodeURIComponent(targetSessionId)}/revoke`
      const [revokeRes] = await Promise.all([
        page1.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === expectedRevokePath &&
            res.request().method() === 'POST',
          { timeout: 15_000 }
        ),
        page1.getByRole('button', { name: 'Confirm' }).click(),
      ])
      expect(revokeRes.status()).toBe(200)
      const revokeJson = (await revokeRes.json()) as {
        ok?: boolean
        data?: { revokedSessionId?: string }
      }
      expect(revokeJson.ok).toBe(true)
      expect(revokeJson.data?.revokedSessionId).toBe(targetSessionId)
      await expect(page1.getByText('Session revoked', { exact: true })).toBeVisible({ timeout: 10_000 })

      // Context 2 MUST now be rejected immediately
      const apiRes = await page2.request.get('/api/auth/sessions')
      expect(apiRes.status()).toBe(401)
      await page2.goto('/dashboard')
      await page2.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 20_000 })
    } finally {
      try {
        await ctx1.close()
        await ctx2.close()
      } finally {
        await deleteOwnedTestSessions(ownedSessionIds)
      }
    }
  })

  test('shows 2-minute expiry warning when idle 29m and extends idle without extending 12h absolute cap', async ({
    browser,
  }) => {
    const dbUrl = resolveAndEnforceTestDbEnv().url
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ownedSessionIds: string[] = []
    try {
      const page = await ctx.newPage()
      const loginResult = await loginViaUi(page, {
        email: EMAIL,
        password: PASSWORD,
        expectedPath: '/dashboard',
        navigationTimeoutMs: 30_000,
      })
      if (loginResult.sessionId) ownedSessionIds.push(loginResult.sessionId)
      expect(loginResult.sessionId, 'expected tracked sessionId for expiry test').toBeTruthy()

      const user = await prisma.user.findUnique({ where: { email: EMAIL }, select: { id: true } })
      expect(user).not.toBeNull()

      const sessionRow = await prisma.userSession.findUnique({
        where: { id: loginResult.sessionId! },
      })
      expect(sessionRow).not.toBeNull()
      expect(sessionRow!.userId).toBe(user!.id)
      expect(sessionRow!.revokedAt).toBeNull()
      const originalAbsoluteMs = sessionRow!.absoluteExpiresAt.getTime()

      // Backdate lastActivityAt by 29 minutes (deterministic — no 30-min wait)
      const backdatedAt = new Date(Date.now() - 29 * 60 * 1000)
      await prisma.userSession.update({
        where: { id: sessionRow!.id },
        data: { lastActivityAt: backdatedAt },
      })

      await page.goto('/dashboard')
      const warning = page.getByTestId('session-expiry-warning')
      await expect(warning).toBeVisible({ timeout: 15_000 })
      await expect(warning.getByRole('button', { name: 'Continue Session' })).toBeVisible()
      await expect(warning.getByRole('button', { name: 'Logout' })).toBeVisible()

      await warning.getByRole('button', { name: 'Continue Session' }).click()
      await expect(warning).toBeHidden({ timeout: 10_000 })

      const afterExtend = await prisma.userSession.findUnique({ where: { id: sessionRow!.id } })
      expect(afterExtend!.absoluteExpiresAt.getTime()).toBe(originalAbsoluteMs)
      expect(afterExtend!.lastActivityAt.getTime()).toBeGreaterThan(backdatedAt.getTime())
    } finally {
      try {
        await ctx.close()
      } finally {
        try {
          if (ownedSessionIds.length > 0) {
            await prisma.userSession.deleteMany({ where: { id: { in: ownedSessionIds } } })
          }
        } finally {
          await prisma.$disconnect()
        }
      }
    }
  })
})
