import { expect, test } from '@playwright/test'

test.describe('Phase 09D fee access', () => {
  test.use({ storageState: '.playwright/auth/hr-ybw.json' })

  test('YBW HR can read collections without payment or refund actions', async ({ page }) => {
    await page.goto('/institute/fees')
    await expect(page.getByRole('heading', { name: 'Fee Collections' })).toBeVisible()
    await expect(page.getByRole('button', { name: /record payment|refund|clear cheque/i })).toHaveCount(0)
    await expect(page.getByLabel('From date')).toBeVisible()
    await expect(page.getByLabel('To date')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Fee transactions table' })).toBeVisible()
  })
})

test.describe('Phase 09D salary directory', () => {
  test.use({ storageState: '.playwright/auth/superadmin.json' })

  test('allows zoom, fits 320px and moves tab focus and selection', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/settings/payroll/salary-structures', { waitUntil: 'networkidle' })
    const tabs = page.getByRole('tablist', { name: 'Salary directory views' }).getByRole('tab')
    await expect(tabs).toHaveCount(4)
    await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute('content', /maximum-scale|user-scalable=no/)
    await page.evaluate(() => document.fonts.ready)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await tabs.first().focus()
    for (const [key, index] of [['ArrowRight', 1], ['End', 3], ['Home', 0], ['ArrowLeft', 3]] as const) {
      await page.keyboard.press(key)
      await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true')
      await expect(tabs.nth(index)).toBeFocused()
    }
  })
})
