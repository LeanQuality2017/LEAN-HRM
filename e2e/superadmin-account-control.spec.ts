import { test, expect } from '@playwright/test'

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page) {
  await page.setViewportSize({ width: 390, height: 780 })
  const ok = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  )
  expect(ok).toBe(true)
}

test.describe('Super-Admin-Only Account & Password Control', () => {
  test('login page has no self-service forgot password link and /forgot-password shows admin-managed notice', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' })
    await expect(page.getByRole('link', { name: /Forgot password/i })).toHaveCount(0)

    await page.goto('/forgot-password', { waitUntil: 'networkidle' })
    await expect(page.getByText(/managed exclusively by the Super Admin/i)).toBeVisible()
  })

  test.describe('Non-Super-Admin access restrictions & 390px /profile', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('HR cannot access /accounts, sees no /accounts nav link, and sees self-service password form with Super Admin reset notice on /profile', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/profile', { waitUntil: 'networkidle' })
      await expect(page.getByRole('link', { name: 'Accounts' })).toHaveCount(0)
      await expect(page.getByText(/Forgot your password\? Contact the Super Admin to request an administrative reset\./i)).toBeVisible()
      await expect(page.getByLabel('Current Password')).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.goto('/accounts', { waitUntil: 'networkidle' })
      await expect(page).toHaveURL(/\/dashboard/)
    })
  })

  test.describe('HR creates employee without login -> SUPER_ADMIN provisions & resets password', () => {
    test('end-to-end profile creation, provisioning, sign-in, password reset, and 390px /accounts layout', async ({ browser }) => {
      test.setTimeout(120_000)
      const suffix = Date.now().toString().slice(-6)
      const empCode = `TST-${suffix}`
      const empEmail = `acct.e2e.${suffix}@unihr.test`
      const initialPass = `InitPass!${suffix}`
      const resetPass = `ResetPass!${suffix}`

      // 1. HR creates employee profile without password
      const hrContext = await browser.newContext({ storageState: '.playwright/auth/hr-primary.json' })
      const hrPage = await hrContext.newPage()
      await hrPage.setViewportSize({ width: 1280, height: 800 })
      await hrPage.goto('/employees', { waitUntil: 'networkidle' })
      await hrPage.getByRole('button', { name: /Add Employee/i }).click()
      const addDialog = hrPage.getByRole('dialog', { name: 'Add Employee' })
      await expect(addDialog).toBeVisible()
      await expect(addDialog.getByLabel(/Password/i)).toHaveCount(0)
      await expect(addDialog.getByText(/A login account is provisioned separately by the Super Admin/i)).toBeVisible()

      await addDialog.getByLabel('Name *').fill(`E2E Account ${suffix}`)
      await addDialog.getByLabel('Employee Code *').fill(empCode)
      await addDialog.getByLabel('Email *').fill(empEmail)
      await addDialog.getByLabel('Designation').fill('Analyst')
      await addDialog.getByRole('button', { name: 'LQS' }).click()
      await addDialog.getByRole('button', { name: 'Create Employee' }).click()
      await expect(addDialog).toHaveCount(0)
      await hrPage.waitForLoadState('networkidle')
      // The new employee may be on another page in the sorted list.
      await Promise.all([
        hrPage.waitForResponse(
          (r) =>
            r.url().includes('/api/employees/directory') &&
            r.url().includes(encodeURIComponent(empCode)) &&
            r.status() === 200
        ),
        hrPage.getByLabel('Search employees', { exact: true }).fill(empCode),
      ])
      const createdRow = hrPage.getByRole('row').filter({ hasText: empCode })
      await expect(createdRow).toBeVisible()
      await expect(createdRow.getByText(/\bNo login\b/)).toBeVisible()
      await hrContext.close()

      // 2. SUPER_ADMIN visits /accounts, checks 390px layout, and provisions login
      const saContext = await browser.newContext({ storageState: '.playwright/auth/superadmin.json' })
      const saPage = await saContext.newPage()
      await saPage.setViewportSize({ width: 1280, height: 800 })
      await saPage.goto('/accounts', { waitUntil: 'networkidle' })
      await expect(saPage.getByRole('heading', { level: 1, name: 'Accounts' })).toBeVisible()
      await assertNoHorizontalOverflow(saPage)

      await saPage.setViewportSize({ width: 1280, height: 800 })
      const empRow = saPage.locator('tr', { hasText: empEmail })
      await expect(empRow).toBeVisible()
      await expect(empRow.getByText('No login')).toBeVisible()
      await empRow.getByRole('button', { name: 'Provision Login' }).click()

      const provDialog = saPage.getByRole('dialog', { name: 'Provision Login Account' })
      await expect(provDialog).toBeVisible()
      await provDialog.getByLabel('Initial Password *').fill(initialPass)
      await provDialog.getByLabel('Confirm Password *').fill(initialPass)
      await provDialog.getByRole('button', { name: 'Provision Account' }).click()
      await expect(provDialog).toHaveCount(0)
      await expect(empRow.getByRole('button', { name: 'Reset Password' })).toBeVisible()

      // 3. Provisioned user signs in with initialPass and retains an active session
      const userCtx1 = await browser.newContext()
      const userPage1 = await userCtx1.newPage()
      await userPage1.goto('/login', { waitUntil: 'networkidle' })
      await userPage1.getByLabel('Work email').fill(empEmail)
      await userPage1.getByLabel('Password').fill(initialPass)
      await userPage1.getByRole('button', { name: 'Sign in' }).click()
      await expect(userPage1).toHaveURL(/\/dashboard/)

      // Verify target user's session works before reset and tokenVersion is NOT exposed in client session
      const preResetApi = await userPage1.request.get('/api/leaves/balance')
      expect(preResetApi.status()).toBe(200)
      const sessionJson = await (await userPage1.request.get('/api/auth/session')).json()
      expect(JSON.stringify(sessionJson)).not.toContain('tokenVersion')

      // Keep an unrelated user (employee) session open to confirm it stays valid
      const otherCtx = await browser.newContext({ storageState: '.playwright/auth/employee.json' })
      const otherPage = await otherCtx.newPage()
      expect((await otherPage.request.get('/api/leaves/balance')).status()).toBe(200)

      // 4. SUPER_ADMIN resets the target user's password
      await empRow.getByRole('button', { name: 'Reset Password' }).click()
      const resetDialog = saPage.getByRole('dialog', { name: 'Reset User Password' })
      await expect(resetDialog).toBeVisible()
      await resetDialog.getByLabel('New Password *', { exact: true }).fill(resetPass)
      await resetDialog.getByLabel('Confirm New Password *').fill(resetPass)
      await resetDialog.getByRole('button', { name: 'Reset Password' }).click()
      await expect(resetDialog).toHaveCount(0)

      // 4a. Target user's already-issued session is immediately rejected on protected API and page
      const postResetApi = await userPage1.request.get('/api/leaves/balance')
      expect(postResetApi.status()).toBe(401)
      await userPage1.goto('/dashboard', { waitUntil: 'networkidle' })
      await expect(userPage1).toHaveURL(/\/login/)
      await userCtx1.close()

      // 4b. Unrelated user and SUPER_ADMIN sessions remain valid
      expect((await otherPage.request.get('/api/leaves/balance')).status()).toBe(200)
      await otherPage.goto('/dashboard', { waitUntil: 'networkidle' })
      await expect(otherPage).toHaveURL(/\/dashboard/)
      await otherCtx.close()

      await saPage.reload({ waitUntil: 'networkidle' })
      await expect(saPage.getByRole('heading', { level: 1, name: 'Accounts' })).toBeVisible()
      await saContext.close()

      // 5. Old password fails; new password succeeds
      const userCtx2 = await browser.newContext()
      const userPage2 = await userCtx2.newPage()
      await userPage2.goto('/login', { waitUntil: 'networkidle' })
      await userPage2.getByLabel('Work email').fill(empEmail)
      await userPage2.getByLabel('Password').fill(initialPass)
      await userPage2.getByRole('button', { name: 'Sign in' }).click()
      await expect(
        userPage2
          .getByRole('alert')
          .filter({ hasText: 'Invalid email or password, or sign-in is not permitted from this network.' })
      ).toBeVisible()

      await userPage2.getByLabel('Password').fill(resetPass)
      await userPage2.getByRole('button', { name: 'Sign in' }).click()
      await expect(userPage2).toHaveURL(/\/dashboard/)
      await userCtx2.close()
    })
  })
})
