import { test, expect } from '@playwright/test'
import { waitForLoginFormReady } from './ui-login'

test.use({ storageState: { cookies: [], origins: [] } })

test.describe('Public routes & authentication', () => {
  test('visiting / and /payroll signed out redirects to /login with Sign in heading and UniHR brand', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByText('UniHR', { exact: true }).first()).toBeVisible()

    await page.goto('/payroll')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  })

  test('visiting /forgot-password signed out is permitted', async ({ page }) => {
    const response = await page.goto('/forgot-password')
    expect(response?.status()).toBe(200)
    await expect(page).toHaveURL(/\/forgot-password/)
  })

  test('submitting an invalid password shows error feedback without crashing', async ({ page }) => {
    await waitForLoginFormReady(page, true)
    await page.locator('#email').fill('superadmin@unihr.test')
    await page.locator('#password').fill('WrongPassword!999')
    const [authRes] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/auth/callback/credentials') && r.request().method() === 'POST'
      ),
      page.getByRole('button', { name: 'Sign in' }).click(),
    ])
    expect(authRes.status()).toBe(401)

    await expect(
      page.getByRole('alert').getByText('Invalid email or password, or sign-in is not permitted from this network.')
    ).toBeVisible()
  })
})
