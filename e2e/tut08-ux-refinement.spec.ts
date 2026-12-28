import { test, expect, type Page } from '@playwright/test'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'

const ROLES = [
  { name: 'SUPER_ADMIN', email: 'superadmin@unihr.test', landing: '/dashboard', tourTitle: 'LEAN CUBE dashboard tour' },
  { name: 'COMPANY_ADMIN', email: 'cadmin@unihr.test', landing: '/dashboard', tourTitle: 'Company Admin workspace tour' },
  { name: 'HR', email: 'hr.alpha@unihr.test', landing: '/dashboard', tourTitle: 'HR workspace tour' },
  { name: 'EMPLOYEE', email: 'employee@unihr.test', landing: '/dashboard', tourTitle: 'Employee self-service tour' },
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

async function startTourFromLearningHub(page: Page, tourTitle: string, expectedBtn: 'Start Tutorial' | 'Replay' = 'Start Tutorial') {
  await page.getByRole('button', { name: /Learn/i }).click()
  const hub = page.locator('[data-learning-hub]')
  await expect(hub).toBeVisible()
  const card = hub.locator('div').filter({ hasText: tourTitle }).filter({ has: page.getByRole('button', { name: new RegExp(`^${expectedBtn}$`, 'i') }) }).last()
  await card.getByRole('button', { name: new RegExp(`^${expectedBtn}$`, 'i') }).click()
}

async function dismissOnboardingIfOpen(page: Page) {
  const later = page.locator('[data-onboarding-action="remind-later"]')
  if (await later.isVisible({ timeout: 1500 }).catch(() => false)) {
    await later.click()
  }
}

async function assertNoOverflowAndInViewport(page: Page, label: string) {
  const vp = page.viewportSize()
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(overflow.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(
    overflow.clientWidth + 1
  )

  const tooltip = page.locator('[data-tutorial-tooltip]')
  if (await tooltip.isVisible().catch(() => false) && vp) {
    const box = await tooltip.boundingBox()
    if (box) {
      expect(box.x, `${label} tooltip left`).toBeGreaterThanOrEqual(0)
      expect(box.y, `${label} tooltip top`).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, `${label} tooltip right`).toBeLessThanOrEqual(vp.width + 2)
      expect(box.y + box.height, `${label} tooltip bottom`).toBeLessThanOrEqual(vp.height + 2)
    }
  }
}

test.describe('TUT-08 Tutorial UX refinement, cross-account isolation, and accessibility', () => {
  for (const vp of [
    { width: 1440, height: 900, label: '1440px' },
    { width: 390, height: 844, label: '390px' },
  ]) {
    for (const role of ROLES) {
      test(`${role.name} completes spotlight tour cleanly at ${vp.label} with Escape and Replay`, async ({
        browser,
      }) => {
        const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
        const page = await context.newPage()
        const consoleErrors: string[] = []
        const pageErrors: string[] = []
        page.on('console', (m) => {
          if (m.type() === 'error') consoleErrors.push(m.text())
        })
        page.on('pageerror', (e) => pageErrors.push(e.message))

        await loginFresh(page, role.email, role.landing)
        await dismissOnboardingIfOpen(page)

        await startTourFromLearningHub(page, role.tourTitle, 'Start Tutorial')

        const tooltip = page.locator('[data-tutorial-tooltip]')
        await expect(tooltip).toBeVisible()
        await assertNoOverflowAndInViewport(page, `${role.name} ${vp.label} step 1`)

        // Advance one step, test Back, then test Escape exits without completing
        await tooltip.getByRole('button', { name: 'Next' }).click()
        await assertNoOverflowAndInViewport(page, `${role.name} ${vp.label} step 2`)
        await tooltip.getByRole('button', { name: 'Back' }).click()
        await expect(tooltip).toContainText('Step 1 of')

        await page.keyboard.press('Escape')
        await expect(tooltip).toBeHidden()
        // Escape should NOT mark tour completed
        await startTourFromLearningHub(page, role.tourTitle, 'Start Tutorial')
        await expect(tooltip).toBeVisible()
        for (let i = 0; i < 12; i++) {
          const finishBtn = tooltip.getByRole('button', { name: 'Finish' })
          if (await finishBtn.isVisible().catch(() => false)) {
            await finishBtn.click()
            break
          }
          await tooltip.getByRole('button', { name: 'Next' }).click()
        }
        await expect(tooltip).toBeHidden()

        // Verify tour now shows Replay in Learning Center
        await page.getByRole('button', { name: /Learn/i }).click()
        const hub = page.locator('[data-learning-hub]')
        await expect(hub).toBeVisible()
        await expect(
          hub.locator('div').filter({ hasText: role.tourTitle }).filter({ has: page.getByRole('button', { name: /^Replay$/i }) }).last()
        ).toBeVisible()
        await page.keyboard.press('Escape')

        expect(consoleErrors, `${role.name} ${vp.label} consoleErrors`).toEqual([])
        expect(pageErrors, `${role.name} ${vp.label} pageErrors`).toEqual([])
        await context.close()
      })
    }
  }

  test('Tour completion is strictly account-scoped and does not bleed across same-role users', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    await loginFresh(page, 'hr.alpha@unihr.test', '/dashboard')
    await dismissOnboardingIfOpen(page)
    await startTourFromLearningHub(page, 'HR workspace tour', 'Start Tutorial')
    const tooltip = page.locator('[data-tutorial-tooltip]')
    await expect(tooltip).toBeVisible()
    for (let i = 0; i < 12; i++) {
      const finishBtn = tooltip.getByRole('button', { name: 'Finish' })
      if (await finishBtn.isVisible().catch(() => false)) {
        await finishBtn.click()
        break
      }
      await tooltip.getByRole('button', { name: 'Next' }).click()
    }
    await expect(tooltip).toBeHidden()

    // Sign out and log in as a second HR user in the SAME browser context
    await signOut(page)
    await loginFresh(page, 'hr.beta@unihr.test', '/dashboard')
    await dismissOnboardingIfOpen(page)
    await page.getByRole('button', { name: /Learn/i }).click()
    const hub = page.locator('[data-learning-hub]')
    await expect(hub).toBeVisible()
    await expect(
      hub.locator('div').filter({ hasText: 'HR workspace tour' }).filter({ has: page.getByRole('button', { name: /^Start Tutorial$/i }) }).last()
    ).toBeVisible()

    await context.close()
  })

  test('Cross-route tour launch from Learning Center waits for target readiness', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    await loginFresh(page, 'superadmin@unihr.test', '/dashboard')
    await dismissOnboardingIfOpen(page)

    await page.getByRole('button', { name: /Learn/i }).click()
    const hub = page.locator('[data-learning-hub]')
    await expect(hub).toBeVisible()

    const companiesTourCard = hub.locator('div').filter({ hasText: 'Companies overview' }).first()
    const startTourBtn = companiesTourCard.getByRole('button', { name: /Start|Replay/i }).first()
    if (await startTourBtn.isVisible().catch(() => false)) {
      await startTourBtn.click()
      await page.waitForURL((u) => u.pathname === '/companies', { timeout: 15_000 })
      await expect(page.locator('[data-tutorial-tooltip]')).toBeVisible({ timeout: 10_000 })
    }

    await context.close()
  })

  test('Mission Panel Pause, Resume, Skip Step, Back, Restart, and Exit work independently without false completion', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    await loginFresh(page, 'superadmin@unihr.test', '/dashboard')
    await dismissOnboardingIfOpen(page)

    await page.getByRole('button', { name: /Setup Guide/i }).click()
    const panel = page.locator('[data-mission-panel]')
    await expect(panel).toBeVisible()

    // Switch to Explore so we can test step controls cleanly
    await panel.locator('[data-mode-switch="explore"]').click()
    await expect(panel).toContainText('2 of 12')

    // Back -> step 1, Next -> step 2, Skip Step -> step 3
    await panel.getByRole('button', { name: 'Back' }).click()
    await expect(panel).toContainText('1 of 12')
    await panel.getByRole('button', { name: 'Next' }).click()
    await expect(panel).toContainText('2 of 12')
    await panel.getByRole('button', { name: 'Skip Step' }).click()
    await expect(panel).toContainText('3 of 12')

    // Pause -> Resume
    await panel.getByRole('button', { name: 'Pause' }).click()
    await expect(panel).toContainText('Paused')
    await panel.getByRole('button', { name: 'Resume' }).click()
    await expect(panel).not.toContainText('Paused')

    // Restart -> back to step 1
    await panel.getByRole('button', { name: 'Restart guide' }).click()
    await expect(panel).toContainText('1 of 12')

    // Exit Guide -> closes panel without completing (header Learn still shows guide in progress)
    await panel.locator('[data-mission-exit]').click()
    await expect(panel).toBeHidden()
    await expect(page.getByRole('button', { name: /Open Learning Center \(guide in progress\)/i })).toBeVisible()

    await context.close()
  })
})
