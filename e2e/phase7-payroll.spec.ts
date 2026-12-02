// Phase 7 R-35 evidence: /payroll and /payroll/[id]/slip ledger polish.
// Reuses authenticated storageState from auth.setup.ts (no login loops).
// Read-only on money data: no payroll generation or status transitions.

import { test, expect } from '@playwright/test'

test.describe('Phase 7 /payroll and slip ledger', () => {
  test.describe('SUPER_ADMIN view', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('sees payslips table with rupee amounts and status text, opens slip page with earnings/deductions and Net Pay, and has no 390px overflow', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Payroll' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Employee' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Net Pay' })).toBeVisible()

      // Rupee amounts and restrained status text in the payslips table
      await expect(page.locator('tbody td', { hasText: /^₹/ }).first()).toBeVisible()
      await expect(page.locator('tbody td', { hasText: /^(DRAFT|LOCKED|PROCESSED|PAID)$/ }).first()).toBeVisible()

      // Open Generate Payroll dialog, verify labelled fields, Cancel closes without generating
      await page.getByRole('button', { name: 'Generate Payroll' }).click()
      const genDialog = page.getByRole('dialog', { name: 'Generate Payroll Batch' })
      await expect(genDialog).toBeVisible()
      await expect(genDialog.getByLabel('Month')).toBeVisible()
      await expect(genDialog.getByLabel('Year')).toBeVisible()
      await genDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(genDialog).toHaveCount(0)

      // 390px no overflow on /payroll
      await page.setViewportSize({ width: 390, height: 780 })
      const payrollOverflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(payrollOverflowOk).toBe(true)

      // Open first payslip slip page
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.getByRole('link', { name: 'Payslip' }).first().click()
      await expect(page).toHaveURL(/\/payroll\/[^/]+\/slip/)

      await expect(page.getByRole('cell', { name: 'Basic Salary' })).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Allowances' })).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Gross Earnings' })).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Deductions' })).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Net Pay' })).toBeVisible()
      await expect(page.locator('tbody td', { hasText: /^₹/ }).first()).toBeVisible()

      // 390px no overflow on slip page
      await page.setViewportSize({ width: 390, height: 780 })
      const slipOverflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(slipOverflowOk).toBe(true)
    })
  })

  test.describe('EMPLOYEE view', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('sees own payslips list without Employee column or Generate button, and has no 390px overflow', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Payroll' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Employee' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Generate Payroll' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Export CSV' })).toHaveCount(0)

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    })
  })
})
