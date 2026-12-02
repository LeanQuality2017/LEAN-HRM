// Phase 3 R-35 evidence: /attendance ledger polish + Regularisation UI (WO-UI-REG).
// Reuses authenticated storageState from auth.setup.ts (no login loops).

import { test, expect } from '@playwright/test'

test.describe('Phase 3 /attendance ledger and regularisation', () => {
  test.describe('EMPLOYEE view', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('submits regularisation for 6 days ago (or verifies existing), hides approvals section, and has no 390px overflow', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/attendance', { waitUntil: 'domcontentloaded' })

      await expect(page.getByRole('heading', { level: 1, name: 'Attendance' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Regularisation' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 3, name: 'My requests' })).toBeVisible()

      // Employee must NEVER see the approvals section
      await expect(page.getByRole('heading', { level: 2, name: 'Regularisation approvals' })).toHaveCount(0)

      // Wait for initial fetch to finish
      await expect(page.getByText('Loading regularisation requests...')).toHaveCount(0, { timeout: 15_000 })

      const targetDate = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)
      const existingVisible = await page.getByText('E2E regularisation').first().isVisible().catch(() => false)

      if (!existingVisible) {
        await page.getByRole('button', { name: 'Request regularisation' }).click()
        const dialog = page.getByRole('dialog', { name: 'Request regularisation' })
        await expect(dialog).toBeVisible()

        await dialog.locator('#reg-work-date').fill(targetDate)
        await dialog.locator('#reg-check-in').fill('09:30')
        await dialog.locator('#reg-check-out').fill('18:00')
        await dialog.locator('#reg-status').selectOption('PRESENT')
        await dialog.locator('#reg-reason').fill('E2E regularisation')
        await dialog.getByRole('button', { name: 'Submit request' }).click()

        // Either 201 closes dialog and refreshes list, or 409 if that date already had a different request
        await expect
          .poll(async () => {
            const count = await dialog.count()
            if (count === 0) return 'closed'
            const alertText = await dialog.getByRole('alert').textContent({ timeout: 200 }).catch(() => '')
            if (alertText && alertText.includes('already exists')) return 'duplicate'
            return 'waiting'
          }, { timeout: 15_000 })
          .not.toBe('waiting')

        if (await dialog.isVisible().catch(() => false)) {
          await dialog.getByRole('button', { name: 'Cancel' }).click()
          await expect(dialog).toHaveCount(0)
        } else {
          await expect(page.getByText('E2E regularisation').first()).toBeVisible()
          await expect(page.getByText('PENDING').first()).toBeVisible()
        }
      } else {
        await expect(page.getByText('E2E regularisation').first()).toBeVisible()
      }

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    })
  })

  test.describe('HR view', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('renders Regularisation approvals section, filter labels, and has no 390px overflow', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/attendance', { waitUntil: 'domcontentloaded' })

      await expect(page.getByRole('heading', { level: 1, name: 'Attendance' })).toBeVisible()
      await expect(page.locator('#attendance-filter-date')).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Regularisation approvals' })).toBeVisible()
      await expect(page.getByText('Loading pending approvals...')).toHaveCount(0, { timeout: 15_000 })

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    })
  })
})
