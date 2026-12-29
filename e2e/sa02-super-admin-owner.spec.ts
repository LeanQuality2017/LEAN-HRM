import { test, expect } from '@playwright/test'
import { createIsolatedRoleContext } from './role-auth'

const ACTOR_PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'

test.describe('SA-02 Independent Super Admin Owner Workflow', () => {
  test('unauthorized HR is denied /accounts and POST /api/users/super-admins', async ({ browser }) => {
    const ctx = await createIsolatedRoleContext(browser, 'hr-primary')
    const page = await ctx.newPage()

    await page.goto('/accounts', { waitUntil: 'networkidle' })
    await expect(page).toHaveURL(/\/dashboard/)

    const apiRes = await page.request.post('/api/users/super-admins', {
      data: {
        name: 'Blocked HR',
        email: `blocked.hr.${Date.now()}@unihr.test`,
        initialPassword: 'BlockedOwnerPass123!',
        currentPassword: 'AnyPassword1!',
      },
    })
    expect(apiRes.status()).toBe(403)
    await ctx.close()
  })

  test('creates independent owner, verifies password reconfirmation, login, disable/enable, and 1440px/390px layout', async ({ browser }) => {
    const actorPassword = ACTOR_PASSWORD

    const suffix = Date.now().toString().slice(-6)
    const ownerEmail = `sa02.e2e.${suffix}@unihr.test`
    const initialPassword = `OwnerInit!${suffix}9`

    const ctx = await createIsolatedRoleContext(browser, 'superadmin')
    const page = await ctx.newPage()

    // Desktop 1440px
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/accounts', { waitUntil: 'networkidle' })
    await expect(page.getByRole('heading', { level: 1, name: 'Accounts' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add Super Admin' })).toBeVisible()

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
    expect(desktopOverflow).toBe(true)

    await page.getByRole('button', { name: 'Add Super Admin' }).click()
    const dialog = page.getByRole('dialog', { name: 'Create Super Admin (Owner)' })
    await expect(dialog).toBeVisible()

    // 1. Wrong password reconfirmation must fail with alert
    await dialog.getByLabel('Full Name *').fill(`E2E Owner ${suffix}`)
    await dialog.getByLabel('Email *').fill(ownerEmail)
    await dialog.getByLabel('Initial Password *', { exact: true }).fill(initialPassword)
    await dialog.getByLabel('Confirm Initial Password *').fill(initialPassword)
    await dialog.getByLabel('Your Current Password *').fill('WrongReconfirmPass1!')
    await dialog.getByRole('button', { name: 'Create Owner Account' }).click()
    await expect(dialog.getByRole('alert')).toBeVisible()

    // 2. Correct password reconfirmation succeeds
    await dialog.getByLabel('Your Current Password *').fill(actorPassword)
    await dialog.getByRole('button', { name: 'Create Owner Account' }).click()
    await expect(dialog).toHaveCount(0)

    const row = page.locator('tr', { hasText: ownerEmail })
    await expect(row).toBeVisible()
    await expect(row.getByText(/Owner \(no employee record\)/i)).toBeVisible()
    await expect(row.getByText('Global')).toBeVisible()

    // 3. Mobile 390px overflow check on /accounts
    await page.setViewportSize({ width: 390, height: 844 })
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
    expect(mobileOverflow).toBe(true)
    await page.setViewportSize({ width: 1440, height: 900 })

    // 4. Independent owner can sign in and is prompted to change initial password
    const ownerCtx = await browser.newContext()
    const ownerPage = await ownerCtx.newPage()
    await ownerPage.goto('/login', { waitUntil: 'networkidle' })
    await ownerPage.getByLabel('Work email').fill(ownerEmail)
    await ownerPage.getByLabel('Password').fill(initialPassword)
    await ownerPage.getByRole('button', { name: 'Sign in' }).click()
    await expect(ownerPage).toHaveURL(/\/change-password/)

    // 5. Disable account via /accounts with password reconfirmation -> invalidates active owner session
    await row.getByRole('button', { name: 'Disable' }).click()
    const disableDialog = page.getByRole('dialog', { name: 'Disable Account' })
    await expect(disableDialog).toBeVisible()
    await disableDialog.getByLabel('Reason (optional)').fill('SA-02 E2E disable check')
    await disableDialog.getByLabel('Your Current Password *').fill(actorPassword)
    await disableDialog.getByRole('button', { name: 'Disable Account' }).click()
    await expect(disableDialog).toHaveCount(0)
    await expect(row.getByText('Disabled')).toBeVisible()

    const afterDisableRes = await ownerPage.request.get('/api/profile')
    expect([401, 403, 405]).toContain(afterDisableRes.status())
    await ownerPage.goto('/companies', { waitUntil: 'networkidle' })
    await expect(ownerPage).toHaveURL(/\/login/)
    await ownerCtx.close()

    // 6. Re-enable account
    await row.getByRole('button', { name: 'Enable' }).click()
    const enableDialog = page.getByRole('dialog', { name: 'Enable Account' })
    await expect(enableDialog).toBeVisible()
    await enableDialog.getByLabel('Your Current Password *').fill(actorPassword)
    await enableDialog.getByRole('button', { name: 'Enable Account' }).click()
    await expect(enableDialog).toHaveCount(0)
    await expect(row.getByText('Enabled')).toBeVisible()

    await ctx.close()
  })
})
