import { expect, type Page } from '@playwright/test'

export interface UiLoginOptions {
  email: string
  password: string
  /** Exact expected destination pathname (e.g. '/dashboard'). When omitted, asserts any non-/login pathname. */
  expectedPath?: string
  callbackTimeoutMs?: number
  navigationTimeoutMs?: number
  verifySession?: boolean
  trackSession?: boolean
}

export interface UiLoginResult {
  callbackStatus: number
  finalPathname: string
  sessionEmail: string | null
  sessionId: string | null
}

function sanitizePathname(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname
  } catch {
    return '(invalid-url)'
  }
}

function parseCallbackUrlFlags(rawUrl: string | undefined, baseUrl: string): {
  hasErrorParam: boolean
  hasCsrfParam: boolean
} {
  if (!rawUrl) return { hasErrorParam: false, hasCsrfParam: false }
  try {
    const parsed = new URL(rawUrl, baseUrl)
    return {
      hasErrorParam: parsed.searchParams.has('error'),
      hasCsrfParam: parsed.searchParams.get('csrf') === 'true',
    }
  } catch {
    return {
      hasErrorParam: /(?:^|[?&])error=/.test(rawUrl),
      hasCsrfParam: /(?:^|[?&])csrf=true(?:&|$)/.test(rawUrl),
    }
  }
}

async function readSanitizedAlertText(page: Page): Promise<string> {
  try {
    const alert = page.locator('[role="alert"]:not(#__next-route-announcer__)').first()
    if (!(await alert.isVisible().catch(() => false))) return ''
    const text = (await alert.textContent({ timeout: 1_000 }).catch(() => '')) ?? ''
    return text.replace(/\s+/g, ' ').trim().slice(0, 200)
  } catch {
    return ''
  }
}

function formatDiagnostic(details: {
  stage: string
  email: string
  callbackStatus: number | null
  pathname: string
  hasErrorParam?: boolean
  hasCsrfParam?: boolean
  sessionEmailMatched?: boolean | 'skipped'
  alertText?: string
  reason?: string
}): string {
  const parts = [
    `stage=${details.stage}`,
    `email=${details.email}`,
    `callbackStatus=${details.callbackStatus ?? 'none'}`,
    `pathname=${details.pathname}`,
  ]
  if (details.hasErrorParam !== undefined) parts.push(`hasErrorParam=${details.hasErrorParam}`)
  if (details.hasCsrfParam !== undefined) parts.push(`hasCsrfParam=${details.hasCsrfParam}`)
  if (details.sessionEmailMatched !== undefined) {
    parts.push(`sessionEmailMatched=${details.sessionEmailMatched}`)
  }
  if (details.alertText) parts.push(`alert="${details.alertText}"`)
  if (details.reason) parts.push(`reason=${details.reason}`)
  return `UI login failed (${parts.join(', ')})`
}

/**
 * Navigates to /login (unless already there) and waits for explicit React hydration readiness.
 * `src/app/login/page.tsx` renders the submit button disabled until `useSyncExternalStore`
 * reports client hydration, so waiting for `#email` editable + submit button enabled
 * guarantees the form will not perform a pre-hydration native GET submit.
 */
export async function waitForLoginFormReady(page: Page, navigate = true): Promise<void> {
  if (navigate) {
    await page.goto('/login', { waitUntil: 'domcontentloaded' })
  }
  const emailInput = page.locator('#email')
  const passwordInput = page.locator('#password')
  const submitButton = page.getByRole('button', { name: 'Sign in', exact: true })

  await expect(emailInput).toBeVisible({ timeout: 30_000 })
  await expect(emailInput).toBeEditable({ timeout: 10_000 })
  await expect(passwordInput).toBeVisible({ timeout: 10_000 })
  await expect(passwordInput).toBeEditable({ timeout: 10_000 })
  await expect(submitButton).toBeEnabled({ timeout: 30_000 })
}

/**
 * Performs a deterministic UI login through /login, verifying:
 * 1. Explicit hydration readiness (never relies solely on `networkidle`)
 * 2. `POST /api/auth/callback/credentials` returns HTTP 200 without `error` or `csrf=true`
 * 3. Redirect reaches expected destination pathname
 * 4. `GET /api/auth/session` returns the expected authenticated user email
 * 5. Optional read-only `GET /api/auth/sessions` lookup returns the exact `UserSession.id`
 *    so callers can clean up only test-owned sessions.
 *
 * Diagnostics never include passwords, cookies, CSRF tokens, JWTs, headers, or raw bodies.
 */
