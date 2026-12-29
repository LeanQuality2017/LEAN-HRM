import { test, expect, type Page } from '@playwright/test'
import { createIsolatedRoleContext } from './role-auth'
import { PrismaClient } from '@prisma/client'

const VIEWPORTS = [
  { name: '1440px', width: 1440, height: 900 },
  { name: '390px', width: 390, height: 844 },
] as const
const ROLE_PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'

function attachConsoleGuard(page: Page) {
  const errors: string[] = []
  const allowedStatuses: number[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const text = m.text()
    const match =
      /Failed to load resource: the server responded with a status of (\d+)/i.exec(text)
    if (match) {
      const status = Number(match[1])
      const idx = allowedStatuses.indexOf(status)
      if (idx !== -1) {
        allowedStatuses.splice(idx, 1)
        return
      }
    }
    errors.push(text)
  })
  return {
    errors,
    allowStatusOnce(status: number) {
      allowedStatuses.push(status)
    },
    disarm() {
      allowedStatuses.length = 0
    },
  }
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

async function createDraftViaApi(
  page: Page,
  data: Record<string, unknown>,
  currentStep = 1
): Promise<{ id: string; version: number }> {
  const res = await page.request.post('/api/employee-drafts', {
    data: { currentStep, data },
  })
  expect(res.status()).toBe(201)
  const json = (await res.json()) as { data: { id: string; version: number } }
  return json.data
}

