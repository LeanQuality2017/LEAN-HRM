import { test, expect } from '@playwright/test'

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page) {
  await page.setViewportSize({ width: 390, height: 780 })
  const ok = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  )
  expect(ok).toBe(true)
}

test.describe('Phase 12 Payroll Adjustments (#42)', () => {
  test.describe('COMPANY_ADMIN', () => {
    test.use({ storageState: '.playwright/auth/cadmin.json' })

    test('sees adjustment ledger, creates PENDING adjustment, requires reason to cancel, cancels cleanly, and has no 390px overflow', async ({ page }) => {
      const uniqueReason = `E2E Spot Bonus ${Date.now()}`

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })

      const section = page.getByRole('region', { name: 'Payroll Adjustments' })
      await expect(section).toBeVisible()
      await expect(section.getByRole('heading', { name: 'Payroll Adjustments' })).toBeVisible()

      // Create adjustment via UI dialog
      await section.getByRole('button', { name: /Add Adjustment/i }).click()
      const createDialog = page.getByRole('dialog', { name: 'Add Manual Payroll Adjustment' })
      await expect(createDialog).toBeVisible()
      await expect(createDialog.getByLabel('Target Month')).toHaveCount(0)
      await expect(createDialog.getByLabel('Target Year')).toHaveCount(0)

      // Pick first real employee option
      const empSelect = createDialog.getByLabel('Employee *')
      const firstEmpValue = await empSelect.locator('option').nth(1).getAttribute('value')
      expect(firstEmpValue).toBeTruthy()
      await empSelect.selectOption(firstEmpValue!)

      await createDialog.getByLabel('Adjustment Type *').selectOption('ADDITION')
      await createDialog.getByLabel('Amount (₹) *').fill('250.00')
      await createDialog.getByLabel('Reason *').fill(uniqueReason)
      await createDialog.getByRole('button', { name: 'Create Adjustment' }).click()

      await expect(createDialog).toHaveCount(0)

      // Verify row appears as PENDING
      const createdRow = section.locator('tbody tr', { hasText: uniqueReason }).first()
      await expect(createdRow).toBeVisible()
      await expect(createdRow).toContainText('PENDING')
      await expect(createdRow).toContainText('₹250.00')

      // Click Cancel on the PENDING row -> verify reason is required
      await createdRow.getByRole('button', { name: 'Cancel' }).click()
      const cancelDialog = page.getByRole('dialog', { name: 'Cancel Adjustment' })
      await expect(cancelDialog).toBeVisible()

      await cancelDialog.getByRole('button', { name: 'Confirm Cancel' }).click()
      await expect(cancelDialog.getByRole('alert')).toBeVisible()

      // Provide reason and confirm cancel -> row transitions to CANCELLED
      await cancelDialog.getByLabel('Cancellation Reason *').fill('E2E cleanup cancellation')
      await cancelDialog.getByRole('button', { name: 'Confirm Cancel' }).click()
      await expect(cancelDialog).toHaveCount(0)

      await expect(createdRow).toContainText('CANCELLED')
      await assertNoHorizontalOverflow(page)
    })
  })

  test.describe('HR', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('cannot see adjustment ledger on /payroll and is rejected (403) by adjustments API', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })
      await expect(page.getByRole('region', { name: 'Payroll Adjustments' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Add Adjustment/i })).toHaveCount(0)

      const res = await page.request.get('/api/payroll/adjustments')
      expect(res.status()).toBe(403)
    })
  })

  test.describe('MANAGER', () => {
    test.use({ storageState: '.playwright/auth/manager.json' })

    test('cannot see adjustment ledger on /payroll and is rejected (403) by adjustments API', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })
      await expect(page.getByRole('region', { name: 'Payroll Adjustments' })).toHaveCount(0)

      const res = await page.request.get('/api/payroll/adjustments')
      expect(res.status()).toBe(403)
    })
  })

  test.describe('EMPLOYEE', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('cannot see adjustment ledger on /payroll and is rejected (403) by adjustments API', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })
      await expect(page.getByRole('region', { name: 'Payroll Adjustments' })).toHaveCount(0)

      const res = await page.request.get('/api/payroll/adjustments')
      expect(res.status()).toBe(403)
    })
  })
})
