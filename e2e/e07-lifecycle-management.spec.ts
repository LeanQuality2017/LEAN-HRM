import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'
import { deleteOwnedTestSessions } from './role-auth'
import { loginViaUi, revokeAndClearBrowserSession, waitForLoginFormReady } from './ui-login'
import { hashPassword } from '../src/lib/password'
import { generateInvitationToken } from '../src/lib/employees/activation'
import { todayISO } from '../src/lib/constants'

const VIEWPORTS = [
  { name: '1440px', width: 1440, height: 900 },
  { name: '390px', width: 390, height: 844 },
] as const

const TEST_PW = 'UniHR@2026'
const NEW_REJOIN_PW = 'RejoinPass@2026!'

async function login(
  page: Page,
  email: string,
  password: string,
  ownedSessionIds: string[]
): Promise<string | null> {
  const result = await loginViaUi(page, {
    email,
    password,
    callbackTimeoutMs: 45_000,
    navigationTimeoutMs: 60_000,
  })
  if (result.sessionId) ownedSessionIds.push(result.sessionId)
  return result.sessionId
}

async function checkNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  )
  expect(overflow).toBe(false)
}

test.describe('E07.2 Employee Lifecycle Closure (1440px & 390px)', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e072_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []

  let companyAId = ''
  let companyBId = ''
  let saUserId = ''
  let saEmail = ''
  let caEmail = ''
  let hrEmail = ''

  test.beforeAll(async () => {
    const companies = await prisma.company.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      take: 2,
    })
    if (companies.length < 2) throw new Error('Need 2 active companies in unihr_test')
    companyAId = companies[0].id
    companyBId = companies[1].id

    const pwHash = hashPassword(TEST_PW)
    saEmail = `sa_${suffix}@test.local`
    const sa = await prisma.user.create({
      data: {
        email: saEmail,
        name: 'SA E072 Browser',
        passwordHash: pwHash,
        role: 'SUPER_ADMIN',
        isActive: true,
        mustChangePassword: false,
      },
    })
    saUserId = sa.id
    createdUserIds.push(sa.id)

    caEmail = `ca_${suffix}@test.local`
    const ca = await prisma.user.create({
      data: {
        email: caEmail,
        name: 'CA E072 Browser',
        passwordHash: pwHash,
        role: 'COMPANY_ADMIN',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: [{ companyId: companyAId }, { companyId: companyBId }] },
      },
    })
    createdUserIds.push(ca.id)

    hrEmail = `hr_${suffix}@test.local`
    const hr = await prisma.user.create({
      data: {
        email: hrEmail,
        name: 'HR E072 Browser',
        passwordHash: pwHash,
        role: 'HR',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: [{ companyId: companyAId }, { companyId: companyBId }] },
      },
    })
    createdUserIds.push(hr.id)
  })

  test.afterAll(async () => {
    await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.employeeActivationInvitation.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeExitRecord.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeResignationRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.probationActionRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeProbationHistory.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.userCompanyScope.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.$disconnect()
  })

  for (const vp of VIEWPORTS) {
    test(`full E07.2 lifecycle & rejoin->E02B activation (${vp.name})`, async ({ page, browser }) => {
      test.setTimeout(150_000)
      const consoleErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })
      page.on('dialog', (d) => d.accept('E07.2 verified reason'))

      const tag = `${suffix}_${vp.width}`
      const pwHash = hashPassword(TEST_PW)
      const empEmail = `emp_${tag}@test.local`
      const empUser = await prisma.user.create({
        data: {
          email: empEmail,
          name: `Kiran ${vp.name}`,
          passwordHash: pwHash,
          role: 'EMPLOYEE',
          isActive: true,
          mustChangePassword: false,
        },
      })
      createdUserIds.push(empUser.id)

      const emp = await prisma.employee.create({
        data: {
          userId: empUser.id,
          employeeCode: `E72${vp.width}${suffix.slice(-4)}`.toUpperCase(),
          designation: 'Analyst',
          probationStatus: 'ON_PROBATION',
          probationStartDate: new Date('2026-09-01T00:00:00.000Z'),
          probationEndDate: new Date('2026-12-31T00:00:00.000Z'),
          assignments: {
            create: [
              { companyId: companyAId, isPrimary: true, isActive: true },
              { companyId: companyBId, isPrimary: false, isActive: true },
            ],
          },
        },
      })
      createdEmployeeIds.push(emp.id)

      const today = todayISO()
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const ownedSessionIds: string[] = []
      let currentSessionId: string | null = null

      try {
      // 1. Probation recommendation by COMPANY_ADMIN -> approval by SUPER_ADMIN
      currentSessionId = await login(page, caEmail, TEST_PW, ownedSessionIds)
      await page.goto(`/employees/${emp.id}?tab=lifecycle`, { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('button', { name: 'Recommend Confirmation' })).toBeVisible({ timeout: 30_000 })
      await checkNoOverflow(page)
      await page.getByRole('button', { name: 'Recommend Confirmation' }).click()
      await page.locator('#prob-date').fill(today)
      await page.locator('#prob-eff').fill(today)
      await page.locator('#prob-reason').fill('Met all probation goals')
      await page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Pending Super Admin')).toBeVisible()

      await revokeAndClearBrowserSession(page, currentSessionId)
      currentSessionId = await login(page, saEmail, TEST_PW, ownedSessionIds)
      await page.goto(`/employees/${emp.id}?tab=lifecycle`, { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeVisible({ timeout: 30_000 })
      // Strict stage separation: SA must NOT see Recommend Confirmation button
      await expect(page.getByRole('button', { name: 'Recommend Confirmation' })).toHaveCount(0)
      await page.getByRole('button', { name: 'Approve', exact: true }).click()
      await expect(page.getByText('Probation request approved.')).toBeVisible()

      // 2. Employee submits resignation (Company A only) -> Withdrawal requested -> SA rejects -> restores Pending HR Review
      await revokeAndClearBrowserSession(page, currentSessionId)
      currentSessionId = await login(page, empEmail, TEST_PW, ownedSessionIds)
      await page.goto('/profile?tab=lifecycle', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('button', { name: 'Submit Resignation' })).toBeVisible({ timeout: 30_000 })
      await checkNoOverflow(page)
      await page.getByRole('button', { name: 'Submit Resignation' }).click()
      // Uncheck second company so only Company A is selected
      await page.getByRole('dialog').locator('input[type="checkbox"]').nth(1).uncheck()
      await page.locator('#resign-lwd').fill(today)
      await page.locator('#resign-notice').fill('15')
      await page.locator('#resign-reason').fill('Company A role transition')
      await page.getByRole('dialog').getByRole('button', { name: 'Submit Resignation' }).click()
      await expect(page.getByText('Pending HR Review')).toBeVisible()

      await page.getByRole('button', { name: 'Request Withdrawal' }).click()
      await page.locator('#withdraw-reason').fill('Considering staying on team')
      await page.getByRole('dialog').getByRole('button', { name: 'Submit Request' }).click()
      await expect(page.getByText('Withdrawal Requested')).toBeVisible()

      await revokeAndClearBrowserSession(page, currentSessionId)
      currentSessionId = await login(page, saEmail, TEST_PW, ownedSessionIds)
      await page.goto(`/employees/${emp.id}?tab=lifecycle`, { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('button', { name: 'Reject Withdrawal' })).toBeVisible({ timeout: 30_000 })
      await page.getByRole('button', { name: 'Reject Withdrawal' }).click()
      await expect(page.getByText('Withdrawal rejected.')).toBeVisible()
      await expect(page.getByText('Pending HR Review')).toBeVisible()

      // 3. HR reviews & verifies Termination is NOT offered to HR
      await revokeAndClearBrowserSession(page, currentSessionId)
      currentSessionId = await login(page, hrEmail, TEST_PW, ownedSessionIds)
      await page.goto(`/employees/${emp.id}?tab=lifecycle`, { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('button', { name: 'Initiate Exit' })).toBeVisible({ timeout: 30_000 })
      await page.getByRole('button', { name: 'Initiate Exit' }).click()
      await expect(page.locator('#exit-type option[value="TERMINATION"]')).toHaveCount(0)
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()

      const hrTermResp = await page.request.post(`/api/employees/${emp.id}/lifecycle/exits`, {
        data: {
          exitType: 'TERMINATION',
          companyIds: [companyAId],
          effectiveDate: today,
          reason: 'Unauthorized HR termination test',
        },
      })
      expect(hrTermResp.status()).toBe(403)

      await page.getByRole('button', { name: 'HR Review' }).click()
      await page.locator('#hr-comments').fill('Handover verified by HR')
      await page.getByRole('dialog').getByRole('button', { name: 'Save Review' }).click()
      await expect(page.getByText('Pending Super Admin')).toBeVisible()

      // 4. SA approves resignation, overrides relieving letter before clearance, completes single-company exit (Company B stays ACTIVE!)
      await revokeAndClearBrowserSession(page, currentSessionId)
      currentSessionId = await login(page, saEmail, TEST_PW, ownedSessionIds)
      await page.goto(`/employees/${emp.id}?tab=lifecycle`, { waitUntil: 'domcontentloaded' })
      await expect(
        page.locator('section', { hasText: 'Resignation Requests' }).getByRole('button', { name: 'Approve', exact: true })
      ).toBeVisible({ timeout: 30_000 })
      await page.locator('section', { hasText: 'Resignation Requests' }).getByRole('button', { name: 'Approve', exact: true }).click()
      await page.locator('#sa-lwd').fill(today)
      await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
      await expect(page.getByText('In Clearance')).toBeVisible()

      await page.getByRole('button', { name: 'Issue Relieving Letter' }).click()
      await expect(page.getByText('Relieving letter marked issued.')).toBeVisible()

      await page.getByRole('button', { name: 'Complete Exit' }).click()
      await expect(page.getByText('Exit completed for approved company assignment(s).')).toBeVisible()
      await expect(page.getByTestId('lifecycle-login-status')).toHaveText('Active')

      const remainingActive = await prisma.employeeCompanyAssignment.findMany({
        where: { employeeId: emp.id, isActive: true },
      })
      expect(remainingActive).toHaveLength(1)
      expect(remainingActive[0].companyId).toBe(companyBId)

      // 5. Manual login disable by SA invalidates employee session
      const empSessionCtx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      })
      try {
        const empSessionPage = await empSessionCtx.newPage()
        await login(empSessionPage, empEmail, TEST_PW, ownedSessionIds)
        const preDisableRes = await empSessionPage.request.get(`/api/employees/${emp.id}/profile`)
        expect(preDisableRes.status()).toBe(200)

        const hrDenyCtx = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
        })
        try {
          const hrDenyPage = await hrDenyCtx.newPage()
          await login(hrDenyPage, hrEmail, TEST_PW, ownedSessionIds)
          const hrDisableRes = await hrDenyPage.request.post(
            `/api/employees/${emp.id}/lifecycle/disable-login`,
            { data: { reason: 'Unauthorized HR disable attempt' } }
          )
          expect(hrDisableRes.status()).toBe(403)
        } finally {
          await hrDenyCtx.close()
        }

        const userBeforeDisable = await prisma.user.findUnique({ where: { id: empUser.id } })

        await page.getByRole('button', { name: 'Disable Login' }).click()
        await page.locator('#disable-reason').fill('Revoking login after verification')
        const [disableRes] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().includes(`/api/employees/${emp.id}/lifecycle/disable-login`) &&
              r.request().method() === 'POST'
          ),
          page.getByRole('dialog').getByRole('button', { name: 'Disable Login' }).click(),
        ])
        expect(disableRes.status()).toBe(200)
        await expect(page.getByTestId('lifecycle-login-status')).toHaveText('Disabled')

        const userAfterDisable = await prisma.user.findUnique({ where: { id: empUser.id } })
        expect(userAfterDisable?.isActive).toBe(false)
        expect(userAfterDisable?.tokenVersion).toBe((userBeforeDisable?.tokenVersion ?? 1) + 1)

        const disableAudit = await prisma.auditLog.findFirst({
          where: { action: 'EMPLOYEE_LOGIN_DISABLE', entityId: empUser.id },
        })
        expect(disableAudit).toBeTruthy()

        const postDisableRes = await empSessionPage.request.get(`/api/employees/${emp.id}/profile`)
        expect(postDisableRes.status()).toBe(401)
        await empSessionPage.goto('/profile', { waitUntil: 'domcontentloaded' })
        await expect(empSessionPage).toHaveURL(/\/login/)
      } finally {
        await empSessionCtx.close()
      }

      const freshDenyCtx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      })
      try {
        const freshDenyPage = await freshDenyCtx.newPage()
        await waitForLoginFormReady(freshDenyPage, true)
        await freshDenyPage.locator('#email').fill(empEmail)
        await freshDenyPage.locator('#password').fill(TEST_PW)
        const [denyRes] = await Promise.all([
          freshDenyPage.waitForResponse(
            (r) =>
              r.url().includes('/api/auth/callback/credentials') &&
              r.request().method() === 'POST',
            { timeout: 30_000 }
          ),
          freshDenyPage.getByRole('button', { name: 'Sign in', exact: true }).click(),
        ])
        expect(denyRes.status()).toBe(401)
        await expect(freshDenyPage).toHaveURL(/\/login/)
        await expect(
          freshDenyPage
            .getByRole('alert')
            .getByText('Invalid email or password, or sign-in is not permitted from this network.')
        ).toBeVisible({ timeout: 10000 })
      } finally {
        await freshDenyCtx.close()
      }

      // 6. Complete remaining Company B exit so employee has full exit before Option A rejoin
      const compBExit = await prisma.employeeExitRecord.create({
        data: {
          employeeId: emp.id,
          exitType: 'CONTRACT_COMPLETION',
          status: 'COMPLETED',
          companyIds: [companyBId],
          effectiveDate: new Date(`${today}T00:00:00.000Z`),
          actualLastWorkingDate: new Date(`${today}T00:00:00.000Z`),
          appliedAt: new Date(),
          reason: 'Completed second company assignment',
          createdById: saUserId,
        },
      })
      expect(compBExit.id).toBeTruthy()
      await prisma.employeeCompanyAssignment.updateMany({
        where: { employeeId: emp.id, companyId: companyBId },
        data: { isActive: false, isPrimary: false, endedAt: new Date(`${today}T00:00:00.000Z`) },
      })
      await prisma.employee.update({
        where: { id: emp.id },
        data: { status: 'INACTIVE', exitDate: new Date(`${today}T00:00:00.000Z`) },
      })

      // 7. Rejoin via UI (Option A: new unique Employee ID + new unique official email)
      const rejoinCode = `R72${vp.width}${suffix.slice(-4)}`.toUpperCase()
      const rejoinEmail = `rejoin_${tag}@test.local`
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('button', { name: 'Rejoin Employee' })).toBeVisible({ timeout: 30_000 })
      await page.getByRole('button', { name: 'Rejoin Employee' }).click()
      await page.locator('#rejoin-code').fill(rejoinCode)
      await page.locator('#rejoin-desig').fill('Senior Analyst')
      await page.locator('#rejoin-date').fill(today)
      await page.locator('#rejoin-name').fill(`Kiran Rejoined ${vp.name}`)
      await page.locator('#rejoin-email').fill(rejoinEmail)
      await page.locator('#rejoin-reason').fill('Rehired after full exit')
      await page.getByRole('dialog').getByRole('button', { name: 'Create Rejoin Record' }).click()
      await expect(page.getByText(rejoinCode)).toBeVisible()

      const rejoinedEmp = await prisma.employee.findUnique({
        where: { employeeCode: rejoinCode },
        include: { user: true, assignments: true },
      })
      expect(rejoinedEmp).toBeTruthy()
      expect(rejoinedEmp!.previousEmployeeId).toBe(emp.id)
      expect(rejoinedEmp!.user.passwordHash).toBe('')
      expect(rejoinedEmp!.user.isActive).toBe(false)
      createdEmployeeIds.push(rejoinedEmp!.id)
      createdUserIds.push(rejoinedEmp!.userId)

      // 8. E02B mocked invitation -> /activate -> fresh login with new credentials
      const { rawToken, tokenHash } = generateInvitationToken()
      await prisma.employeeActivationInvitation.create({
        data: {
          employeeId: rejoinedEmp!.id,
          userId: rejoinedEmp!.userId,
          companyId: rejoinedEmp!.assignments[0].companyId,
          email: rejoinEmail,
          tokenHash,
          status: 'SENT',
          createdById: saUserId,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      })

      await revokeAndClearBrowserSession(page, currentSessionId)
      currentSessionId = null
      await page.goto(`/activate?token=${rawToken}`, { waitUntil: 'domcontentloaded' })
      await expect(page.locator('#activate-new-password')).toBeVisible({ timeout: 30_000 })
      await checkNoOverflow(page)
      await page.locator('#activate-new-password').fill(NEW_REJOIN_PW)
      await page.locator('#activate-confirm-password').fill(NEW_REJOIN_PW)
      await page.getByRole('button', { name: /activate account/i }).click()
      await expect(page.getByText(/activated/i)).toBeVisible()

      // Fresh login succeeds with new email + new password
      currentSessionId = await login(page, rejoinEmail, NEW_REJOIN_PW, ownedSessionIds)
      await expect(page).not.toHaveURL(/\/login/)

      expect(consoleErrors).toEqual([])
      } finally {
        await deleteOwnedTestSessions(ownedSessionIds)
      }
    })
  }
})