for (const vp of VIEWPORTS) {
  test.describe(`E02C Employee Registration (${vp.name})`, () => {
    const suffix = `${vp.width}${Date.now().toString().slice(-5)}`
    const empCode = `E2CE-${suffix}`.toUpperCase()
    const email = `e2ce.${suffix}@unihr.test`
    const mobile = `+9196${suffix.slice(-8)}`
    const createdDraftIds: string[] = []
    const createdEmployeeIds: string[] = []
    const createdUserIds: string[] = []
    let createdEmployeeId: string | null = null
    let createdUserId: string | null = null

    test.afterAll(async () => {
      const dbUrl = process.env.TEST_DATABASE_URL?.trim()
      if (!dbUrl) return
      const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
      try {
        const employeeIds = [
          ...createdEmployeeIds,
          ...(createdEmployeeId ? [createdEmployeeId] : []),
        ]
        const userIds = [...createdUserIds, ...(createdUserId ? [createdUserId] : [])]
        const entityIds = [...createdDraftIds, ...employeeIds]
        if (entityIds.length > 0) {
          await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } })
        }
        if (userIds.length > 0) {
          await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } })
        }
        if (createdDraftIds.length > 0) {
          await prisma.employeeRegistrationDraft.deleteMany({ where: { id: { in: createdDraftIds } } })
        }
        if (employeeIds.length > 0) {
          await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: employeeIds } } })
          await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } })
        }
        if (userIds.length > 0) {
          await prisma.user.deleteMany({ where: { id: { in: userIds } } })
        }
      } finally {
        await prisma.$disconnect()
      }
    })

    test(`completes 5-step registration with draft resume, address sync, review/edit, and unauthorized role denial at ${vp.name}`, async ({ browser }) => {
      test.setTimeout(120_000)
      const saCtx = await createIsolatedRoleContext(browser, 'superadmin')
      const hrCtx = await createIsolatedRoleContext(browser, 'hr-primary')
      const saPage = await saCtx.newPage()
      const hrPage = await hrCtx.newPage()
      const saGuard = attachConsoleGuard(saPage)
      const hrGuard = attachConsoleGuard(hrPage)

      for (const p of [saPage, hrPage]) {
        await p.setViewportSize({ width: vp.width, height: vp.height })
      }

      const checkNoOverflow = async (p: typeof saPage) => {
        expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      }

      try {
        // 1. Unauthorized role (HR) cannot open /employees/register
        await hrPage.goto('/employees/register', { waitUntil: 'networkidle' })
        await expect(hrPage).toHaveURL(/\/dashboard/)

        // 2. Super Admin opens /employees/register and fills Step 1
        await saPage.goto('/employees/register', { waitUntil: 'networkidle' })
        await checkNoOverflow(saPage)

        await saPage.locator('#reg-employee-code').fill(empCode)
        await saPage.locator('#reg-first-name').fill('Priya')
        await saPage.locator('#reg-last-name').fill('Nair')
        await saPage.locator('#reg-dob').fill('1995-04-12')
        await expect(saPage.getByText(/\(\d+ yrs\)/)).toBeVisible()
        await saPage.locator('#reg-gender').click()
        await saPage.getByRole('option', { name: 'Female' }).click()

        // Manual Save Draft -> creates draft and updates URL with draftId
        const [createRes] = await Promise.all([
          saPage.waitForResponse((r) => r.url().endsWith('/api/employee-drafts') && r.request().method() === 'POST'),
          saPage.getByRole('button', { name: 'Save Draft' }).click(),
        ])
        expect(createRes.status()).toBe(201)
        const createJson = (await createRes.json()) as { data: { id: string } }
        const draftId = createJson.data.id
        createdDraftIds.push(draftId)
        await expect(saPage.getByText(/Saved · v\d+/)).toBeVisible()

        // 3. Navigate away and resume draft from /employees/register?draftId=...
        await saPage.goto('/employees', { waitUntil: 'networkidle' })
        await saPage.goto(`/employees/register?draftId=${draftId}`, { waitUntil: 'networkidle' })
        await expect(saPage.locator('#reg-employee-code')).toHaveValue(empCode)
        await expect(saPage.locator('#reg-first-name')).toHaveValue('Priya')

        // 4. Step 2 — Contact info + autosave failure & retry recovery
        await saPage.getByRole('button', { name: /Next/i }).click()
        await checkNoOverflow(saPage)
        let failOnce = true
        await saPage.route(`**/api/employee-drafts/${draftId}`, async (route) => {
          if (failOnce && route.request().method() === 'PATCH') {
            failOnce = false
            saGuard.allowStatusOnce(500)
            await route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'Simulated transient failure' }),
            })
            return
          }
          await route.continue()
        })
        await saPage.locator('#reg-official-email').fill(email)
        await saPage.locator('#reg-primary-mobile').fill(mobile)
        await expect(saPage.getByText(/Save failed · Retry/i)).toBeVisible()
        await saPage.getByRole('button', { name: /Save failed · Retry/i }).click()
        await expect(saPage.getByText(/Saved · v\d+/)).toBeVisible()
        await saPage.unroute(`**/api/employee-drafts/${draftId}`)
        saGuard.disarm()

        // 5. Step 3 — Addresses & Same as permanent checkbox sync + uncheck editability
        await saPage.getByRole('button', { name: /Next/i }).click()
        await checkNoOverflow(saPage)
        await saPage.locator('#reg-perm-line1').fill('25 MG Road')
        await saPage.locator('#reg-perm-city').fill('Kochi')
        await saPage.locator('#reg-perm-district').fill('Ernakulam')
        await saPage.locator('#reg-perm-state').fill('Kerala')
        await saPage.locator('#reg-perm-postal').fill('682016')
        await saPage.locator('#reg-perm-country').fill('India')

        await saPage.locator('#reg-same-address').click()
        await expect(saPage.locator('#reg-curr-line1')).toHaveValue('25 MG Road')
        await expect(saPage.locator('#reg-curr-line1')).toBeDisabled()

        await saPage.locator('#reg-same-address').click()
        await expect(saPage.locator('#reg-curr-line1')).toBeEnabled()
        await saPage.locator('#reg-curr-line1').fill('88 Marine Drive')
        await expect(saPage.locator('#reg-perm-line1')).toHaveValue('25 MG Road')

        // 6. Step 4 — Emergency Contact
        await saPage.getByRole('button', { name: /Next/i }).click()
        await checkNoOverflow(saPage)
        await saPage.locator('#reg-ec-name-0').fill('Suresh Nair')
        await saPage.locator('#reg-ec-rel-0').fill('Father')
        await saPage.locator('#reg-ec-mobile-0').fill('+919876543299')

        // 7. Step 5 — Review, Edit jump back to Step 1, return to Step 5, Register
        await saPage.getByRole('button', { name: /Next/i }).click()
        await checkNoOverflow(saPage)
        await expect(saPage.getByText(empCode)).toBeVisible()
        await expect(saPage.getByText('88 Marine Drive')).toBeVisible()

        // Edit jump to Step 1 and back to Review
        await saPage.getByRole('button', { name: 'Edit' }).first().click()
        await saPage.locator('#reg-preferred-name').fill('Pri')
        await saPage.getByRole('navigation', { name: 'Registration steps' }).getByRole('button', { name: /5|Review/ }).click()
        await expect(saPage.getByText('Pri', { exact: true })).toBeVisible()

        // Final submit
        const [submitRes] = await Promise.all([
          saPage.waitForResponse(
            (r) => /\/api\/employee-drafts\/[^/]+\/submit$/.test(r.url()) && r.request().method() === 'POST'
          ),
          saPage.getByRole('button', { name: 'Register Employee' }).click(),
        ])
        expect(submitRes.status()).toBe(201)
        const submitJson = (await submitRes.json()) as {
          data: { employeeId: string; userId: string; loginProvisioned: boolean }
        }
        createdEmployeeId = submitJson.data.employeeId
        createdUserId = submitJson.data.userId
        expect(submitJson.data.loginProvisioned).toBe(false)
        await expect(saPage.getByRole('heading', { name: 'Employee registered' })).toBeVisible()

        // Verify DB state: inactive, unprovisioned EMPLOYEE, no invitation
        const dbUrl = process.env.TEST_DATABASE_URL?.trim()
        if (dbUrl) {
          const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
          try {
            const emp = await prisma.employee.findUnique({
              where: { id: createdEmployeeId },
              include: { user: true, assignments: true },
            })
            expect(emp?.employeeCode).toBe(empCode)
            expect(emp?.preferredName).toBe('Pri')
            expect(emp?.sameAsPermanent).toBe(false)
            expect(emp?.user.role).toBe('EMPLOYEE')
            expect(emp?.user.isActive).toBe(false)
            expect(emp?.user.passwordHash).toBe('')
            expect(emp?.assignments.some((a) => a.isPrimary)).toBe(true)

            const invCount = await prisma.employeeActivationInvitation.count({
              where: { employeeId: createdEmployeeId },
            })
            expect(invCount).toBe(0)
          } finally {
            await prisma.$disconnect()
          }
        }

        expect(saGuard.errors).toEqual([])
        expect(hrGuard.errors).toEqual([])
      } finally {
        await saCtx.close()
        await hrCtx.close()
      }
    })

    test(`saves draft, logs out, logs in fresh and resumes at ${vp.name}`, async ({ browser }) => {
      test.setTimeout(120_000)
      // Independent unauthenticated context so Sign out never revokes a shared role session.
      const ctx = await browser.newContext()
      const page = await ctx.newPage()
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const guard = attachConsoleGuard(page)
      const tag = `${vp.width}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
      const code = `E2CL-${tag}`.toUpperCase()

      try {
        await page.goto('/login', { waitUntil: 'networkidle' })
        await page.locator('#email').fill('superadmin@unihr.test')
        await page.locator('#password').fill(ROLE_PASSWORD)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 30_000 })

        await page.goto('/employees/register', { waitUntil: 'networkidle' })
        await expectNoOverflow(page)
        await page.locator('#reg-employee-code').fill(code)
        await page.locator('#reg-first-name').fill('Logout')
        await page.locator('#reg-last-name').fill('Resume')
        await page.locator('#reg-dob').fill('1992-08-15')
        await page.locator('#reg-gender').click()
        await page.getByRole('option', { name: 'Female' }).click()

        const [createRes] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().endsWith('/api/employee-drafts') && r.request().method() === 'POST'
          ),
          page.getByRole('button', { name: 'Save Draft' }).click(),
        ])
        expect(createRes.status()).toBe(201)
        const createJson = (await createRes.json()) as { data: { id: string } }
        const draftId = createJson.data.id
        createdDraftIds.push(draftId)
        await expect(page.getByText(/Saved · v1/)).toBeVisible()

        await page.locator('header button:has(span.bg-teal-100)').first().click()
        await page.getByRole('menuitem', { name: /Sign out/i }).click()
        await page.waitForURL((u) => u.pathname === '/login', { timeout: 30_000 })

        await page.locator('#email').fill('superadmin@unihr.test')
        await page.locator('#password').fill(ROLE_PASSWORD)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 30_000 })

        await page.goto(`/employees/register?draftId=${encodeURIComponent(draftId)}`, {
          waitUntil: 'networkidle',
        })
        await expectNoOverflow(page)
        await expect(page.locator('#reg-employee-code')).toHaveValue(code)
        await expect(page.locator('#reg-first-name')).toHaveValue('Logout')
        await expect(page.locator('#reg-last-name')).toHaveValue('Resume')
        await expect(page.locator('#reg-dob')).toHaveValue('1992-08-15')

        const dbUrl = process.env.TEST_DATABASE_URL?.trim()
        if (dbUrl) {
          const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
          try {
            const draft = await prisma.employeeRegistrationDraft.findUnique({
              where: { id: draftId },
              select: { payload: true, status: true, version: true },
            })
            const payload = draft?.payload as
              | { employeeCode?: string; firstName?: string; lastName?: string }
              | null
            expect(draft?.status).toBe('DRAFT')
            expect(draft?.version).toBe(1)
            expect(payload?.employeeCode).toBe(code)
            expect(payload?.firstName).toBe('Logout')
            expect(payload?.lastName).toBe('Resume')
          } finally {
            await prisma.$disconnect()
          }
        }
        expect(guard.errors).toEqual([])
      } finally {
        await ctx.close()
      }
    })

    test(`same draft in two tabs surfaces conflict and reloads latest without overwriting newer data at ${vp.name}`, async ({
      browser,
    }) => {
      test.setTimeout(120_000)
      const ctx = await createIsolatedRoleContext(browser, 'superadmin')
      const pageA = await ctx.newPage()
      const pageB = await ctx.newPage()
      await pageA.setViewportSize({ width: vp.width, height: vp.height })
      await pageB.setViewportSize({ width: vp.width, height: vp.height })
      const guardA = attachConsoleGuard(pageA)
      const guardB = attachConsoleGuard(pageB)
      const tag = `${vp.width}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
      const code = `E2CC-${tag}`.toUpperCase()
      const draft = await createDraftViaApi(pageA, {
        employeeCode: code,
        firstName: 'Initial',
        lastName: `Conflict${tag}`,
      })
      createdDraftIds.push(draft.id)

      try {
        const draftUrl = `/employees/register?draftId=${encodeURIComponent(draft.id)}`
        await pageA.goto(draftUrl, { waitUntil: 'networkidle' })
        await pageB.goto(draftUrl, { waitUntil: 'networkidle' })
        await expectNoOverflow(pageA)
        await expectNoOverflow(pageB)
        await expect(pageA.locator('#reg-first-name')).toHaveValue('Initial')
        await expect(pageB.locator('#reg-first-name')).toHaveValue('Initial')

        await pageA.locator('#reg-first-name').fill('Newer')
        const newerSave = pageA.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draft.id}`) &&
            r.request().method() === 'PATCH'
        )
        await pageA.getByRole('button', { name: 'Save Draft' }).click()
        expect((await newerSave).status()).toBe(200)
        await expect(pageA.getByText(/Saved · v2/)).toBeVisible()

        await pageB.locator('#reg-first-name').fill('Stale')
        guardB.allowStatusOnce(409)
        const staleSave = pageB.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draft.id}`) &&
            r.request().method() === 'PATCH'
        )
        await pageB.getByRole('button', { name: 'Save Draft' }).click()
        expect((await staleSave).status()).toBe(409)
        await expect(
          pageB.getByRole('button', { name: /Conflict.*Reload latest/i })
        ).toBeVisible()
        await expect(pageB.getByRole('alert').filter({ hasText: /newer|updated/i })).toBeVisible()
        guardB.disarm()

        const reloadLatest = pageB.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draft.id}`) &&
            r.request().method() === 'GET'
        )
        await pageB.getByRole('button', { name: /Conflict.*Reload latest/i }).click()
        expect((await reloadLatest).status()).toBe(200)
        await expect(pageB.locator('#reg-first-name')).toHaveValue('Newer')
        await expect(pageB.getByText(/Saved · v2/)).toBeVisible()
        await expectNoOverflow(pageB)

        const dbUrl = process.env.TEST_DATABASE_URL?.trim()
        if (dbUrl) {
          const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
          try {
            const stored = await prisma.employeeRegistrationDraft.findUnique({
              where: { id: draft.id },
              select: { payload: true, version: true },
            })
            const payload = stored?.payload as { firstName?: string } | null
            expect(payload?.firstName).toBe('Newer')
            expect(stored?.version).toBe(2)
          } finally {
            await prisma.$disconnect()
          }
        }
        expect(guardA.errors).toEqual([])
        expect(guardB.errors).toEqual([])
      } finally {
        await ctx.close()
      }
    })

    test(`switching drafts during a delayed autosave keeps draft B state intact at ${vp.name}`, async ({
      browser,
    }) => {
      test.setTimeout(120_000)
      const ctx = await createIsolatedRoleContext(browser, 'superadmin')
      const page = await ctx.newPage()
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const guard = attachConsoleGuard(page)
      const tag = `${vp.width}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
      const draftA = await createDraftViaApi(page, {
        employeeCode: `E2CA-${tag}`.toUpperCase(),
        firstName: 'Alpha',
        lastName: `Draft${tag}`,
      })
      const draftB = await createDraftViaApi(page, {
        employeeCode: `E2CB-${tag}`.toUpperCase(),
        firstName: 'Bravo',
        lastName: `Draft${tag}`,
      })
      createdDraftIds.push(draftA.id, draftB.id)

      try {
        await page.goto(`/employees/register?draftId=${encodeURIComponent(draftA.id)}`, {
          waitUntil: 'networkidle',
        })
        await expectNoOverflow(page)
        await expect(page.locator('#reg-first-name')).toHaveValue('Alpha')

        let releaseDelayedA!: () => void
        const delayedGate = new Promise<void>((resolve) => {
          releaseDelayedA = resolve
        })
        let signalDelayedStart!: () => void
        const delayedStarted = new Promise<void>((resolve) => {
          signalDelayedStart = resolve
        })
        await page.route(`**/api/employee-drafts/${draftA.id}`, async (route) => {
          if (route.request().method() === 'PATCH') {
            signalDelayedStart()
            await delayedGate
            await route.continue()
            return
          }
          await route.continue()
        })

        await page.locator('#reg-first-name').fill('Alpha Delayed')
        await delayedStarted

        page.once('dialog', async (dialog) => {
          await dialog.accept()
        })
        const loadedB = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draftB.id}`) &&
            r.request().method() === 'GET'
        )
        await page
          .getByRole('button', { name: new RegExp(`Bravo Draft${tag}`) })
          .click()
        expect((await loadedB).status()).toBe(200)
        await expect(page).toHaveURL(new RegExp(encodeURIComponent(draftB.id)))
        await expect(page.locator('#reg-first-name')).toHaveValue('Bravo')
        await expect(page.getByText(/Saved · v1/)).toBeVisible()

        // Save draft B while draft A's delayed autosave is still in flight
        await page.locator('#reg-preferred-name').fill('Bravo Preferred')
        const saveB = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draftB.id}`) &&
            r.request().method() === 'PATCH'
        )
        await page.getByRole('button', { name: 'Save Draft' }).click()
        expect((await saveB).status()).toBe(200)
        await expect(page.getByText(/Saved · v2/)).toBeVisible()

        // Now let draft A's late response return; it must not touch draft B
        const delayedAResponse = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draftA.id}`) &&
            r.request().method() === 'PATCH'
        )
        releaseDelayedA()
        expect((await delayedAResponse).status()).toBe(200)
        await page.waitForTimeout(250)

        await expect(page.locator('#reg-first-name')).toHaveValue('Bravo')
        await expect(page.locator('#reg-preferred-name')).toHaveValue('Bravo Preferred')
        await expect(page).toHaveURL(new RegExp(encodeURIComponent(draftB.id)))
        await expect(page.getByText(/Saved · v2/)).toBeVisible()
        await expectNoOverflow(page)

        const dbUrl = process.env.TEST_DATABASE_URL?.trim()
        if (dbUrl) {
          const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
          try {
            const [storedA, storedB] = await Promise.all([
              prisma.employeeRegistrationDraft.findUnique({
                where: { id: draftA.id },
                select: { payload: true, version: true },
              }),
              prisma.employeeRegistrationDraft.findUnique({
                where: { id: draftB.id },
                select: { payload: true, version: true },
              }),
            ])
            const payloadA = storedA?.payload as
              | { firstName?: string; preferredName?: string }
              | null
            const payloadB = storedB?.payload as
              | { firstName?: string; preferredName?: string }
              | null
            expect(payloadA?.firstName).toBe('Alpha Delayed')
            expect(storedA?.version).toBe(2)
            expect(payloadA?.preferredName ?? '').toBe('')
            expect(payloadB?.firstName).toBe('Bravo')
            expect(payloadB?.preferredName).toBe('Bravo Preferred')
            expect(storedB?.version).toBe(2)
            expect(JSON.stringify(payloadB)).not.toContain('Alpha Delayed')
          } finally {
            await prisma.$disconnect()
          }
        }
        expect(guard.errors).toEqual([])
      } finally {
        await ctx.close()
      }
    })

    test(`failed draft switch preserves draft A and retries draft B load safely at ${vp.name}`, async ({
      browser,
    }) => {
      test.setTimeout(120_000)
      const ctx = await createIsolatedRoleContext(browser, 'superadmin')
      const page = await ctx.newPage()
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const guard = attachConsoleGuard(page)
      const tag = `${vp.width}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
      const draftA = await createDraftViaApi(page, {
        employeeCode: `E2CFA-${tag}`.toUpperCase(),
        firstName: 'Alpha',
        preferredName: 'AlphaStay',
        lastName: `Load${tag}`,
      })
      const draftB = await createDraftViaApi(page, {
        employeeCode: `E2CFB-${tag}`.toUpperCase(),
        firstName: 'Bravo',
        lastName: `Load${tag}`,
      })
      createdDraftIds.push(draftA.id, draftB.id)

      try {
        await page.goto(`/employees/register?draftId=${encodeURIComponent(draftA.id)}`, {
          waitUntil: 'networkidle',
        })
        await expectNoOverflow(page)
        await expect(page.locator('#reg-first-name')).toHaveValue('Alpha')

        let failOnce = true
        await page.route(`**/api/employee-drafts/${draftB.id}`, async (route) => {
          if (failOnce && route.request().method() === 'GET') {
            failOnce = false
            guard.allowStatusOnce(503)
            await route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'Simulated draft load failure' }),
            })
            return
          }
          await route.continue()
        })

        // Local unsaved edit on A must not be saved as a consequence of a failed switch.
        await page.locator('#reg-first-name').fill('Alpha Local')
        page.once('dialog', async (dialog) => {
          expect(dialog.message()).toMatch(/unsaved changes/i)
          await dialog.accept()
        })
        const failedLoad = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draftB.id}`) &&
            r.request().method() === 'GET'
        )
        await page
          .getByRole('button', { name: new RegExp(`Bravo Load${tag}`) })
          .click()
        expect((await failedLoad).status()).toBe(503)

        await expect(
          page.getByRole('alert').filter({ hasText: /Simulated draft load failure/i })
        ).toBeVisible()
        await expect(page.getByRole('button', { name: /Retry Loading Draft/i })).toBeVisible()
        await expect(page.getByRole('button', { name: /Save failed · Retry/i })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Retry Save' })).toHaveCount(0)
        await expect(page.locator('#reg-first-name')).toHaveValue('Alpha Local')
        await expect(page.locator('#reg-first-name')).toBeDisabled()
        expect(page.url()).toContain(encodeURIComponent(draftA.id))

        // Wait past the autosave delay to prove the failed switch never queued a save of A.
        await page.waitForTimeout(1300)
        guard.disarm()
        const dbUrl = process.env.TEST_DATABASE_URL?.trim()
        if (dbUrl) {
          const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
          try {
            const storedA = await prisma.employeeRegistrationDraft.findUnique({
              where: { id: draftA.id },
              select: { payload: true, version: true },
            })
            const payloadA = storedA?.payload as
              | { firstName?: string; preferredName?: string }
              | null
            expect(payloadA?.firstName).toBe('Alpha')
            expect(payloadA?.preferredName).toBe('AlphaStay')
            expect(storedA?.version).toBe(1)
          } finally {
            await prisma.$disconnect()
          }
        }

        const retriedLoad = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draftB.id}`) &&
            r.request().method() === 'GET'
        )
        await page.getByRole('button', { name: /Retry Loading Draft/i }).click()
        expect((await retriedLoad).status()).toBe(200)
        await expect(page).toHaveURL(new RegExp(encodeURIComponent(draftB.id)))
        await expect(page.locator('#reg-first-name')).toHaveValue('Bravo')
        await expect(page.locator('#reg-first-name')).toBeEnabled()
        await expect(page.getByText(/Saved · v1/)).toBeVisible()
        await expectNoOverflow(page)

        // Saving after retry must target B, not stale A.
        await page.locator('#reg-preferred-name').fill('Bravo Retried')
        const saveB = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draftB.id}`) &&
            r.request().method() === 'PATCH'
        )
        await page.getByRole('button', { name: 'Save Draft' }).click()
        expect((await saveB).status()).toBe(200)
        await expect(page.getByText(/Saved · v2/)).toBeVisible()

        if (dbUrl) {
          const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
          try {
            const [storedA, storedB] = await Promise.all([
              prisma.employeeRegistrationDraft.findUnique({
                where: { id: draftA.id },
                select: { payload: true, version: true },
              }),
              prisma.employeeRegistrationDraft.findUnique({
                where: { id: draftB.id },
                select: { payload: true, version: true },
              }),
            ])
            const payloadA = storedA?.payload as
              | { firstName?: string; preferredName?: string }
              | null
            const payloadB = storedB?.payload as
              | { firstName?: string; preferredName?: string }
              | null
            expect(payloadA?.firstName).toBe('Alpha')
            expect(payloadA?.preferredName).toBe('AlphaStay')
            expect(storedA?.version).toBe(1)
            expect(JSON.stringify(payloadA)).not.toContain('Bravo')
            expect(JSON.stringify(payloadA)).not.toContain('Alpha Local')
            expect(payloadB?.firstName).toBe('Bravo')
            expect(payloadB?.preferredName).toBe('Bravo Retried')
            expect(storedB?.version).toBe(2)
            expect(JSON.stringify(payloadB)).not.toContain('Alpha')
          } finally {
            await prisma.$disconnect()
          }
        }
        expect(guard.errors).toEqual([])
      } finally {
        await ctx.close()
      }
    })

    test(`rapid edits during save flush before final submission at ${vp.name}`, async ({
      browser,
    }) => {
      test.setTimeout(120_000)
      const dbUrl = process.env.TEST_DATABASE_URL?.trim()
      if (!dbUrl) throw new Error('TEST_DATABASE_URL is required')
      const ctx = await createIsolatedRoleContext(browser, 'superadmin')
      const page = await ctx.newPage()
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const guard = attachConsoleGuard(page)

      const seedPrisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
      let companyId = ''
      try {
        const company = await seedPrisma.company.findFirst({
          where: { isActive: true },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        })
        if (!company) throw new Error('Missing active company in unihr_test')
        companyId = company.id
      } finally {
        await seedPrisma.$disconnect()
      }

      const tag = `${vp.width}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
      const code = `E2CR-${tag}`.toUpperCase()
      const email = `e2cr.${tag}@unihr.test`
      const mobile = `+9197${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 10)}`
      const draft = await createDraftViaApi(
        page,
        {
          employeeCode: code,
          firstName: 'InitialFirst',
          lastName: 'RapidLast',
          dateOfBirth: '1993-05-10',
          gender: 'FEMALE',
          maritalStatus: 'SINGLE',
          bloodGroup: 'O+',
          primaryCompanyId: companyId,
          companyIds: [companyId],
          officialEmail: email,
          primaryMobile: mobile,
          permanentAddress: {
            line1: '1 Test Road',
            city: 'Chennai',
            district: 'Chennai',
            state: 'Tamil Nadu',
            postalCode: '600001',
            country: 'India',
          },
          sameAsPermanent: true,
          emergencyContacts: [
            { name: 'Emergency Contact', relationship: 'Parent', mobile: '+919800000001' },
          ],
        },
        5
      )
      createdDraftIds.push(draft.id)

      try {
        await page.goto(`/employees/register?draftId=${encodeURIComponent(draft.id)}`, {
          waitUntil: 'networkidle',
        })
        await expect(page.getByRole('heading', { name: 'Review & Register' })).toBeVisible()

        let patchCalls = 0
        let releaseFirst!: () => void
        const firstGate = new Promise<void>((resolve) => {
          releaseFirst = resolve
        })
        let signalFirstStart!: () => void
        const firstStarted = new Promise<void>((resolve) => {
          signalFirstStart = resolve
        })
        await page.route(`**/api/employee-drafts/${draft.id}`, async (route) => {
          if (route.request().method() === 'PATCH') {
            patchCalls += 1
            if (patchCalls === 1) {
              signalFirstStart()
              await firstGate
            }
            await route.continue()
            return
          }
          await route.continue()
        })

        await page.getByRole('button', { name: 'Edit' }).first().click()
        await expect(page.locator('#reg-first-name')).toHaveValue('InitialFirst')
        await page.locator('#reg-first-name').fill('Rapid First')
        await firstStarted

        // Rapid edits while the first save is deliberately in flight
        await page.locator('#reg-first-name').fill('Rapid Final')
        await page.locator('#reg-preferred-name').fill('Rapid Preferred')

        // Unsaved internal navigation is guarded while the save is still in flight
        page.once('dialog', async (dialog) => {
          expect(dialog.message()).toMatch(/unsaved changes/i)
          await dialog.dismiss()
        })
        await page.getByRole('link', { name: /Back to Employees/i }).click()
        await expect(page).toHaveURL(new RegExp(encodeURIComponent(draft.id)))
        await expect(page.locator('#reg-first-name')).toHaveValue('Rapid Final')
        await expect(page.locator('#reg-preferred-name')).toHaveValue('Rapid Preferred')

        await page
          .getByRole('navigation', { name: 'Registration steps' })
          .getByRole('button', { name: /5|Review/ })
          .click()
        await expect(page.getByRole('heading', { name: 'Review & Register' })).toBeVisible()
        await expectNoOverflow(page)

        let submitRequests = 0
        page.on('request', (req) => {
          if (
            req.method() === 'POST' &&
            req.url().endsWith(`/api/employee-drafts/${draft.id}/submit`)
          ) {
            submitRequests += 1
          }
        })
        await page.getByRole('button', { name: 'Register Employee' }).click()
        await page.waitForTimeout(250)
        expect(submitRequests).toBe(0)

        const submitResponsePromise = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/employee-drafts/${draft.id}/submit`) &&
            r.request().method() === 'POST'
        )
        releaseFirst()
        const submitResponse = await submitResponsePromise
        expect(submitResponse.status()).toBe(201)
        const submitJson = (await submitResponse.json()) as {
          data: { employeeId: string; userId: string; employeeCode: string }
        }
        expect(submitJson.data.employeeCode).toBe(code)
        createdEmployeeIds.push(submitJson.data.employeeId)
        createdUserIds.push(submitJson.data.userId)
        await expect(page.getByRole('heading', { name: 'Employee registered' })).toBeVisible()

        const verifyPrisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
        try {
          const storedDraft = await verifyPrisma.employeeRegistrationDraft.findUnique({
            where: { id: draft.id },
            select: { status: true, payload: true, convertedEmployeeId: true },
          })
          const payload = storedDraft?.payload as
            | { firstName?: string; preferredName?: string }
            | null
          expect(storedDraft?.status).toBe('CONVERTED')
          expect(storedDraft?.convertedEmployeeId).toBe(submitJson.data.employeeId)
          expect(payload?.firstName).toBe('Rapid Final')
          expect(payload?.preferredName).toBe('Rapid Preferred')

          const employee = await verifyPrisma.employee.findUnique({
            where: { id: submitJson.data.employeeId },
            select: { firstName: true, preferredName: true, employeeCode: true },
          })
          expect(employee?.firstName).toBe('Rapid Final')
          expect(employee?.preferredName).toBe('Rapid Preferred')
          expect(employee?.employeeCode).toBe(code)

          const user = await verifyPrisma.user.findUnique({
            where: { id: submitJson.data.userId },
            select: { role: true, isActive: true, passwordHash: true },
          })
          expect(user?.role).toBe('EMPLOYEE')
          expect(user?.isActive).toBe(false)
          expect(user?.passwordHash).toBe('')
        } finally {
          await verifyPrisma.$disconnect()
        }
        expect(guard.errors).toEqual([])
      } finally {
        await ctx.close()
      }
    })
  })
}
