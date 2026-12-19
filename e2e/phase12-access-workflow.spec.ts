import { test, expect } from '@playwright/test'

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page) {
  await page.setViewportSize({ width: 390, height: 780 })
  const ok = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  )
  expect(ok).toBe(true)
}

test.describe('Phase 12 Access & Workflow Hardening', () => {
  test.describe('SUPER_ADMIN', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('sees Role selector including Super Admin on /employees, consolidated /companies/[id] actions, and no self-punch on /attendance', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/employees', { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: /Add Employee/i }).click()
      const addDialog = page.getByRole('dialog', { name: 'Add Employee' })
      await expect(addDialog.getByLabel('Role')).toBeVisible()
      await addDialog.getByRole('button', { name: 'Cancel' }).click()

      await page.goto('/companies', { waitUntil: 'networkidle' })
      await page.getByRole('link', { name: /Manage & Drill Down/i }).first().click()
      await expect(page.getByRole('button', { name: 'Assign Employee', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: /Provision User/i })).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/attendance', { waitUntil: 'networkidle' })
      await expect(page.getByRole('button', { name: /Check In|Check Out|Done for today/i })).toHaveCount(0)
      await assertNoHorizontalOverflow(page)
    })
  })

  test.describe('COMPANY_ADMIN', () => {
    test.use({ storageState: '.playwright/auth/cadmin.json' })

    test('has personal punch, leave balance, and payroll access with 390px layout check', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/attendance', { waitUntil: 'networkidle' })
      await expect(page.getByRole('button', { name: /Check In|Check Out|Done for today/i })).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: 'Leave balance' })).toBeVisible()
      await expect(page.getByRole('button', { name: /Apply Leave/i })).toBeVisible()
      await expect(page.getByRole('link', { name: /Review Requests/i })).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Payroll' })).toBeVisible()
      await assertNoHorizontalOverflow(page)
    })
  })

  test.describe('HR', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('can punch, apply leave, submit work report, request regularisation, view own payslips, and access assigned company only', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/companies', { waitUntil: 'networkidle' })
      await expect(page.getByText('LQS').first()).toBeVisible()
      await expect(page.getByText('LKE')).toHaveCount(0)
      await page.getByRole('link', { name: /Manage & Drill Down/i }).first().click()
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/attendance', { waitUntil: 'networkidle' })
      await expect(page.getByRole('button', { name: /Check In|Check Out|Done for today/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /Request regularisation/i })).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: 'Leave balance' })).toBeVisible()
      await expect(page.getByRole('button', { name: /Apply Leave/i })).toBeVisible()
      // Owner-confirmed policy: HR cannot review/approve leave requests (COMPANY_ADMIN & SUPER_ADMIN only)
      await expect(page.getByRole('link', { name: /Review Requests/i })).toHaveCount(0)

      await page.goto('/work-reports?scope=mine', { waitUntil: 'networkidle' })
      await expect(page.getByRole('button', { name: /Submit EOD Report/i })).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/payroll', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Payroll' })).toBeVisible()
      await assertNoHorizontalOverflow(page)
    })
  })

  test.describe('Converted company admin', () => {
    test.use({ storageState: '.playwright/auth/manager.json' })

    test('can punch, apply leave, submit work report, request regularisation, and access /payroll', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/attendance', { waitUntil: 'networkidle' })
      await expect(page.getByRole('button', { name: /Check In|Check Out|Done for today/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /Request regularisation/i })).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: 'Leave balance' })).toBeVisible()
      await expect(page.getByRole('button', { name: /Apply Leave/i })).toBeVisible()
      await expect(page.getByRole('link', { name: /Review Requests/i })).toBeVisible()

      await page.goto('/leaves/approvals')
      await expect(page).toHaveURL(/\/leaves\/approvals/)

      await page.goto('/work-reports?scope=mine', { waitUntil: 'networkidle' })
      await expect(page.getByRole('button', { name: /Submit EOD Report/i })).toBeVisible()

      await page.goto('/payroll', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Payroll' })).toBeVisible()
      await assertNoHorizontalOverflow(page)
    })
  })
})
