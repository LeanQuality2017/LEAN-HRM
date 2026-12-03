// Phase 5 R-35 evidence: /employees ledger polish, Decimal salary display, labelled dialogs.
// Reuses authenticated storageState from auth.setup.ts (no login loops).
// Read-only: opens Edit and Add dialogs and cancels without creating or modifying any employee.

import { test, expect } from '@playwright/test'

test.describe('Phase 5 /employees ledger', () => {
  test.describe('SUPER_ADMIN view', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('sees Salary column with rupee values, labelled Edit/Add dialogs with Cancel, and no 390px overflow', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/employees', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Salary' })).toBeVisible()

      // At least one salary cell starts with the rupee symbol
      const rupeeCell = page.locator('tbody td', { hasText: /^₹/ }).first()
      await expect(rupeeCell).toBeVisible()

      // Open Edit dialog, verify labelled fields, Cancel closes
      await page.getByRole('button', { name: 'Edit employee' }).first().click()
      const editDialog = page.getByRole('dialog', { name: 'Edit Employee' })
      await expect(editDialog).toBeVisible()
      await expect(editDialog.getByLabel('Name')).toBeVisible()
      await expect(editDialog.getByLabel('Phone')).toBeVisible()
      await expect(editDialog.getByLabel('Role')).toBeVisible()
      await expect(editDialog.getByLabel('Status')).toBeVisible()
      await expect(editDialog.getByLabel('Designation')).toBeVisible()
      await expect(editDialog.getByLabel('Base Salary (₹)')).toBeVisible()
      await editDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(editDialog).toHaveCount(0)

      // Open Add dialog, verify labelled fields, Cancel closes
      await page.getByRole('button', { name: /Add Employee/i }).click()
      const addDialog = page.getByRole('dialog', { name: 'Add Employee (with login)' })
      await expect(addDialog).toBeVisible()
      await expect(addDialog.getByLabel('Name *')).toBeVisible()
      await expect(addDialog.getByLabel('Employee Code *')).toBeVisible()
      await expect(addDialog.getByLabel('Email (login) *')).toBeVisible()
      await expect(addDialog.getByLabel('Password *')).toBeVisible()
      await expect(addDialog.getByLabel('Base Salary (₹)')).toBeVisible()
      await addDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(addDialog).toHaveCount(0)

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    })
  })

  test.describe('HR view', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('omits Salary column and Role selector per permissions, and has no 390px overflow', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/employees', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Salary' })).toHaveCount(0)

      await page.getByRole('button', { name: 'Edit employee' }).first().click()
      const editDialog = page.getByRole('dialog', { name: 'Edit Employee' })
      await expect(editDialog).toBeVisible()
      await expect(editDialog.getByLabel('Role')).toHaveCount(0)
      await editDialog.getByRole('button', { name: 'Cancel' }).click()

      await page.getByRole('button', { name: /Add Employee/i }).click()
      const addDialog = page.getByRole('dialog', { name: 'Add Employee (with login)' })
      await expect(addDialog).toBeVisible()
      await expect(addDialog.getByLabel('Role')).toHaveCount(0)
      await addDialog.getByRole('button', { name: 'Cancel' }).click()

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    })
  })
})