export async function loginViaUi(page: Page, options: UiLoginOptions): Promise<UiLoginResult> {
  const {
    email,
    password,
    expectedPath,
    callbackTimeoutMs = 45_000,
    navigationTimeoutMs = 60_000,
    verifySession = true,
    trackSession = true,
  } = options

  let callbackStatus: number | null = null
  let hasErrorParam = false
  let hasCsrfParam = false

  try {
    await waitForLoginFormReady(page, true)
  } catch (err) {
    const alertText = await readSanitizedAlertText(page)
    throw new Error(
      formatDiagnostic({
        stage: 'readiness',
        email,
        callbackStatus,
        pathname: sanitizePathname(page.url()),
        alertText,
        reason: err instanceof Error ? err.name : 'readiness_error',
      })
    )
  }

  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)

  const submitButton = page.getByRole('button', { name: 'Sign in', exact: true })
  const callbackPromise = page.waitForResponse(
    (res) =>
      res.url().includes('/api/auth/callback/credentials') && res.request().method() === 'POST',
    { timeout: callbackTimeoutMs }
  )

  let callbackRes
  try {
    const [res] = await Promise.all([callbackPromise, submitButton.click()])
    callbackRes = res
    callbackStatus = res.status()
  } catch (err) {
    const alertText = await readSanitizedAlertText(page)
    throw new Error(
      formatDiagnostic({
        stage: 'callback',
        email,
        callbackStatus,
        pathname: sanitizePathname(page.url()),
        alertText,
        reason: err instanceof Error ? err.name : 'callback_timeout',
      })
    )
  }

  const callbackJson = (await callbackRes.json().catch(() => ({}))) as {
    url?: string
    error?: string
  }
  const urlFlags = parseCallbackUrlFlags(callbackJson.url, page.url())
  hasErrorParam = urlFlags.hasErrorParam
  hasCsrfParam = urlFlags.hasCsrfParam

  if (callbackStatus !== 200 || Boolean(callbackJson.error) || hasErrorParam || hasCsrfParam) {
    const alertText = await readSanitizedAlertText(page)
    throw new Error(
      formatDiagnostic({
        stage: 'callback',
        email,
        callbackStatus,
        pathname: sanitizePathname(page.url()),
        hasErrorParam,
        hasCsrfParam,
        alertText,
        reason: callbackJson.error ? 'callback_error_field' : 'callback_rejected',
      })
    )
  }

  try {
    await page.waitForURL(
      (url) =>
        expectedPath ? url.pathname === expectedPath : !url.pathname.startsWith('/login'),
      { timeout: navigationTimeoutMs }
    )
  } catch {
    const alertText = await readSanitizedAlertText(page)
    throw new Error(
      formatDiagnostic({
        stage: 'redirect',
        email,
        callbackStatus,
        pathname: sanitizePathname(page.url()),
        hasErrorParam,
        hasCsrfParam,
        alertText,
        reason: expectedPath ? `expected_${expectedPath}` : 'remained_on_login',
      })
    )
  }

  const finalPathname = sanitizePathname(page.url())
  let sessionEmail: string | null = null
  if (verifySession) {
    const sessionRes = await page.request.get('/api/auth/session')
    if (sessionRes.status() !== 200) {
      throw new Error(
        formatDiagnostic({
          stage: 'session-verify',
          email,
          callbackStatus,
          pathname: finalPathname,
          sessionEmailMatched: false,
          reason: `session_status_${sessionRes.status()}`,
        })
      )
    }
    const sessionJson = (await sessionRes.json().catch(() => ({}))) as {
      user?: { email?: string }
    }
    sessionEmail = typeof sessionJson.user?.email === 'string' ? sessionJson.user.email : null
    if (sessionEmail?.toLowerCase() !== email.toLowerCase()) {
      throw new Error(
        formatDiagnostic({
          stage: 'session-verify',
          email,
          callbackStatus,
          pathname: finalPathname,
          sessionEmailMatched: false,
          reason: sessionEmail ? 'email_mismatch' : 'missing_session_user',
        })
      )
    }
  }

  let sessionId: string | null = null
  if (trackSession) {
    // Read-only lookup: never updates lastActivityAt.
    const sessionsRes = await page.request.get('/api/auth/sessions')
    if (sessionsRes.status() === 200) {
      const sessionsJson = (await sessionsRes.json().catch(() => ({}))) as {
        ok?: boolean
        data?: { currentSession?: { sessionId?: string } | null }
      }
      sessionId = sessionsJson.data?.currentSession?.sessionId ?? null
    }
  }

  return {
    callbackStatus,
    finalPathname,
    sessionEmail,
    sessionId,
  }
}

/**
 * Revokes the current session (when tracked) via the real server endpoint and clears browser cookies.
 */
export async function revokeAndClearBrowserSession(
  page: Page,
  sessionId: string | null | undefined
): Promise<void> {
  if (sessionId) {
    await page.request
      .post(`/api/auth/sessions/${encodeURIComponent(sessionId)}/revoke`)
      .catch(() => {})
  }
  await page.context().clearCookies()
}
