import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'
import { hashPassword } from '../src/lib/password'

const VIEWPORTS = [
  { name: '1440px', width: 1440, height: 900 },
  { name: '390px', width: 390, height: 844 },
] as const

const TEST_PW = 'UniHR@2026'

// Valid 1x1 PNG bytes for real E02C multipart upload test
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

function attachConsoleGuard(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text())
    }
  })
  return errors
}

async function login(page: Page, email: string, password: string) {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 })
  // Wait for post-login document & script chunks to finish loading before calling page.goto().
  await page.waitForLoadState('load')
}

async function openDirectoryEditDialog(page: Page, empCode: string, isMobile: boolean) {
  await page.goto('/employees', { waitUntil: 'networkidle' })
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/api/employees/directory') &&
        r.url().includes(encodeURIComponent(empCode)) &&
        r.status() === 200
    ),
    page.getByLabel('Search employees', { exact: true }).fill(empCode),
  ])
  const container = isMobile
    ? page.locator('article', { hasText: empCode })
    : page.locator('tr', { hasText: empCode })
  await expect(container).toBeVisible({ timeout: 10000 })
  await container.getByRole('button', { name: 'Edit employee' }).click()
  const editDialog = page.getByRole('dialog', { name: 'Edit Employee' })
  await expect(editDialog).toBeVisible({ timeout: 10000 })
  return editDialog
}

