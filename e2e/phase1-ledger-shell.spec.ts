// Phase 1 R-35 evidence: Operations Ledger app shell + login polish.
// Deterministic: max 1 successful login across the entire file; no rate-limit loops.

import { test, expect } from '@playwright/test'

const PWD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'

test.use({ storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })

test('1. Login page: 390px no horizontal overflow, submit button radius, brand panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()

  const overflowOk = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  )
  expect(overflowOk).toBe(true)

  const borderRadius = await page.evaluate(() => {
    const btn = document.querySelector('button[type="submit"]')
    return btn ? getComputedStyle(btn).borderRadius : ''
  })
  expect(borderRadius).not.toBe('')
  expect(borderRadius).not.toBe('0px')
  expect(borderRadius).not.toBe('9999px')

  const coverBg = await page.evaluate(() => {
    const el = document.querySelector('.login-brand-anim')
    return el ? getComputedStyle(el).backgroundColor : ''
  })
  expect(coverBg.startsWith('rgb')).toBe(true)
})

test('2. Login empty submit: stays on /login', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('3. Login wrong password: shows error alert on /login without locking seeded accounts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto('/login')
  await expect(page.locator('#email')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.locator('#email').fill('does-not-exist@unihr.test')
  await page.locator('#password').fill('WRONG-PASSWORD')
  await page.getByRole('button', { name: 'Sign in' }).click()
  const alert = page.getByRole('alert').filter({ hasText: 'Invalid email or password' })
  await expect(alert).toBeVisible({ timeout: 15_000 })
  await expect(alert).toContainText('Invalid email or password')
  await expect(page).toHaveURL(/\/login/)
})

test('4. Authenticated shell: redirect, aria-current, mobile drawer Escape focus return, user menu, sign out', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/login')
  await expect(page.locator('#email')).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.locator('#email').fill('cadmin@unihr.test')
  await page.locator('#password').fill(PWD)
  await page.getByRole('button', { name: 'Sign in' }).click()

  await page.waitForURL((url) => url.pathname === '/dashboard', { timeout: 30_000 })
  await expect(page).toHaveURL(/\/dashboard/)

  // Topbar copy uses "Companies:" instead of "Ctx:"
  await expect(page.locator('header')).toContainText('Companies:')
  await expect(page.locator('header')).not.toContainText('Ctx:')

  // Desktop sidebar marks active route with aria-current="page"
  const sidebarActive = page.locator('aside a[aria-current="page"]')
  await expect(sidebarActive).toHaveCount(1)
  await expect(sidebarActive.first()).toHaveAttribute('href', '/dashboard')

  // Mobile drawer (< md): open -> Escape -> closed -> focus returns to menu button
  await page.setViewportSize({ width: 390, height: 780 })
  const trigger = page.getByRole('button', { name: 'Open navigation menu' })
  await expect(trigger).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.focus()
  await trigger.click()

  const dialog = page.getByRole('dialog', { name: 'Navigation menu' })
  await expect(dialog).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')

  const linkBox = await dialog.locator('a').first().boundingBox()
  expect(linkBox?.height ?? 0).toBeGreaterThanOrEqual(44)

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')

  const isTriggerFocused = await trigger.evaluate((el) => document.activeElement === el)
  expect(isTriggerFocused).toBe(true)

  // User menu opens, exposes My Profile + Sign out, and Sign out returns to /login
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('header button:has(span.bg-teal-100)').first().click()
  await expect(page.getByRole('menuitem', { name: /My Profile/i })).toBeVisible()
  const signOutItem = page.getByRole('menuitem', { name: /Sign out/i })
  await expect(signOutItem).toBeVisible()
  await signOutItem.click()

  await page.waitForURL((url) => url.pathname === '/login', { timeout: 30_000 })
  await expect(page).toHaveURL(/\/login/)
})
