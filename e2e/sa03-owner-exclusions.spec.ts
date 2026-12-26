import { test, expect } from '@playwright/test'

test.describe('SA-03 Super Admin Owner UI Exclusions', () => {
  test.use({ storageState: '.playwright/auth/superadmin.json' })

  test('owner sees owner account profile and management navigation without personal Leaves/SalaryZone links at 1440px and 390px', async ({ page }) => {
    // 1440px desktop check
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/profile', { waitUntil: 'networkidle' })

    // Even for legacy employee-linked superadmin@unihr.test, /profile must render Owner Account card (NOT Employee Employment/Documents tabs)
    await expect(page.getByRole('heading', { level: 1, name: 'My Profile' })).toBeVisible()
    await expect(page.getByText('Account', { exact: true })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Documents' })).toHaveCount(0)
    await expect(page.getByText(/Use another active Super Admin account/i)).toBeVisible()

    // Sidebar omits personal SalaryZone/Leaves links, retains management links
    await expect(page.locator('a[href="/salary-zone"]')).toHaveCount(0)
    await expect(page.locator('a[href="/leaves"]')).toHaveCount(0)
    await expect(page.locator('[data-tour="nav-companies"]')).toBeVisible()
    // Navigate directly to /accounts to verify management access stays intact
    await page.goto('/accounts', { waitUntil: 'networkidle' })
    await expect(page.getByRole('heading', { level: 1, name: 'Accounts' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add Super Admin' })).toBeVisible()

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
    expect(desktopOverflow).toBe(true)

    // 390px mobile check
    await page.setViewportSize({ width: 390, height: 844 })
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
    expect(mobileOverflow).toBe(true)
  })
})