test.describe('E02D.2 employee profile, legacy edit, correction & real E02C photo (1440px & 390px)', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e2d2_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []
  const createdDraftIds: string[] = []

  let companyId = ''
  let otherCompanyId = ''
  let hrEmail = ''
  let caEmail = ''
  let saEmail = ''

  test.beforeAll(async () => {
    const companies = await prisma.company.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
      take: 2,
    })
    if (companies.length < 2) throw new Error('Need at least 2 active companies in unihr_test')
    companyId = companies[0].id
    otherCompanyId = companies[1].id

    const pwHash = hashPassword(TEST_PW)

    hrEmail = `hr_${suffix}@test.local`
    const hrUser = await prisma.user.create({
      data: {
        email: hrEmail,
        name: 'HR Reviewer',
        passwordHash: pwHash,
        role: 'HR',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: { companyId } },
      },
    })
    createdUserIds.push(hrUser.id)

    caEmail = `ca_${suffix}@test.local`
    const caUser = await prisma.user.create({
      data: {
        email: caEmail,
        name: 'Company Admin',
        passwordHash: pwHash,
        role: 'COMPANY_ADMIN',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: { companyId } },
      },
    })
    createdUserIds.push(caUser.id)

    saEmail = `sa_${suffix}@test.local`
    const saUser = await prisma.user.create({
      data: {
        email: saEmail,
        name: 'SA Corrector',
        passwordHash: pwHash,
        role: 'SUPER_ADMIN',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(saUser.id)
  })

  test.afterAll(async () => {
    await prisma.employeeProfileCorrection.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employeeProfileChangeRequest.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employeeRegistrationDraft.deleteMany({
      where: { id: { in: createdDraftIds } },
    })
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.auditLog.deleteMany({
      where: { userId: { in: createdUserIds } },
    })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.$disconnect()
  })

  for (const vp of VIEWPORTS) {
    test(`full E02D.2 workflow at ${vp.name}: real E02C photo, edit dialog, self-edit, request review, SA correction`, async ({
      page,
    }) => {
      test.setTimeout(180_000)
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const errors = attachConsoleGuard(page)
      const tag = `${vp.name.replace('px', '')}_${Date.now().toString().slice(-4)}`

      // 1. SUPER_ADMIN registers employee with REAL E02C API photo upload
      await login(page, saEmail, TEST_PW)

      const draftRes = await page.request.post('/api/employee-drafts', {
        data: {
          currentStep: 1,
          data: {
            employeeCode: `E2D2${tag}`.toUpperCase(),
            firstName: 'Meera',
            lastName: 'Iyer',
            dateOfBirth: '1996-05-10',
            gender: 'FEMALE',
            primaryCompanyId: companyId,
            companyIds: [companyId],
            officialEmail: `meera_${tag}@test.local`,
            primaryMobile: `+919200${tag.slice(-6)}`,
            permanentAddress: {
              line1: '10 Anna Salai',
              city: 'Chennai',
              district: 'Chennai',
              state: 'Tamil Nadu',
              postalCode: '600002',
              country: 'India',
            },
            sameAsPermanent: true,
            emergencyContacts: [
              { name: 'Ravi Iyer', relationship: 'Spouse', mobile: `+919300${tag.slice(-6)}` },
            ],
          },
        },
      })
      expect(draftRes.status()).toBe(201)
      const draftJson = await draftRes.json()
      const draftId = draftJson.data.id as string
      createdDraftIds.push(draftId)

      const photoRes = await page.request.post(`/api/employee-drafts/${draftId}/photo`, {
        multipart: {
          expectedVersion: String(draftJson.data.version),
          file: {
            name: 'avatar.png',
            mimeType: 'image/png',
            buffer: TINY_PNG,
          },
        },
      })
      expect(photoRes.status()).toBe(200)
      const photoJson = await photoRes.json()

      const submitRes = await page.request.post(`/api/employee-drafts/${draftId}/submit`, {
        data: { expectedVersion: photoJson.data.version },
      })
      expect(submitRes.status()).toBe(201)
      const submitJson = await submitRes.json()
      const empId = submitJson.data.employeeId as string
      const empUserId = submitJson.data.userId as string
      createdEmployeeIds.push(empId)
      createdUserIds.push(empUserId)

      // Activate employee account in isolated test DB so they can sign in
      await prisma.user.update({
        where: { id: empUserId },
        data: { passwordHash: hashPassword(TEST_PW), isActive: true, mustChangePassword: false },
      })

      // Verify E02D profile renders the ACTUAL E02C uploaded photo
      await page.goto(`/employees/${empId}`)
      const img = page.locator(`img[src="/api/employees/${empId}/photo"]`)
      await expect(img).toBeVisible({ timeout: 10000 })
      const naturalWidth = await img.evaluate((el) => (el as HTMLImageElement).naturalWidth)
      expect(naturalWidth).toBeGreaterThan(0)

      // Verify Super Admin Direct Correction + persisted reason in History tab
      await page.getByRole('tab', { name: 'Personal' }).click()
      await page.getByRole('button', { name: 'Direct Correction' }).click()
      await page.getByLabel('Last Name').fill('Iyer-Corrected')
      await page.getByLabel('Correction Reason (required)').fill(`Verified ID copy at ${vp.name}`)
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes(`/api/employees/${empId}/profile/correct`) &&
            r.request().method() === 'POST' &&
            r.status() === 200
        ),
        page.getByRole('button', { name: 'Apply Correction' }).click(),
      ])
      await expect(page.getByRole('tabpanel').getByText('Iyer-Corrected', { exact: true })).toBeVisible({
        timeout: 10000,
      })

      await page.reload({ waitUntil: 'networkidle' })
      await page.getByRole('tab', { name: 'Personal' }).click()
      await expect(page.getByRole('tabpanel').getByText('Iyer-Corrected', { exact: true })).toBeVisible({
        timeout: 10000,
      })

      await page.getByRole('tab', { name: 'History', exact: true }).click()
      await expect(page.getByText(`Verified ID copy at ${vp.name}`)).toHaveCount(1, { timeout: 10000 })

      // 2. HR edits designation via EXISTING Edit Employee dialog (must NOT send name/phone)
      await page.goto('/api/auth/clear-session')
      await login(page, hrEmail, TEST_PW)
      const empCode = `E2D2${tag}`.toUpperCase()
      const hrEditDialog = await openDirectoryEditDialog(page, empCode, vp.width < 768)
      await expect(hrEditDialog.getByLabel('Name')).toHaveCount(0)
      await expect(hrEditDialog.getByLabel('Phone')).toHaveCount(0)
      await hrEditDialog.getByLabel('Designation').fill('Senior Analyst')
      await hrEditDialog.getByLabel('Change Reason').fill('E02D designation edit verification')
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes(`/api/employees?id=${empId}`) &&
            r.request().method() === 'PATCH' &&
            r.status() === 200
        ),
        hrEditDialog.getByRole('button', { name: 'Save Changes' }).click(),
      ])
      await expect(hrEditDialog).toHaveCount(0, { timeout: 10000 })
      const hrVisibleContainer =
        vp.width < 768
          ? page.locator('article', { hasText: empCode })
          : page.locator('tr', { hasText: empCode })
      await expect(hrVisibleContainer.getByText('Senior Analyst')).toBeVisible({ timeout: 10000 })

      // 3. Employee self-edits preferredName & submits address change request
      await page.goto('/api/auth/clear-session')
      await login(page, `meera_${tag}@test.local`, TEST_PW)
      await page.goto('/profile')
      await expect(page.getByRole('tab', { name: 'History', exact: true })).toHaveCount(0)

      await page.getByRole('tab', { name: 'Overview' }).focus()
      await page.keyboard.press('ArrowRight')
      await expect(page.getByRole('tab', { name: 'Personal' })).toHaveAttribute('aria-selected', 'true')

      await page.getByRole('button', { name: 'Edit Preferred Name' }).click()
      await page.getByRole('textbox', { name: 'Preferred Name' }).fill(`Mee-${vp.name}`)
      await page.getByRole('button', { name: 'Save Preferred Name' }).click()
      await expect(page.getByRole('tabpanel').getByText(`Mee-${vp.name}`)).toBeVisible({ timeout: 10000 })

      await page.getByRole('tab', { name: 'Address' }).click()
      await page.getByRole('button', { name: 'Request Address Change' }).click()
      const firstAddrDialog = page.getByRole('dialog', { name: 'Request Address Change' })
      await expect(firstAddrDialog).toBeVisible({ timeout: 10000 })
      await firstAddrDialog.getByLabel('Address Line 1').first().fill('99 Residency Road')
      const [firstAddrRes] = await Promise.all([
        page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/profile-change-requests' &&
            r.request().method() === 'POST'
        ),
        firstAddrDialog.getByRole('button', { name: 'Submit Request' }).click(),
      ])
      expect(firstAddrRes.status()).toBe(201)
      await expect(firstAddrDialog).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByRole('tabpanel').getByText('address update', { exact: true })).toBeVisible({
        timeout: 10000,
      })

      // 4. HR reviews and rejects with mandatory reason
      await page.goto('/api/auth/clear-session')
      await login(page, hrEmail, TEST_PW)
      await page.goto(`/employees/${empId}?tab=requests`, { waitUntil: 'networkidle' })
      await page.getByRole('tabpanel').getByRole('button', { name: 'Review', exact: true }).first().click()
      await page.getByRole('button', { name: 'Reject' }).click()
      await expect(page.getByText(/at least 5 characters/i)).toBeVisible()
      await page.getByLabel(/decision reason/i).fill('Address proof document required.')
      const [rejectRes] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/profile-change-requests/') &&
            r.request().method() === 'PATCH'
        ),
        page.getByRole('button', { name: 'Reject' }).click(),
      ])
      expect(rejectRes.status()).toBe(200)
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByText('Address proof document required.')).toBeVisible({ timeout: 10000 })

      // 5. Employee resubmits address change → HR approves → persisted update + preferredName preserved
      await page.goto('/api/auth/clear-session')
      await login(page, `meera_${tag}@test.local`, TEST_PW)
      await page.goto('/profile?tab=address', { waitUntil: 'networkidle' })
      const requestAddrBtn = page.getByRole('button', { name: 'Request Address Change' })
      await expect(requestAddrBtn).toBeVisible({ timeout: 10000 })
      await requestAddrBtn.click()
      const resubmitAddrDialog = page.getByRole('dialog', { name: 'Request Address Change' })
      await expect(resubmitAddrDialog).toBeVisible({ timeout: 10000 })
      await resubmitAddrDialog.getByLabel('Address Line 1').first().fill('77 Brigade Road')
      if (vp.width < 768) {
        await page.screenshot({ path: 'test-results/opt04n9-screenshots/e02d-mobile-address-dialog.png' })
      }
      const [resubmitAddrRes] = await Promise.all([
        page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/profile-change-requests' &&
            r.request().method() === 'POST'
        ),
        resubmitAddrDialog.getByRole('button', { name: 'Submit Request' }).click(),
      ])
      expect(resubmitAddrRes.status()).toBe(201)
      await expect(resubmitAddrDialog).toHaveCount(0, { timeout: 10000 })
      await expect(page.getByRole('tabpanel').getByText('address update', { exact: true }).first()).toBeVisible({
        timeout: 10000,
      })
      // Confirm exactly 2 address requests exist (1 rejected + 1 pending — no duplicates).
      const addrReqCounts = await prisma.employeeProfileChangeRequest.groupBy({
        by: ['status'],
        where: { employeeId: empId, section: 'ADDRESS' },
        _count: true,
      })
      expect(Object.fromEntries(addrReqCounts.map((r) => [r.status, r._count]))).toEqual({
        REJECTED: 1,
        PENDING: 1,
      })

      await page.goto('/api/auth/clear-session')
      await login(page, hrEmail, TEST_PW)
      await page.goto(`/employees/${empId}?tab=requests`, { waitUntil: 'networkidle' })
      await page.getByRole('tabpanel').getByRole('button', { name: 'Review', exact: true }).first().click()
      const [approveAddrRes] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/profile-change-requests/') &&
            r.request().method() === 'PATCH'
        ),
        page.getByRole('button', { name: 'Approve' }).click(),
      ])
      expect(approveAddrRes.status()).toBe(200)
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await page.getByRole('tab', { name: 'Address' }).click()
      await expect(page.getByText(/77 Brigade Road/).first()).toBeVisible({ timeout: 10000 })

      // 6. Employee submits PERSONAL change → Company Admin approves → preferredName preserved
      await page.goto('/api/auth/clear-session')
      await login(page, `meera_${tag}@test.local`, TEST_PW)
      await page.goto('/profile?tab=personal', { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: 'Request Change' }).click()
      const personalDialog = page.getByRole('dialog', { name: 'Request Personal Details Change' })
      await expect(personalDialog).toBeVisible({ timeout: 10000 })
      await personalDialog.getByLabel('Last Name').fill('Iyer-Final')
      await personalDialog.getByRole('button', { name: 'Submit Request' }).click()
      await expect(page.getByRole('tabpanel').getByText('personal update', { exact: true }).first()).toBeVisible({
        timeout: 10000,
      })

      await page.goto('/api/auth/clear-session')
      await login(page, caEmail, TEST_PW)
      await page.goto(`/employees/${empId}?tab=requests`, { waitUntil: 'networkidle' })
      await page.getByRole('tabpanel').getByRole('button', { name: 'Review', exact: true }).first().click()
      await page.getByRole('button', { name: 'Approve' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })
      await page.getByRole('tab', { name: 'Personal' }).click()
      await expect(page.getByRole('tabpanel').getByText('Iyer-Final', { exact: true })).toBeVisible({ timeout: 10000 })
      await expect(page.getByRole('tabpanel').getByText(`Mee-${vp.name}`, { exact: true })).toBeVisible()

      // 7. Partial-scope denial: assign employee to second company and verify CA cannot approve new request or read correction reason
      await prisma.employeeCompanyAssignment.create({
        data: { employeeId: empId, companyId: otherCompanyId, isPrimary: false },
      })
      const sharedReqRes = await page.request.post('/api/profile-change-requests', {
        data: {
          employeeId: empId,
          section: 'CONTACT',
          proposedData: { primaryMobile: `+919400${tag.slice(-6)}` },
        },
      })
      expect(sharedReqRes.status()).toBe(403)

      const partialHistRes = await page.request.get(`/api/employees/${empId}/history`)
      expect(partialHistRes.status()).toBe(200)
      const partialHistJson = await partialHistRes.json()
      expect(partialHistJson.corrections).toEqual([])
      expect(JSON.stringify(partialHistJson)).not.toContain(`Verified ID copy at ${vp.name}`)

      // 8. Company Admin Edit Employee dialog works without name/phone
      const caEditDialog = await openDirectoryEditDialog(page, empCode, vp.width < 768)
      await expect(caEditDialog.getByLabel('Name')).toHaveCount(0)
      await expect(caEditDialog.getByLabel('Phone')).toHaveCount(0)
      await caEditDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(caEditDialog).toHaveCount(0, { timeout: 10000 })

      // 9. Super Admin Edit Employee dialog works without name/phone
      await page.goto('/api/auth/clear-session')
      await login(page, saEmail, TEST_PW)
      const saEditDialog = await openDirectoryEditDialog(page, empCode, vp.width < 768)
      await expect(saEditDialog.getByLabel('Name')).toHaveCount(0)
      await expect(saEditDialog.getByLabel('Phone')).toHaveCount(0)
      await saEditDialog.getByLabel('Designation').fill('Lead Analyst')
      await saEditDialog.getByLabel('Change Reason').fill('E02D SA designation edit verification')
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes(`/api/employees?id=${empId}`) &&
            r.request().method() === 'PATCH' &&
            r.status() === 200
        ),
        saEditDialog.getByRole('button', { name: 'Save Changes' }).click(),
      ])
      await expect(saEditDialog).toHaveCount(0, { timeout: 10000 })
      const saVisibleContainer =
        vp.width < 768
          ? page.locator('article', { hasText: empCode })
          : page.locator('tr', { hasText: empCode })
      await expect(saVisibleContainer.getByText('Lead Analyst')).toBeVisible({ timeout: 10000 })

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      )
      expect(overflow).toBe(false)
      expect(errors).toEqual([])
    })
  }
})
