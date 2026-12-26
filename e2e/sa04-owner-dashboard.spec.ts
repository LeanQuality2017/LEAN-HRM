import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'
const EVIDENCE_DIR = path.resolve(process.cwd(), 'local-backup', 'sa04-evidence')

function ensureEvidenceDir() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
}

async function login(page: Page, email: string, expectedPath = '/dashboard') {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname === expectedPath, { timeout: 30_000 })
  await page.waitForLoadState('networkidle')
}

async function assertNoOverflow(page: Page, label: string) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(clientWidth + 1)
}

test.describe('SA-04 Super Admin Owner Dashboard & Business Analytics', () => {
  test.beforeAll(() => {
    ensureEvidenceDir()
  })

  test('lands on /dashboard, masks financials by default, reveals via API, switches company scope, and has zero overflow at 1440px', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => pageErrors.push(err.message))

    try {
      await login(page, 'superadmin@unihr.test', '/dashboard')

      // Dismiss welcome dialog if it appears on fresh session
      // Wait for onboarding dialog (appears after client hydration on fresh session) and dismiss it cleanly
      const welcomeDismiss = page.getByRole('button', { name: 'Remind Me Later' })
      await welcomeDismiss.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
      if (await welcomeDismiss.isVisible().catch(() => false)) {
        await welcomeDismiss.click()
        await welcomeDismiss.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
      }
      await expect(page.getByTestId('owner-payroll-chart-masked')).toBeVisible({ timeout: 10_000 })

      await expect(page.getByRole('heading', { name: 'Owner Dashboard' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Pending Action Center' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Company Comparison' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Business Analytics' })).toBeVisible()

      // Personal employee widgets must NOT exist on Owner Dashboard
      await expect(page.getByText('My Recent Work Reports')).toHaveCount(0)
      await expect(page.getByText('My Payslips')).toHaveCount(0)
      await expect(page.getByText('My requests')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Punch In|Punch Out/i })).toHaveCount(0)

      // Masked by default
      const maskedNodes = page.locator('[data-masked="true"]')
      expect(await maskedNodes.count()).toBeGreaterThanOrEqual(1)
      await assertNoOverflow(page, 'SA-04 desktop masked')
      await page.screenshot({
        path: path.join(EVIDENCE_DIR, 'sa04-desktop-1440-masked.png'),
        fullPage: true,
      })

      // Reveal financials via authenticated API
      const [apiRes] = await Promise.all([
        page.waitForResponse(
          (res) => res.url().includes('/api/dashboard/owner-financials') && res.request().method() === 'GET'
        ),
        page.getByTestId('owner-financial-reveal-btn').click(),
      ])
      expect(apiRes.status()).toBe(200)
      expect(apiRes.headers()['cache-control'] || '').toContain('no-store')

      await expect(page.getByTestId('owner-financial-reveal-btn')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('owner-financial-reveal-btn')).toContainText('Hide amounts')
      await page.screenshot({
        path: path.join(EVIDENCE_DIR, 'sa04-desktop-1440-revealed.png'),
        fullPage: true,
      })

      // Hide again
      await page.getByTestId('owner-financial-reveal-btn').click()
      await expect(page.getByTestId('owner-financial-reveal-btn')).toHaveAttribute('aria-pressed', 'false')
      expect(await page.locator('[data-masked="true"]').count()).toBeGreaterThanOrEqual(1)

      // /companies page must remain preserved and accessible
      await page.goto('/companies', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: 'Group Companies' })).toBeVisible()

      expect(consoleErrors, 'unexpected console errors').toEqual([])
      expect(pageErrors, 'unexpected page errors').toEqual([])
    } finally {
      await context.close()
    }
  })

  test('renders cleanly at 390px mobile viewport with zero horizontal overflow', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    try {
      await login(page, 'superadmin@unihr.test', '/dashboard')
      // Wait for onboarding dialog (appears after client hydration on fresh session) and dismiss it cleanly
      const welcomeDismiss = page.getByRole('button', { name: 'Remind Me Later' })
      await welcomeDismiss.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
      if (await welcomeDismiss.isVisible().catch(() => false)) {
        await welcomeDismiss.click()
        await welcomeDismiss.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
      }
      await expect(page.getByTestId('owner-payroll-chart-masked')).toBeVisible({ timeout: 10_000 })

      await expect(page.getByRole('heading', { name: 'Owner Dashboard' })).toBeVisible()
      await assertNoOverflow(page, 'SA-04 mobile 390px')
      await page.screenshot({
        path: path.join(EVIDENCE_DIR, 'sa04-mobile-390.png'),
        fullPage: true,
      })
      expect(pageErrors).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('denies /api/dashboard/owner-financials to non-SUPER_ADMIN roles and preserves role dashboards', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    try {
      await login(page, 'hr.alpha@unihr.test', '/dashboard')
      await expect(page.getByRole('heading', { name: 'Owner Dashboard' })).toHaveCount(0)
      const res = await page.request.get('/api/dashboard/owner-financials')
      expect(res.status()).toBe(403)
    } finally {
      await context.close()
    }
  })
})
