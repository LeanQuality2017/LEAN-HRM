// Phase 2 R-35 evidence: Operations Ledger /dashboard presentation across roles.
// Reuses authenticated storageState from auth.setup.ts (no login loops).

import { test, expect } from '@playwright/test'

test.describe('Phase 2 Operations Ledger /dashboard', () => {
  test.describe('HR view', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('renders single h1, Needs your action queue, Today register, and no 390px overflow', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })

      const h1 = page.locator('h1')
      await expect(h1).toHaveCount(1)
      await expect(h1).toContainText(/^(Good Morning|Good Afternoon|Good Evening|Welcome back),/)

      await expect(page.getByRole('heading', { level: 2, name: 'Needs your action' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Today' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Latest Announcements' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Notifications' })).toBeVisible()

      const main = page.locator('main')
      // Owner-confirmed policy: HR does not get leave approval queue access (COMPANY_ADMIN & SUPER_ADMIN only)
      await expect(main.locator('a[href="/leaves/approvals"]')).toHaveCount(0)
      await expect(main.locator('a[href="/work-reports"]')).toBeVisible()
      await expect(main.locator('a[href="/recruitment"]').first()).toBeVisible()
      await expect(main.getByText('Present today')).toBeVisible()
      await expect(main.getByText('Active employees')).toBeVisible()

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    })
  })

  test.describe('SUPER_ADMIN view', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('renders single h1, Needs your action queue with approvals link, and Today register', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })

      const h1 = page.locator('h1')
      await expect(h1).toHaveCount(1)
      await expect(h1).toHaveText('Owner Dashboard')
      await expect(
        page.locator('main p').filter({ hasText: /^(Good Morning|Good Afternoon|Good Evening|Welcome back),/ }).first()
      ).toBeVisible()

      await expect(page.getByRole('heading', { level: 2, name: 'Pending Action Center' })).toBeVisible()
      await expect(page.locator('main a[href="/leaves/approvals"]').first()).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Company Comparison' })).toBeVisible()
    })
  })

  test.describe('EMPLOYEE view', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('renders AttendanceWidget, My requests ledger rows, and no 390px overflow', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })

      const h1 = page.locator('h1')
      await expect(h1).toHaveCount(1)
      await expect(h1).toContainText(/^(Good Morning|Good Afternoon|Good Evening|Welcome back),/)

      const main = page.locator('main')
      await expect(main.getByText("Today's Attendance")).toBeVisible()
      await expect(main.getByRole('heading', { level: 2, name: 'My requests' })).toBeVisible()
      await expect(main.locator('a[href="/leaves"]')).toBeVisible()
      await expect(main.locator('a[href="/work-reports"]')).toBeVisible()

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    })
  })
})
