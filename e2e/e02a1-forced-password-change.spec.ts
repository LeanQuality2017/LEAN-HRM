import { test, expect } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { hashPassword } from '../src/lib/password'

test.describe('E02A.1 Mandatory Password Change Flow', () => {
  const suffix = Date.now().toString().slice(-6)
  const email = `e02a1.forced.${suffix}@unihr.test`
  const initialPassword = 'ForcedInitialPass123!'
  const nextPassword = 'ForcedUpdatedPass456!'
  const userId = `e02a1_pw_u_${suffix}`

  test.beforeAll(async () => {
    const dbUrl = process.env.TEST_DATABASE_URL?.trim()
    if (!dbUrl) throw new Error('TEST_DATABASE_URL is required')
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
    try {
      await prisma.user.create({
        data: {
          id: userId,
          email,
          name: 'E02A1 Forced User',
          role: 'EMPLOYEE',
          passwordHash: hashPassword(initialPassword),
          isActive: true,
          mustChangePassword: true,
        },
      })
    } finally {
      await prisma.$disconnect()
    }
  })

  test.afterAll(async () => {
    const dbUrl = process.env.TEST_DATABASE_URL?.trim()
    if (!dbUrl) return
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
    try {
      await prisma.auditLog.deleteMany({ where: { userId } })
      await prisma.loginRateLimit.deleteMany({ where: { key: { startsWith: `${email}:` } } })
      await prisma.user.deleteMany({ where: { id: userId } })
    } finally {
      await prisma.$disconnect()
    }
  })

  test('redirects forced user to /change-password, blocks API, rejects reuse, fits 1440px/390px, and requires fresh login', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/login', { waitUntil: 'networkidle' })
    await page.locator('#email').fill(email)
    await page.locator('#password').fill(initialPassword)
    await page.getByRole('button', { name: 'Sign in' }).click()

    await page.waitForURL(/\/change-password$/)
    await expect(page.getByRole('heading', { level: 1, name: /Change your password/i })).toBeVisible()

    // Direct navigation to protected page redirects back to /change-password
    await page.goto('/dashboard', { waitUntil: 'networkidle' })
    await expect(page).toHaveURL(/\/change-password$/)

    // Direct API access is blocked with 403 PASSWORD_CHANGE_REQUIRED
    const blockedRes = await page.request.get('/api/employees')
    expect(blockedRes.status()).toBe(403)
    const blockedJson = (await blockedRes.json()) as { code?: string }
    expect(blockedJson.code).toBe('PASSWORD_CHANGE_REQUIRED')

    // Zero overflow at desktop 1440px
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    // Zero overflow at mobile 390px
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    // Reject reusing the current password
    await page.locator('#forced-current-password').fill(initialPassword)
    await page.locator('#forced-new-password').fill(initialPassword)
    await page.locator('#forced-confirm-password').fill(initialPassword)
    await page.getByRole('button', { name: /Update Password/i }).click()
    await expect(
      page.getByRole('alert').filter({ hasText: /different from your current password/i })
    ).toBeVisible()

    // Valid password change signs out and requires fresh login
    await page.locator('#forced-new-password').fill(nextPassword)
    await page.locator('#forced-confirm-password').fill(nextPassword)
    await page.getByRole('button', { name: /Update Password/i }).click()
    await page.waitForURL(/\/login$/)

    // Sign in with new password now reaches /dashboard normally
    await page.locator('#email').fill(email)
    await page.locator('#password').fill(nextPassword)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(/\/dashboard$/)
  })
})
