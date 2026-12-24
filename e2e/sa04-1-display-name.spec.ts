import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'
const EVIDENCE_DIR = path.resolve(process.cwd(), 'local-backup', 'sa04-1-evidence')
const GREETING = '(Good Morning|Good Afternoon|Good Evening|Welcome back)'

const ROLES = [
  { key: 'superadmin', email: 'superadmin@unihr.test', owner: true },
  { key: 'cadmin', email: 'cadmin@unihr.test', owner: false },
  { key: 'hr-primary', email: 'hr.alpha@unihr.test', owner: false },
  { key: 'employee', email: 'employee@unihr.test', owner: false },
] as const

function ensureEvidenceDir() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
}

async function loginFresh(page: Page, email: string) {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname === '/dashboard', { timeout: 30_000 })
  await page.waitForLoadState('networkidle')
}

async function signOut(page: Page) {
  await page.locator('header').getByRole('button').last().click()
  await page.getByRole('menuitem', { name: /Sign out/i }).click()
  await page.waitForURL((url) => url.pathname === '/login', { timeout: 15_000 })
  await page.waitForLoadState('networkidle')
}

async function assertNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(overflow.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(
    overflow.clientWidth + 1
  )
}

async function patchPreferredName(page: Page, preferredName: string | null) {
  const result = await page.evaluate(async (value) => {
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preferredName: value }),
    })
    return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) }
  }, preferredName)
  expect(result.ok, `PATCH preferredName failed: ${result.status} ${JSON.stringify(result.body)}`).toBe(true)
}

test.describe('SA-04.1 personalized display names and timezone-aware greetings', () => {
  test.beforeAll(() => {
    ensureEvidenceDir()
  })

  test('all four roles show timezone greeting, display name, header name, and zero overflow at 1440/390', async ({
    browser,
  }) => {
    for (const role of ROLES) {
      for (const viewport of [
        { width: 1440, height: 900, label: 'desktop' },
        { width: 390, height: 844, label: 'mobile' },
      ]) {
        const context = await browser.newContext({ viewport })
        const page = await context.newPage()
        const consoleErrors: string[] = []
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text())
        })
        try {
          await loginFresh(page, role.email)
          const welcome = page.locator('[data-onboarding-dialog]')
          if (await welcome.isVisible().catch(() => false)) {
            await welcome.locator('[data-onboarding-action="remind-later"]').click()
            await expect(welcome).toBeHidden()
          }

          const header = page.locator('header')
          if (role.owner) {
            await expect(page.locator('h1')).toHaveText('Owner Dashboard')
            const description = page
              .locator('main p')
              .filter({ hasText: new RegExp(`^${GREETING}, `) })
              .first()
            await expect(description).toBeVisible()
            const text = (await description.textContent()) ?? ''
            const matched = text.match(new RegExp(`^${GREETING}, ([^·]+) ·`))
            expect(matched, `owner greeting description: ${text}`).not.toBeNull()
            const displayName = matched?.[2]?.trim() ?? ''
            expect(displayName.length).toBeGreaterThan(0)
            await expect(header).toContainText(displayName)
          } else {
            const h1 = page.locator('h1')
            await expect(h1).toHaveCount(1)
            const text = (await h1.textContent()) ?? ''
            const matched = text.match(new RegExp(`^${GREETING}, (.+)$`))
            expect(matched, `${role.key} greeting heading: ${text}`).not.toBeNull()
            const displayName = matched?.[2]?.trim() ?? ''
            expect(displayName.length).toBeGreaterThan(0)
            await expect(header).toContainText(displayName)
          }

          await assertNoOverflow(page, `${role.key} ${viewport.label}`)
          if (
            (role.key === 'superadmin' && viewport.label === 'desktop') ||
            (role.key === 'employee' && viewport.label === 'mobile')
          ) {
            await page.screenshot({
              path: path.join(EVIDENCE_DIR, `sa04-1-${role.key}-${viewport.width}.png`),
              fullPage: true,
            })
          }
          expect(consoleErrors, `${role.key} ${viewport.label} console errors`).toEqual([])
        } finally {
          await context.close()
        }
      }
    }
  })

  test('preferred-name update refreshes greeting/header and never leaks to another account', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    try {
      await loginFresh(page, 'employee@unihr.test')
      const originalHeading = (await page.locator('h1').textContent()) ?? ''
      const originalName = originalHeading.replace(new RegExp(`^${GREETING}, `), '').trim()
      expect(originalName.length).toBeGreaterThan(0)

      const unicodePreferred = 'குமார்'
      try {
        await patchPreferredName(page, unicodePreferred)
        await page.reload({ waitUntil: 'networkidle' })
        await expect(page.locator('h1')).toContainText(unicodePreferred)
        await expect(page.locator('header')).toContainText(unicodePreferred)

        await signOut(page)
        await loginFresh(page, 'cadmin@unihr.test')
        await expect(page.locator('header')).not.toContainText(unicodePreferred)
        await expect(page.locator('h1')).not.toContainText(unicodePreferred)
        await expect(page.locator('header')).toContainText('Anjali')
        await page.screenshot({
          path: path.join(EVIDENCE_DIR, 'sa04-1-cadmin-after-employee-logout.png'),
          fullPage: true,
        })
      } finally {
        const stillEmployee = await page.locator('header').textContent().catch(() => '')
        if (!stillEmployee?.includes('Employee')) {
          await signOut(page).catch(() => {})
          await loginFresh(page, 'employee@unihr.test')
        }
        await patchPreferredName(page, null)
        await page.reload({ waitUntil: 'networkidle' })
      }

      await expect(page.locator('h1')).toContainText(originalName)
      await expect(page.locator('header')).not.toContainText(unicodePreferred)
    } finally {
      await context.close()
    }
  })
})
