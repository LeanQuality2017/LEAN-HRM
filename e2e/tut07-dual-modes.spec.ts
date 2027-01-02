import { test, expect, type Page } from '@playwright/test'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'

async function loginAs(page: Page, email: string, expectedPath: string) {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname === expectedPath, { timeout: 30_000 })
  await page.waitForLoadState('networkidle')
}

async function assertNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(overflow.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(
    overflow.clientWidth + 1
  )
}

test.describe('TUT-07 dual modes, Leave Types nav fix & step navigator', () => {
  test('Super Admin Fresh Start Explore -> Leave Types nav -> Skip Step -> Jump -> Practice -> Pause/Resume at 1440px', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })

    try {
      // 1. Login as Super Admin -> /dashboard
      await loginAs(page, 'superadmin@unihr.test', '/dashboard')

      // 2. Choose Explore Mode on welcome card and start Fresh Start
      const welcome = page.locator('[data-onboarding-dialog]')
      await expect(welcome).toBeVisible({ timeout: 10_000 })
      await welcome.locator('[data-onboarding-mode="explore"]').click()
      await welcome.locator('[data-onboarding-action="start"]').click()

      const panel = page.locator('[data-mission-panel]')
      await expect(panel).toBeVisible({ timeout: 10_000 })
      await expect(panel).toHaveAttribute('data-learning-mode', 'explore')

      // 3. Open View All Steps and jump to Step 6 (Leave Types)
      await panel.locator('[data-mission-toggle-steps]').click()
      const checklist = panel.locator('[data-mission-checklist]')
      await expect(checklist).toBeVisible()
      await checklist.locator('[data-step-jump="fs-leave-types"]').click()

      // 4. Verify automatic navigation to /settings/leave-types and Settings nav contains Leave Types
      await page.waitForURL((url) => url.pathname === '/settings/leave-types', { timeout: 15_000 })
      const leaveTypesNav = page.locator('[data-tour="sidebar-nav"] [data-tour="nav-leave-types"]')
      await expect(leaveTypesNav).toBeVisible()

      // 5. Advance to Leave Accrual (Step 8)
      await panel.locator('[data-mission-next]').click()
      await page.waitForURL((url) => url.pathname === '/settings/leave-accrual', { timeout: 15_000 })
      await expect(panel).toContainText('8. Review Leave Accrual')

      // 6. Skip Step 8 individually -> continues to Step 9 (does NOT terminate mission)
      await panel.locator('[data-mission-skip-step]').click()
      await expect(panel).toBeVisible()
      await expect(panel).toContainText('9. Register First Employee')
      // Wait for Explore Mode auto-navigation triggered by Skip Step to finish before jumping back.
      await page.waitForURL((url) => url.pathname === '/employees/register', { timeout: 15_000 })

      // 7. Open View All Steps and verify Step 7 is marked Skipped, then return to it
      await expect(checklist.locator('[data-step-jump="fs-leave-accrual"]')).toContainText('Skipped')
      await checklist.locator('[data-step-jump="fs-leave-accrual"]').click()
      await page.waitForURL((url) => url.pathname === '/settings/leave-accrual', { timeout: 15_000 })
      await expect(panel).toContainText('Skipped')

      // 8. Switch to Practice Mode -> only the live current route (/settings/leave-accrual) verifies;
      //    unfinished steps remain unfinished (never carried over from Explore Mode).
      await panel.locator('[data-mode-switch="practice"]').click()
      await expect(panel).toHaveAttribute('data-learning-mode', 'practice')
      await expect(panel).toContainText('1 done · 0 skipped · 11 remaining')
      await expect(panel).toContainText('9. Register First Employee')

      // 9. Pause, refresh and resume
      await panel.getByRole('button', { name: 'Pause' }).click()
      await expect(panel).toContainText('Paused')
      await page.reload({ waitUntil: 'networkidle' })
      await page.locator('[data-tour="learning-hub-trigger"]').click()
      const hub = page.locator('[data-learning-hub]')
      await expect(hub).toBeVisible()
      await hub.getByRole('button', { name: /Continue Learning/i }).click()
      await expect(panel).toBeVisible()
      await expect(panel).toContainText('Fresh Start: Management Setup')

      // 10. Exit Guide -> Learning Center still shows Continue Learning
      await panel.locator('[data-mission-exit]').click()
      await expect(panel).toBeHidden()
      await page.locator('[data-tour="learning-hub-trigger"]').click()
      await expect(hub.getByRole('button', { name: /Continue Learning/i })).toBeVisible()

      await assertNoOverflow(page, 'SUPER_ADMIN TUT-07 1440px')
      expect(consoleErrors, 'console errors').toEqual([])
    } finally {
      await context.close()
    }
  })

  test('Mobile 390px renders bottom-sheet guide cleanly and hides Leave Types from non-Super-Admin', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    try {
      await loginAs(page, 'hr.alpha@unihr.test', '/dashboard')
      const welcome = page.locator('[data-onboarding-dialog]')
      await expect(welcome).toBeVisible({ timeout: 10_000 })
      await welcome.locator('[data-onboarding-action="skip"]').click()

      // Open mobile menu and verify Leave Types is NOT visible for HR
      await page.locator('[data-tour="mobile-menu"]').click()
      await page.getByRole('button', { name: 'Settings' }).click()
      await expect(page.locator('[data-tour="nav-leave-types"]')).toHaveCount(0)
      await page.getByRole('button', { name: 'Close navigation menu' }).click()

      // Open Learning Center on mobile and start a mission
      await page.locator('[data-tour="learning-hub-trigger"]').click()
      const hub = page.locator('[data-learning-hub]')
      await expect(hub).toBeVisible()
      await hub.locator('[data-hub-mode="explore"]').click()
      await hub.getByRole('button', { name: /Explore Guide/i }).first().click()
      await expect(page.locator('[data-mission-panel]')).toBeVisible({ timeout: 10_000 })
      await assertNoOverflow(page, 'HR TUT-07 390px')
    } finally {
      await context.close()
    }
  })

  test('Rapid Skip Step -> Jump back reconciles to Leave Accrual after delayed Register navigation settles', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const registerNavGateRef: { release: (() => void) | null } = { release: null }
    const registerNavGate = new Promise<void>((resolve) => {
      registerNavGateRef.release = resolve
    })
    let heldRegisterRequest = false

    try {
      await page.route('**/employees/register**', async (route) => {
        if (!heldRegisterRequest) {
          heldRegisterRequest = true
          const response = await route.fetch()
          await registerNavGate
          try {
            await route.fulfill({ response })
          } catch {
            // Navigation may have been aborted by router.push override.
          }
          return
        }
        await route.continue()
      })

      await loginAs(page, 'superadmin@unihr.test', '/dashboard')
      const welcome = page.locator('[data-onboarding-dialog]')
      await expect(welcome).toBeVisible({ timeout: 10_000 })
      await welcome.locator('[data-onboarding-mode="explore"]').click()
      await welcome.locator('[data-onboarding-action="start"]').click()

      const panel = page.locator('[data-mission-panel]')
      await expect(panel).toBeVisible({ timeout: 10_000 })
      await panel.locator('[data-mission-toggle-steps]').click()
      const checklist = panel.locator('[data-mission-checklist]')
      await expect(checklist).toBeVisible()

      await checklist.locator('[data-step-jump="fs-leave-accrual"]').click()
      await page.waitForURL((url) => url.pathname === '/settings/leave-accrual', { timeout: 15_000 })
      await expect(panel).toContainText('8. Review Leave Accrual')

      // Click Skip Step (starts delayed /employees/register push) and IMMEDIATELY jump back without waiting.
      await panel.locator('[data-mission-skip-step]').click()
      await expect(panel).toContainText('9. Register First Employee')
      await checklist.locator('[data-step-jump="fs-leave-accrual"]').click()
      await expect(panel).toContainText('8. Review Leave Accrual')

      // Release the delayed /employees/register navigation and switch to Practice Mode.
      registerNavGateRef.release?.()
      registerNavGateRef.release = null
      await panel.locator('[data-mode-switch="practice"]').click()
      await expect(panel).toHaveAttribute('data-learning-mode', 'practice')
      await expect(page).toHaveURL(/\/settings\/leave-accrual$/)
      await expect(panel).toContainText('1 done · 0 skipped · 11 remaining')
      await expect(panel).toContainText('9. Register First Employee')
      await expect(page.getByRole('heading', { level: 1, name: 'Leave Accrual' })).toBeVisible()
      const settingsGroup = page.locator('[data-tour="sidebar-nav"]').getByRole('button', { name: 'Settings' })
      const leaveAccrualNav = page.locator('[data-tour="sidebar-nav"] [data-tour="nav-leave-accrual"]')
      if (!(await leaveAccrualNav.isVisible())) {
        await settingsGroup.click()
      }
      await expect(leaveAccrualNav).toBeVisible()

      const persisted = await page.evaluate(() => {
        const entry = Object.entries(window.localStorage).find(
          ([k]) => k.includes(':super-admin-fresh-start:') && k.includes(':practice')
        )
        return entry ? JSON.parse(entry[1]) : null
      })
      expect(persisted?.completedStepIds).toContain('fs-leave-accrual')
      await page.screenshot({ path: 'test-results/opt04n9-screenshots/tut07-rapid-nav-settled.png' })
    } finally {
      registerNavGateRef.release?.()
      await context.close()
    }
  })
})
