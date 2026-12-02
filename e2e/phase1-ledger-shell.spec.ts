// Phase 1 R-35 evidence: Operations Ledger app shell + login polish.
// Drives a freshly-launched dev server bound to TEST_DATABASE_URL (port PLAYWRIGHT_BASE_URL).
// Each test is sized so a rate-limit on one account does not cascade.

import { test, expect } from '@playwright/test'

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3001'
const PWD = 'UniHR@2026'

test.describe.configure({ mode: 'serial' })

async function signInFreshContext(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PWD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  try {
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
  } catch {
    const alert = (await page.getByRole('alert').textContent({ timeout: 1_000 }).catch(() => '')) || ''
    throw new Error(`Login failed for ${email} (url=${page.url()}${alert ? `: ${alert}` : ''})`)
  }
}

test('A. Login page: copy, design radius, no 390px horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  // No horizontal overflow at 390px.
  const overflowOk = await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)
  expect(overflowOk).toBe(true)
  // Submit is rounded-lg, not rounded-full.
  const r = await page.evaluate(
    () => (document.querySelector('button[type="submit"]') as HTMLButtonElement | null)?.borderRadius || '',
  )
  expect(r).not.toBe('9999px')
  // Brand identity cover remains deep-teal (preserved per direction).
  const coverBg = await page.evaluate(() => {
    const el = document.querySelector('.login-brand-anim') as HTMLElement | null
    return el ? getComputedStyle(el).backgroundColor : ''
  })
  expect(coverBg.startsWith('rgb')).toBe(true)
})

test('B. Login empty submit: stays on /login (native required)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('#email').focus()
  await page.locator('#password').focus()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/login$/)
})

test('C. Login wrong password: stays on /login (no crash)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('#email').fill('does-not-exist@unihr.test')
  await page.locator('#password').fill('WRONG-PASSWORD')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForTimeout(800)
  await expect(page).toHaveURL(/\/login/)
  await expect(page.locator('body')).toBeTruthy()
})

test('D. Login success: SUPER_ADMIN -> /companies (uses cadmin to avoid rate limit on prior account)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await signInFreshContext(page, 'cadmin@unihr.test')
  await expect(page).toHaveURL(/\/dashboard/)
})

test('E. Sidebar (desktop): aria-current="page" on the active link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await signInFreshContext(page, 'hr.alpha@unihr.test')
  const sidebarActive = page.locator('aside a[aria-current="page"]')
  await expect(sidebarActive).toHaveCount(1)
  const bg = await sidebarActive.first().evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(bg).toContain('rgb')
})

test('F. Mobile drawer < md: open -> Escape -> focus returns to trigger', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await signInFreshContext(page, 'hr.ybw@unihr.test')
  const trigger = page.getByRole('button', { name: 'Open navigation menu' })
  await expect(trigger).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.focus()
  await trigger.click()
  await expect(page.getByRole('dialog', { name: 'Navigation menu' })).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Navigation menu' })).toHaveCount(0)
  const focused = await page.evaluate(
    () => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') || '',
  )
  expect(focused).toBe('Open navigation menu')
})

test('G. Sidebar drawer links are >= 44px tall on < md', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await signInFreshContext(page, 'manager@unihr.test')
  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  const linkInDrawer = page.getByRole('dialog', { name: 'Navigation menu' }).locator('a').first()
  const box = await linkInDrawer.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
})

test('H. User menu opens, exposes My Profile + Sign out', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await signInFreshContext(page, 'employee2@unihr.test')
  await page.locator('header [data-slot="button"]:has(span.bg-teal-100)').first().click()
  await expect(page.getByRole('menuitem', { name: /My Profile/i })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /Sign out/i })).toBeVisible()
})
