// Phase 4 R-35 evidence: /leaves and /leaves/approvals ledger polish.
// Reuses authenticated storageState from auth.setup.ts (no login loops).

import { test, expect } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

test.describe('Phase 4 /leaves and /leaves/approvals ledger', () => {
  test('1. Employee sees Leave balance ledger table, labelled Apply dialog, submits 45-day-ahead leave, and has no 390px overflow', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.playwright/auth/employee.json' })
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'My Leaves' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Leave balance' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Leave type' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Credited' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Used' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Pending' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Available' })).toBeVisible()

      const existingRow = page.locator('tbody tr', { hasText: 'E2E leave flow' }).first()
      const alreadyExists = (await existingRow.count()) > 0

      if (!alreadyExists) {
        const targetDate = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10)
        await page.getByRole('button', { name: /Apply Leave/i }).click()

        const dialog = page.getByRole('dialog', { name: 'Apply for Leave' })
        await expect(dialog).toBeVisible()

        // Every field has an accessible label
        await expect(dialog.getByLabel('Leave Type')).toBeVisible()
        await expect(dialog.getByLabel('From')).toBeVisible()
        await expect(dialog.getByLabel('To')).toBeVisible()
        await expect(dialog.getByLabel('Reason')).toBeVisible()

        await dialog.locator('#apply-leave-type').click()
        await page.getByRole('option').first().click()
        await dialog.locator('#apply-leave-from').fill(targetDate)
        await dialog.locator('#apply-leave-to').fill(targetDate)
        await dialog.locator('#apply-leave-reason').fill('E2E leave flow')
        await dialog.getByRole('button', { name: 'Submit Application' }).click()

        await expect(dialog).toHaveCount(0, { timeout: 15_000 })
        await expect(page.locator('tbody tr', { hasText: 'E2E leave flow' }).first()).toBeVisible()
      } else {
        await expect(existingRow).toBeVisible()
      }

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    } finally {
      await context.close()
    }
  })

  test('2. HR cannot access /leaves/approvals; COMPANY_ADMIN rejects E2E leave flow with comment (if pending), and has no 390px overflow', async ({ browser }) => {
    const hrCtx = await browser.newContext({ storageState: '.playwright/auth/hr-primary.json' })
    const hrPage = await hrCtx.newPage()
    try {
      await hrPage.goto('/leaves/approvals', { waitUntil: 'networkidle' })
      await expect(hrPage).not.toHaveURL(/\/leaves\/approvals$/)
    } finally {
      await hrCtx.close()
    }

    const context = await browser.newContext({ storageState: '.playwright/auth/cadmin.json' })
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves/approvals', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Leave Approvals' })).toBeVisible()

      const targetRow = page.locator('tbody tr', { hasText: 'E2E leave flow' }).first()
      if ((await targetRow.count()) > 0) {
        await expect(targetRow.getByRole('button', { name: 'Approve' })).toBeVisible()
        await expect(targetRow.getByRole('button', { name: 'Reject' })).toBeVisible()
        await targetRow.getByRole('button', { name: 'Reject' }).click()

        const dialog = page.getByRole('dialog', { name: 'Reject Leave' })
        await expect(dialog).toBeVisible()
        await dialog.getByLabel('Reason (sent to employee)').fill('E2E review')
        await dialog.getByRole('button', { name: 'Confirm Reject' }).click()
        await expect(dialog).toHaveCount(0, { timeout: 15_000 })
      }

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    } finally {
      await context.close()
    }
  })

  test('3. Employee sees E2E leave flow with REJECTED status text', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.playwright/auth/employee.json' })
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves', { waitUntil: 'networkidle' })

      const targetRow = page.locator('tbody tr', { hasText: 'E2E leave flow' }).first()
      await expect(targetRow).toBeVisible()
      await expect(targetRow).toContainText('REJECTED')
    } finally {
      await context.close()
    }
  })
})
