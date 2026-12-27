import { test, expect } from '@playwright/test'
import crypto from 'node:crypto'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { hashPassword } from '@/lib/password'
import { ROLES } from '@/lib/constants'
import { generateTotpCode } from '@/lib/security/mfa'

const AUTH_SUPER_ADMIN = path.resolve(process.cwd(), '.playwright/auth/superadmin.json')
const SYNTH_EMAIL = `dep01c2_e2e_${Date.now()}@unihr.test`
const SYNTH_PASSWORD = `SynthMfa_${crypto.randomBytes(6).toString('hex')}!9`

const testDbUrl = process.env.TEST_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim()
const prisma = new PrismaClient(
  testDbUrl ? { datasources: { db: { url: testDbUrl } } } : undefined
)

test.describe('DEP-01C.2 Super Admin MFA UI & End-to-End Authentication', () => {
  let synthUserId = ''

  test.beforeAll(async () => {
    const created = await prisma.user.create({
      data: {
        email: SYNTH_EMAIL,
        name: 'Synthetic MFA Owner',
        passwordHash: hashPassword(SYNTH_PASSWORD),
        role: ROLES.SUPER_ADMIN,
        isActive: true,
        mustChangePassword: false,
      },
      select: { id: true },
    })
    synthUserId = created.id
  })

  test.afterAll(async () => {
    if (synthUserId) {
      await prisma.auditLog.deleteMany({ where: { userId: synthUserId } }).catch(() => {})
      await prisma.userMfaRecoveryCode.deleteMany({ where: { userId: synthUserId } }).catch(() => {})
      await prisma.userMfaFactor.deleteMany({ where: { userId: synthUserId } }).catch(() => {})
      await prisma.user.deleteMany({ where: { id: synthUserId } }).catch(() => {})
    }
    await prisma.$disconnect()
  })

  test('renders Two-Factor Authentication card cleanly on desktop and mobile with zero overflow', async ({
    browser,
  }) => {
    const context = await browser.newContext({ storageState: AUTH_SUPER_ADMIN })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport)
      await page.goto('/profile', { waitUntil: 'networkidle' })

      await expect(page.getByText('Two-Factor Authentication (Authenticator App)')).toBeVisible()
      await expect(page.getByRole('button', { name: /Set up authenticator|Replace authenticator/i })).toBeVisible()

      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
      )
      expect(hasOverflow, `Horizontal overflow at ${viewport.width}px`).toBe(false)

      const storageDump = await page.evaluate(() => ({
        local: JSON.stringify(window.localStorage),
        session: JSON.stringify(window.sessionStorage),
      }))
      expect(storageDump.local).not.toContain('otpauth://')
      expect(storageDump.session).not.toContain('otpauth://')
    }

    expect(consoleErrors).toEqual([])
    await context.close()
  })

  test('full synthetic Owner MFA lifecycle: QR setup, OTP confirm, session rotation, replay block, recovery-code login', async ({
    browser,
  }) => {
    test.setTimeout(120_000)
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    // 1. Fresh login as synthetic independent SUPER_ADMIN (no Employee record)
    await page.goto('/login', { waitUntil: 'networkidle' })
    await page.locator('#email').fill(SYNTH_EMAIL)
    await page.locator('#password').fill(SYNTH_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 30_000 })

    // 2. Navigate to /profile and initiate password-reconfirmed MFA enrollment
    await page.goto('/profile', { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Set up authenticator' }).click()
    await page.locator('#mfa-setup-password').fill(SYNTH_PASSWORD)
    await page.getByRole('button', { name: 'Continue' }).click()

    // 3. Verify local PNG QR code rendered (no external QR requests) + manual setup key + otpauth link
    const qrImg = page.getByAltText('Authenticator setup QR code')
    await expect(qrImg).toBeVisible()
    const qrSrc = await qrImg.getAttribute('src')
    expect(qrSrc?.startsWith('data:image/png;base64,')).toBe(true)
    const qrWidth = await qrImg.evaluate((el) => (el as HTMLImageElement).naturalWidth)
    expect(qrWidth).toBeGreaterThan(0)

    const otpLink = page.getByRole('link', { name: 'Open in authenticator app' })
    await expect(otpLink).toBeVisible()

    // Extract secret strictly in-memory inside the test (never logged)
    const manualKeyText = (await page.locator('code').first().textContent())?.replace(/\s+/g, '') ?? ''
    expect(manualKeyText.length).toBeGreaterThanOrEqual(16)

    // Check 390px mobile overflow during active QR enrollment
    await page.setViewportSize({ width: 390, height: 844 })
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    )
    expect(mobileOverflow).toBe(false)
    await page.setViewportSize({ width: 1440, height: 900 })

    // 4. Verify enrollment with real RFC 6238 TOTP code & capture single-use recovery codes
    const enrollmentCode = generateTotpCode(manualKeyText)
    await page.locator('#mfa-verify-code').fill(enrollmentCode)
    await page.getByRole('button', { name: 'Verify & enable' }).click()

    await expect(page.getByText('Save these single-use recovery codes now (shown once)')).toBeVisible()
    // Ensure zero error alerts (ignoring Next.js's empty route-announcer role="alert")
    await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Sign in again' })).toBeVisible()
    const recoveryElements = page.locator('div.font-mono div.tracking-wider')
    await expect(recoveryElements).toHaveCount(10)
    const firstRecoveryCode = ((await recoveryElements.nth(0).textContent()) ?? '').trim()
    expect(firstRecoveryCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)

    // Verify 390px mobile layout with recovery codes + reauthentication guidance visible
    await page.setViewportSize({ width: 390, height: 844 })
    const postEnableOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    )
    expect(postEnableOverflow).toBe(false)
    const postEnableStorage = await page.evaluate(() => ({
      local: JSON.stringify(window.localStorage),
      session: JSON.stringify(window.sessionStorage),
    }))
    expect(postEnableStorage.local).not.toContain(firstRecoveryCode)
    expect(postEnableStorage.session).not.toContain(firstRecoveryCode)
    await page.setViewportSize({ width: 1440, height: 900 })

    // 5. Verify existing session was invalidated (tokenVersion incremented) -> redirected to /login
    await page.goto('/dashboard', { waitUntil: 'networkidle' })
    await page.waitForURL((u) => u.pathname === '/login', { timeout: 20_000 })

    // 6. Fresh login prompts for MFA after password succeeds
    await page.locator('#email').fill(SYNTH_EMAIL)
    await page.locator('#password').fill(SYNTH_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()

    const totpInput = page.locator('#totpCode')
    await expect(totpInput).toBeVisible()

    // 7. Reject invalid OTP
    await totpInput.fill('000000')
    await page.getByRole('button', { name: 'Verify and sign in' }).click()
    await expect(
      page.getByRole('alert').filter({ hasText: /Invalid or expired verification code/i })
    ).toBeVisible()

    // 8. Reject replayed enrollment OTP (same 30s step)
    await totpInput.fill(enrollmentCode)
    await page.getByRole('button', { name: 'Verify and sign in' }).click()
    await expect(
      page.getByRole('alert').filter({ hasText: /Invalid or expired verification code/i })
    ).toBeVisible()

    // 9. Authenticate cleanly using a single-use recovery code
    await page.getByRole('button', { name: 'Use recovery code' }).click()
    await page.locator('#recoveryCode').fill(firstRecoveryCode)
    await page.getByRole('button', { name: 'Verify and sign in' }).click()
    await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 30_000 })

    // Verify recovery code count decremented to 9 in DB
    const remaining = await prisma.userMfaRecoveryCode.count({
      where: { userId: synthUserId, usedAt: null },
    })
    expect(remaining).toBe(9)

    await context.close()
  })
})
