import { test, expect } from '@playwright/test'

test.describe('E01 Scoped Employee Details & Navigation', () => {
  test.describe('SUPER_ADMIN view', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('directory -> detail -> back navigation, read-only docs, Actions header, manager edit & overflow checks', async ({ page }) => {
      const consoleErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })

      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/employees', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Actions' })).toBeAttached()

      // Navigate via directory link to employee detail page
      const firstEmpLink = page.locator('tbody a[href^="/employees/"]').first()
      await expect(firstEmpLink).toBeVisible()
      const empHref = await firstEmpLink.getAttribute('href')
      expect(empHref).toMatch(/^\/employees\/[^/?]+(\?.*)?$/)
      const empId = new URL(empHref!, 'http://localhost').pathname.split('/').pop()!

      await firstEmpLink.click()
      await page.waitForURL(new RegExp(`/employees/${empId}(\\?.*)?$`))
      await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { name: 'Company Assignments' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible()

      // Document panel must be read-only (no upload form/button)
      await expect(page.getByRole('button', { name: /Upload Document/i })).toHaveCount(0)
      await expect(page.getByText(/Read-only view/i)).toBeVisible()

      // Detail page must never expose salary/statutory/bank labels
      await expect(page.getByText(/\b(Base Salary|PAN|UAN|ESIC|IFSC|Bank Account)\b/i)).toHaveCount(0)

      // Desktop 1440px overflow check
      const desktopOverflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
      expect(desktopOverflowOk).toBe(true)

      // Mobile 390px overflow check
      await page.setViewportSize({ width: 390, height: 844 })
      const mobileOverflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
      expect(mobileOverflowOk).toBe(true)

      // Back to Employees navigation
      await page.getByRole('link', { name: /Back to Employees/i }).click()
      await page.waitForURL(/\/employees$/)
      await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible()

      // Direct PATCH rejects self-reporting managerId
      const selfMgrRes = await page.request.patch(`/api/employees?id=${empId}`, {
        data: { managerId: empId },
      })
      expect(selfMgrRes.status()).toBe(400)

      // Direct PATCH rejects nonexistent managerId
      const badMgrRes = await page.request.patch(`/api/employees?id=${empId}`, {
        data: { managerId: 'nonexistent-manager-e01' },
      })
      expect(badMgrRes.status()).toBe(400)

      // Edit dialog exposes Reporting Manager selector and cancels cleanly
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.getByRole('button', { name: 'Edit employee' }).first().click()
      const editDialog = page.getByRole('dialog', { name: 'Edit Employee' })
      await expect(editDialog.getByLabel('Reporting Manager')).toBeVisible()
      await editDialog.getByRole('button', { name: 'Cancel' }).click()

      expect(consoleErrors).toEqual([])
    })
  })

  test.describe('HR view (scoped)', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('can view in-scope employee detail read-only with no salary/upload controls', async ({ page }) => {
      const consoleErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })

      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/employees', { waitUntil: 'networkidle' })
      await expect(page.getByRole('columnheader', { name: 'Salary' })).toHaveCount(0)

      const firstLink = page.locator('tbody a[href^="/employees/"]').first()
      await expect(firstLink).toBeVisible()
      await firstLink.click()
      await page.waitForURL(/\/employees\/[^/]+$/)
      await expect(page.getByRole('button', { name: /Upload Document/i })).toHaveCount(0)
      await expect(page.getByText(/\b(Base Salary|PAN|UAN|ESIC|IFSC)\b/i)).toHaveCount(0)

      await page.setViewportSize({ width: 390, height: 844 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
      expect(overflowOk).toBe(true)

      // Missing/invalid ID renders safe Not Found UI
      await page.goto('/employees/nonexistent-e01-id', { waitUntil: 'networkidle' })
      await expect(page.getByText(/This page could not be found/i)).toBeVisible()
      expect(consoleErrors.filter((e) => !e.includes('404'))).toEqual([])
    })
  })

  test.describe('COMPANY_ADMIN view (scoped)', () => {
    test.use({ storageState: '.playwright/auth/cadmin.json' })

    test('can view in-scope employee detail and gets 404 on unknown ID', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/employees', { waitUntil: 'networkidle' })
      const firstLink = page.locator('tbody a[href^="/employees/"]').first()
      await expect(firstLink).toBeVisible()
      await firstLink.click()
      await page.waitForURL(/\/employees\/[^/?]+(\?.*)?$/)
      await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('button', { name: /Upload Document/i })).toHaveCount(0)

      await page.goto('/employees/nonexistent-e01-id', { waitUntil: 'networkidle' })
      await expect(page.getByText(/This page could not be found/i)).toBeVisible()
    })
  })

  test.describe('EMPLOYEE role denial', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('is redirected away from /employees and /employees/[id] and denied PATCH', async ({ page }) => {
      await page.goto('/employees', { waitUntil: 'networkidle' })
      await expect(page).toHaveURL(/\/dashboard$/)

      await page.goto('/employees/any-id', { waitUntil: 'networkidle' })
      await expect(page).toHaveURL(/\/dashboard$/)

      const patchRes = await page.request.patch('/api/employees?id=any-id', {
        data: { managerId: 'other-id' },
      })
      expect(patchRes.status()).toBe(403)
    })
  })
})
