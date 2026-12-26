import { test, expect, type Page } from '@playwright/test'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'

const ROLES = [
  { name: 'SUPER_ADMIN', email: 'superadmin@unihr.test', landing: '/dashboard', startLabel: 'Start Guided Setup' },
  { name: 'COMPANY_ADMIN', email: 'cadmin@unihr.test', landing: '/dashboard', startLabel: 'Start Guided Tour' },
  { name: 'HR', email: 'hr.alpha@unihr.test', landing: '/dashboard', startLabel: 'Start Guided Tour' },
  { name: 'EMPLOYEE', email: 'employee@unihr.test', landing: '/dashboard', startLabel: 'Start Guided Tour' },
] as const

async function loginFresh(page: Page, email: string, expectedPath: string) {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname === expectedPath, { timeout: 30_000 })
  await page.waitForLoadState('networkidle')
}

async function signOut(page: Page) {
  await page.locator('header').getByRole('button').last().click()
  await page.getByRole('menuitem', { name: /Sign out/i }).click()
  await page.waitForURL((url) => url.pathname === '/login', { timeout: 15_000 })
  await page.waitForLoadState('networkidle')
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(overflow.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(
    overflow.clientWidth + 1
  )
}

test.describe('TUT-06 first-login onboarding experience', () => {
  test('Super Admin login -> /dashboard -> welcome card -> Start Guided Setup -> resume on refresh', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })

    try {
      await loginFresh(page, 'superadmin@unihr.test', '/dashboard')

      const welcome = page.locator('[data-onboarding-dialog]')
      await expect(welcome).toBeVisible({ timeout: 10_000 })
      await expect(welcome).toContainText('Welcome to LEAN CUBE!')
      await expect(welcome).toContainText("Let's set up your organization together.")
      await expect(page.locator('[data-onboarding-dialog]')).toHaveCount(1)

      // Header Learn label visible on desktop
      const learnTrigger = page.locator('[data-tour="learning-hub-trigger"]')
      await expect(learnTrigger).toBeVisible()
      await expect(learnTrigger).toContainText('Learn')

      // Launch super-admin-fresh-start directly
      await welcome.locator('[data-onboarding-action="start"]').click()
      await expect(welcome).toBeHidden()
      const missionPanel = page.locator('[data-mission-panel]')
      await expect(missionPanel).toBeVisible({ timeout: 10_000 })
      await expect(missionPanel).toContainText('Fresh Start: Management Setup')

      // Refresh and verify mission resumes cleanly
      await page.reload({ waitUntil: 'networkidle' })
      await expect(page.locator('[data-mission-panel]')).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('[data-onboarding-dialog]')).toHaveCount(0)

      await assertNoHorizontalOverflow(page, 'SUPER_ADMIN 1440px')
      expect(consoleErrors, 'console errors').toEqual([])
    } finally {
      await context.close()
    }
  })

  test('Remind Me Later postpones until next login; Skip Tutorial persists; Replay works', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    try {
      // 1. Login and click Remind Me Later
      await loginFresh(page, 'superadmin@unihr.test', '/dashboard')
      const welcome = page.locator('[data-onboarding-dialog]')
      await expect(welcome).toBeVisible({ timeout: 10_000 })
      await welcome.locator('[data-onboarding-action="remind-later"]').click()
      await expect(welcome).toBeHidden()

      // Refresh same session -> still dismissed
      await page.reload({ waitUntil: 'networkidle' })
      await page.waitForTimeout(400)
      await expect(welcome).toHaveCount(0)

      // Sign out and log in again -> snooze cleared, welcome reappears
      await signOut(page)
      await loginFresh(page, 'superadmin@unihr.test', '/dashboard')
      await expect(welcome).toBeVisible({ timeout: 10_000 })

      // 2. Click Skip Tutorial -> persists across reload AND re-login
      await welcome.locator('[data-onboarding-action="skip"]').click()
      await expect(welcome).toBeHidden()

      await page.reload({ waitUntil: 'networkidle' })
      await page.waitForTimeout(400)
      await expect(welcome).toHaveCount(0)

      await signOut(page)
      await loginFresh(page, 'superadmin@unihr.test', '/dashboard')
      await page.waitForTimeout(400)
      await expect(welcome).toHaveCount(0)

      // 3. Replay via Learning Center -> Show Welcome Card
      await page.locator('[data-tour="learning-hub-trigger"]').click()
      const hub = page.locator('[data-learning-hub]')
      await expect(hub).toBeVisible()
      await hub.getByRole('button', { name: 'Show Welcome Card' }).click()
      await expect(hub).toBeHidden()
      await expect(welcome).toBeVisible({ timeout: 10_000 })
    } finally {
      await context.close()
    }
  })

  test('All four roles see personalized welcome at 1440px and 390px with no overflow', async ({ browser }) => {
    test.setTimeout(150_000)
    for (const role of ROLES) {
      for (const viewport of [
        { width: 1440, height: 900, label: 'desktop' },
        { width: 390, height: 844, label: 'mobile' },
      ]) {
        const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
        const page = await context.newPage()
        const consoleErrors: string[] = []
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text())
        })
        try {
          await loginFresh(page, role.email, role.landing)
          const welcome = page.locator('[data-onboarding-dialog]')
          await expect(welcome, `${role.name} ${viewport.label} welcome`).toBeVisible({ timeout: 10_000 })
          await expect(welcome).toContainText('Welcome to LEAN CUBE!')
          await expect(welcome.locator('[data-onboarding-action="start"]')).toContainText(role.startLabel)
          await assertNoHorizontalOverflow(page, `${role.name} ${viewport.label}`)
          expect(consoleErrors, `${role.name} ${viewport.label} console errors`).toEqual([])
        } finally {
          await context.close()
        }
      }
    }
  })

  test('Contextual module guide appears once after onboarding is skipped and dismisses cleanly', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    try {
      await loginFresh(page, 'hr.alpha@unihr.test', '/dashboard')
      const welcome = page.locator('[data-onboarding-dialog]')
      await expect(welcome).toBeVisible({ timeout: 10_000 })
      await welcome.locator('[data-onboarding-action="skip"]').click()

      await page.goto('/employees', { waitUntil: 'networkidle' })
      const modulePrompt = page.locator('[data-module-guide-prompt]')
      await expect(modulePrompt).toBeVisible({ timeout: 10_000 })
      await modulePrompt.getByLabel('Dismiss module tutorial suggestion').click()
      await expect(modulePrompt).toBeHidden()

      await page.reload({ waitUntil: 'networkidle' })
      await page.waitForTimeout(400)
      await expect(modulePrompt).toHaveCount(0)
    } finally {
      await context.close()
    }
  })
})
