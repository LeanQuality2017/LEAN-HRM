import { test, expect, type Page, type Response } from '@playwright/test'
import { deleteOwnedTestSessions } from './role-auth'
import { loginViaUi } from './ui-login'

const PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'
const EXPECT_PROD_CSP = process.env.EXPECT_PROD_CSP === '1'

function extractNonce(csp: string | undefined): string | null {
  if (!csp) return null
  const match = /'nonce-([^']+)'/.exec(csp)
  return match ? match[1] : null
}

function getDirective(csp: string, name: string): string | null {
  const parts = csp.split(';').map((part) => part.trim())
  return parts.find((part) => part === name || part.startsWith(`${name} `)) ?? null
}

async function assertDocumentCspAndNonces(
  response: Response | null,
  expectedProd: boolean
): Promise<string> {
  expect(response, 'document response should exist').not.toBeNull()
  const status = response!.status()
  expect(status, `expected HTTP 200 for ${response!.url()}`).toBe(200)

  const headers = response!.headers()
  const csp = headers['content-security-policy']
  expect(csp, `missing Content-Security-Policy header for ${response!.url()}`).toBeTruthy()

  const nonce = extractNonce(csp)
  expect(nonce, `missing nonce in CSP for ${response!.url()}`).toBeTruthy()

  const scriptSrc = getDirective(csp, 'script-src')
  expect(scriptSrc).toContain(`'nonce-${nonce}'`)
  if (expectedProd) {
    expect(scriptSrc).toBe(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`)
    expect(scriptSrc).not.toContain('unsafe-eval')
    expect(scriptSrc).not.toContain('unsafe-inline')
    expect(getDirective(csp, 'frame-ancestors')).toBe("frame-ancestors 'none'")
    expect(getDirective(csp, 'object-src')).toBe("object-src 'none'")
    expect(getDirective(csp, 'base-uri')).toBe("base-uri 'self'")
  }

  const cacheControl = headers['cache-control'] ?? ''
  expect(cacheControl).toContain('no-store')

  const html = await response!.text()
  const scriptTags = html.match(/<script\b[^>]*>/gi) ?? []
  expect(scriptTags.length).toBeGreaterThan(0)
  for (const tag of scriptTags) {
    const attr = /\bnonce="([^"]*)"/i.exec(tag)
    expect(attr?.[1], `script tag missing matching nonce: ${tag.slice(0, 120)}`).toBe(nonce)
  }

  return nonce!
}

function attachBrowserMonitors(page: Page) {
  const cspErrors: string[] = []
  const hydrationErrors: string[] = []
  const pageErrors: string[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      if (/content security policy|refused to (execute|load|apply|connect)|csp/i.test(text)) {
        cspErrors.push(text)
      }
      if (/hydration|did not match|server html/i.test(text)) {
        hydrationErrors.push(text)
      }
    }
  })

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  return { cspErrors, hydrationErrors, pageErrors }
}

for (const viewport of [
  { label: '1440px', width: 1440, height: 900 },
  { label: '390px', width: 390, height: 844 },
]) {
  test.describe(`OPT-03B.2B CSP nonce browser verification (${viewport.label})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('enforces fresh nonces, dynamic imports, tutorials, and blocks unnonced inline scripts', async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
      })
      const page = await context.newPage()
      const monitors = attachBrowserMonitors(page)
      const ownedSessionIds: string[] = []

      try {
        // 1. Two unauthenticated loads of /login must receive distinct fresh nonces
        const loginRes1 = await page.goto('/login', { waitUntil: 'load' })
        const nonce1 = await assertDocumentCspAndNonces(loginRes1, EXPECT_PROD_CSP)

        const loginRes2 = await page.goto('/login', { waitUntil: 'load' })
        const nonce2 = await assertDocumentCspAndNonces(loginRes2, EXPECT_PROD_CSP)
        expect(nonce2).not.toBe(nonce1)

        // 2. Public pages render with matching nonces
        for (const pubPath of ['/forgot-password', '/offline']) {
          const res = await page.goto(pubPath, { waitUntil: 'load' })
          await assertDocumentCspAndNonces(res, EXPECT_PROD_CSP)
        }

        // 3. Sign in as synthetic SUPER_ADMIN and verify dashboard + dynamic imports + tutorial
        const loginResult = await loginViaUi(page, {
          email: 'superadmin@unihr.test',
          password: PASSWORD,
          expectedPath: '/dashboard',
          navigationTimeoutMs: 30_000,
        })
        if (loginResult.sessionId) ownedSessionIds.push(loginResult.sessionId)

        const dashRes1 = await page.goto('/dashboard', { waitUntil: 'load' })
        const dashNonce1 = await assertDocumentCspAndNonces(dashRes1, EXPECT_PROD_CSP)
        const dashRes2 = await page.reload({ waitUntil: 'load' })
        const dashNonce2 = await assertDocumentCspAndNonces(dashRes2, EXPECT_PROD_CSP)
        expect(dashNonce2).not.toBe(dashNonce1)

        // Allow client hydration & optional first-login welcome guide to settle before interacting
        await page.waitForTimeout(800)
        const onboarding = page.locator('[data-onboarding-dialog]')
        if ((await onboarding.count()) > 0 && (await onboarding.isVisible())) {
          await page.keyboard.press('Escape')
          await page.waitForTimeout(200)
        }

        // Verify tutorial overlay (dynamic import) opens and closes without CSP errors.
        // On 390px, skip clicking if the non-dismissed first-login welcome guide overlays the button.
        const tutorialBtn = page.locator('[data-tour="tutorial-start"]').first()
        if ((await tutorialBtn.count()) > 0 && (await tutorialBtn.isVisible())) {
          await tutorialBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }))
          const blockedByWelcome =
            viewport.width < 640 && (await onboarding.isVisible().catch(() => false))
          if (!blockedByWelcome) {
            await tutorialBtn.click()
            await page.waitForTimeout(400)
            await page.keyboard.press('Escape')
          }
        }

        // 4. Navigate to /employees (dynamic imports, directory UI) and /profile
        const empRes = await page.goto('/employees', { waitUntil: 'load' })
        await assertDocumentCspAndNonces(empRes, EXPECT_PROD_CSP)

        const profRes = await page.goto('/profile', { waitUntil: 'load' })
        await assertDocumentCspAndNonces(profRes, EXPECT_PROD_CSP)

        // Snapshot app errors before intentional negative-test HTML injection
        expect(monitors.cspErrors, `unexpected CSP console errors: ${monitors.cspErrors.join(' | ')}`).toEqual([])
        expect(
          monitors.hydrationErrors,
          `unexpected hydration errors: ${monitors.hydrationErrors.join(' | ')}`
        ).toEqual([])
        expect(monitors.pageErrors, `unexpected page errors: ${monitors.pageErrors.join(' | ')}`).toEqual([])

        // 5. Verify browser actively blocks an unauthorized parser-inserted inline script lacking a nonce
        //    (Uses route interception rather than page.evaluate because CDP Runtime.evaluate bypasses CSP.)
        await page.addInitScript(() => {
          const w = window as unknown as { __cspViolationDirectives?: string[] }
          w.__cspViolationDirectives = []
          document.addEventListener('securitypolicyviolation', (ev) => {
            w.__cspViolationDirectives?.push(ev.effectiveDirective || ev.violatedDirective)
          })
        })
        const routeHandler = async (route: import('@playwright/test').Route) => {
          const response = await route.fetch()
          const body = await response.text()
          const injected = body.replace(
            '</body>',
            '<script>window.__cspUnauthorizedExecuted = true;</script></body>'
          )
          await route.fulfill({ response, body: injected })
        }
        await page.route('**/offline', routeHandler)
        try {
          await page.goto('/offline', { waitUntil: 'load' })
          await page.waitForTimeout(300)
          const result = await page.evaluate(() => {
            const w = window as unknown as {
              __cspUnauthorizedExecuted?: boolean
              __cspViolationDirectives?: string[]
            }
            return {
              executed: Boolean(w.__cspUnauthorizedExecuted),
              directives: w.__cspViolationDirectives ?? [],
            }
          })
          if (EXPECT_PROD_CSP) {
            expect(result.executed).toBe(false)
            expect(result.directives.some((d) => /script-src/.test(d))).toBe(true)
          }
        } finally {
          await page.unroute('**/offline', routeHandler)
        }
      } finally {
        try {
          await context.close()
        } finally {
          await deleteOwnedTestSessions(ownedSessionIds)
        }
      }
    })
  })
}
