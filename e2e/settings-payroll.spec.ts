import { test, expect } from '@playwright/test'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve(process.cwd(), '.playwright/screenshots/phase08b4c')

test.use({ storageState: '.playwright/auth/superadmin.json' })

test('Payroll Settings workspace — responsive, dark mode, drawer review & history (Phase 08B.4C)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/settings/payroll')
  await expect(page.getByRole('heading', { name: 'Payroll Settings' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Payroll Policy' })).toBeVisible()
  await expect(page.getByRole('tab', { name: /Change History/ })).toBeVisible()

  // Baseline Desktop Overview screenshot
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-1440-overview.png'), fullPage: true })

  // Switch to Payroll Policy tab
  await page.getByRole('tab', { name: 'Payroll Policy' }).click()
  await expect(page.getByRole('button', { name: 'Edit Payroll Policy' })).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-1440-policy.png'), fullPage: true })

  // Open Edit Payroll Policy drawer and verify Review Changes flow (read-only verification, cancel without mutating)
  await page.getByRole('button', { name: 'Edit Payroll Policy' }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button', { name: /Month-end/ }).click()
  await drawer.getByLabel(/Regularisation/i).fill('30')
  await drawer.getByLabel(/Change Reason/i).fill('Playwright verification review flow only')
  await drawer.getByRole('button', { name: 'Review Changes' }).click()
  await expect(drawer.getByRole('heading', { name: 'Review Scheduled Policy' })).toBeVisible()
  await expect(drawer.getByText('Current Value')).toBeVisible()
  await expect(drawer.getByText('Proposed Value')).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-drawer-review.png') })

  await drawer.getByRole('button', { name: 'Cancel' }).click()
  await drawer.getByRole('button', { name: 'Cancel' }).click()
  await expect(drawer).toBeHidden()

  // Switch to Change History tab
  await page.getByRole('tab', { name: /Change History/ }).click()
  await expect(page.getByRole('heading', { name: 'Change History' })).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-1440-history.png'), fullPage: true })

  // Dark theme verification
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.getByRole('tab', { name: 'Payroll Policy' }).click()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-dark-policy.png'), fullPage: true })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))

  // 1280px Desktop overflow check
  await page.setViewportSize({ width: 1280, height: 800 })
  const overflow1280 = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  expect(overflow1280).toBe(false)

  // 768px Tablet overflow check
  await page.setViewportSize({ width: 768, height: 1024 })
  const overflow768 = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  expect(overflow768).toBe(false)

  // 390px Mobile overflow check
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow390 = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  expect(overflow390).toBe(false)

  // 375px Mobile screenshot & overflow check
  await page.setViewportSize({ width: 375, height: 812 })
  const overflow375 = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  expect(overflow375).toBe(false)
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'mobile-375-policy.png'), fullPage: true })
})
