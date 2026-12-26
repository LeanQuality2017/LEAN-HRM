import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { test, expect, type Page } from '@playwright/test'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const SCREENSHOT_DIR = path.resolve(
  process.env.E2E_SCREENSHOT_DIR || path.join('test-results', 'screenshots-02c2c')
)

const E2E_PREFIX = '02C2C_E2E_'

function attachConsoleGuard(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`)
    }
  })
  return errors
}

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    bodyScroll: document.body.scrollWidth,
    inner: window.innerWidth,
  }))
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.inner)
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.inner)
}

async function cleanupSyntheticData(prisma: PrismaClient) {
  const students = await prisma.student.findMany({
    where: { code: { startsWith: E2E_PREFIX } },
    select: { id: true },
  })
  const studentIds = students.map((s) => s.id)
  if (studentIds.length > 0) {
    await prisma.document.deleteMany({
      where: { ownerType: 'STUDENT', ownerId: { in: studentIds } },
    })
  }
  await prisma.student.deleteMany({
    where: { code: { startsWith: E2E_PREFIX } },
  })
  await prisma.batch.deleteMany({
    where: { id: { startsWith: E2E_PREFIX } },
  })
  await prisma.course.deleteMany({
    where: { id: { startsWith: E2E_PREFIX } },
  })
}

test.describe('Phase 02C.2C: Student Profile Section-Wise Editing & UI Refinement', () => {
  const courseId = `${E2E_PREFIX}course_1`
  const course2Id = `${E2E_PREFIX}course_2`
  const batchId = `${E2E_PREFIX}batch_1`
  const activeStudentId = `${E2E_PREFIX}stu_titanium`
  const archivedStudentId = `${E2E_PREFIX}stu_neon`

  const syntheticPdfV1 = Buffer.from(
    '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% Synthetic Platinum Resume V1\n%%EOF\n',
    'utf8'
  )
  const syntheticPdfV2 = Buffer.from(
    '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% Synthetic Platinum Resume V2 Replaced\n%%EOF\n',
    'utf8'
  )

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const testDb = resolveAndEnforceTestDbEnv()
    const prisma = new PrismaClient({ datasourceUrl: testDb.url })
    try {
      await verifyLiveIsolatedTestDb(prisma)
      await cleanupSyntheticData(prisma)

      const ybw = await prisma.company.findFirst({
        where: { type: 'INSTITUTE', isActive: true },
        select: { id: true },
      })
      if (!ybw) {
        throw new Error('Missing seeded INSTITUTE company in unihr_test')
      }

      await prisma.course.createMany({
        data: [
          {
            id: courseId,
            companyId: ybw.id,
            name: 'Applied Metallurgy',
            code: `${E2E_PREFIX}MET`,
            durationWeeks: 12,
            fee: '36000.00',
          },
          {
            id: course2Id,
            companyId: ybw.id,
            name: 'Crystal Engineering',
            code: `${E2E_PREFIX}CRY`,
            durationWeeks: 16,
            fee: '48000.00',
          },
        ],
      })

      await prisma.batch.create({
        data: {
          id: batchId,
          companyId: ybw.id,
          courseId,
          name: 'Cobalt Cohort 2026',
          startDate: new Date('2026-10-01'),
          endDate: new Date('2026-12-20'),
          status: 'ONGOING',
        },
      })

      await prisma.student.create({
        data: {
          id: activeStudentId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}0079`,
          name: 'Titanium Carbon',
          gender: 'NON_BINARY',
          dateOfBirth: new Date('2001-04-19'),
          phone: '09840011223',
          alternatePhone: '09840099887',
          email: 'titanium.0079@synthetic.test',
          addressLine1: '14 Periodic Way',
          city: 'Chennai',
          state: 'Tamil Nadu',
          postalCode: '012345',
          country: 'India',
          emergencyContactName: 'Oxygen Carbon',
          emergencyContactRelation: 'Parent',
          emergencyContactPhone: '09840055443',
          status: 'IN_TRAINING',
          registrationDate: new Date('2026-10-05'),
          registrationSource: 'WALK_IN',
          intendedCourseId: courseId,
          intendedTrainingMode: 'CLASSROOM',
          enrollments: {
            create: {
              companyId: ybw.id,
              batchId,
              trainingMode: 'CLASSROOM',
              status: 'ACTIVE',
              enrolledAt: new Date('2026-10-06'),
            },
          },
          educations: {
            create: [
              {
                companyId: ybw.id,
                level: 'UG',
                degreeName: 'B.Sc Material Science',
                institution: 'Element Institute',
                passingYear: 2023,
                academicStatus: 'COMPLETED',
                gradingSystem: 'CGPA',
                scoreValue: '8.40',
                maxScale: '10.00',
                sortOrder: 0,
              },
            ],
          },
        },
      })

      await prisma.student.create({
        data: {
          id: archivedStudentId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}0010`,
          name: 'Neon Argon',
          phone: '09840077771',
          status: 'DROPPED',
          archivedAt: new Date('2026-10-15'),
          registrationDate: new Date('2026-09-01'),
        },
      })
    } finally {
      await prisma.$disconnect()
    }
  })

  test.afterAll(async () => {
    const testDb = resolveAndEnforceTestDbEnv()
    const prisma = new PrismaClient({ datasourceUrl: testDb.url })
    try {
      await verifyLiveIsolatedTestDb(prisma)
      await cleanupSyntheticData(prisma)
    } finally {
      await prisma.$disconnect()
    }
  })

  test.describe('Assigned YBW HR section editing, documents & responsive checks', () => {
    test.use({ storageState: '.playwright/auth/hr-ybw.json' })

    test('supports section drawers, validation, unsaved guard, real mock PDF lifecycle & directory state', async ({
      page,
    }) => {
      // Single 9-step walkthrough (multiple drawers, delayed reload test, PDF lifecycle, 3 viewports) exceeds default 60s budget in dev mode.
      test.setTimeout(120_000)
      const consoleErrors = attachConsoleGuard(page)

      // Start from Student Directory with filter + pageSize
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/institute/students', { waitUntil: 'networkidle' })
      await page.getByLabel('Rows per page').click()
      await page.getByRole('option', { name: '10 / page' }).click()
      await page.getByRole('button', { name: 'Filters' }).click()
      const filtersDialog = page.getByRole('dialog', { name: 'Filter Students' })
      await filtersDialog.getByLabel('Course').click()
      await page.getByRole('option', { name: 'Applied Metallurgy' }).click()
      await filtersDialog.getByRole('button', { name: 'Apply Filters' }).click()
      await expect(filtersDialog).toBeHidden()

      await page.locator('table').getByRole('link', { name: 'Titanium Carbon' }).click()
      await expect(page).toHaveURL(new RegExp(`/institute/students/${activeStudentId}`))

      // 1. Verify UI refinements on Desktop 1440px
      await expect(page.getByRole('heading', { level: 1, name: 'Titanium Carbon' })).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Breadcrumb', exact: true })).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Breadcrumbs', exact: true })).toBeHidden()
      // HR must NOT see Correct Student ID
      await expect(page.getByRole('button', { name: 'Correct Student ID' })).toHaveCount(0)

      // Screenshot 1: Updated desktop Overview
      await assertNoHorizontalOverflow(page)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-desktop-overview-1440.png'),
        fullPage: false,
      })

      // 2. Personal Information Drawer: unsaved changes guard + failed save recovery + save
      const personalEditBtn = page.getByRole('button', { name: 'Edit Personal Information' })
      await personalEditBtn.click()
      const personalDialog = page.getByRole('dialog', { name: 'Edit Personal Information' })
      await expect(personalDialog).toBeVisible()

      // Save disabled while unchanged
      await expect(personalDialog.getByRole('button', { name: 'Save Changes' })).toBeDisabled()

      // Edit name -> trigger Escape unsaved guard -> Keep Editing -> Discard -> focus restored
      const nameInput = personalDialog.getByLabel(/Full Name/)
      await nameInput.fill('Platinum Titanium')
      await page.waitForTimeout(250)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-desktop-personal-drawer-1440.png'),
        fullPage: false,
      })
      await page.keyboard.press('Escape')
      await expect(personalDialog.getByRole('alertdialog')).toBeVisible()
      await personalDialog.getByRole('button', { name: 'Keep Editing' }).click()
      await expect(personalDialog.getByRole('alertdialog')).toBeHidden()

      // Failed validation preserves input & shows error
      await nameInput.fill('   ')
      await nameInput.blur()
      await expect(personalDialog.getByText('Full Name is required')).toBeVisible()
      await nameInput.fill('Platinum Titanium')

      // Save Personal Information (does not overwrite Contact/Address)
      await personalDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(personalDialog).toBeHidden()
      await expect(page.getByRole('heading', { level: 1, name: 'Platinum Titanium' })).toBeVisible()
      await expect(page.getByText('09840011223')).toBeVisible()

      // 3. Contact Details: intentional clearing of alternatePhone while preserving leading zero phone
      await page.getByRole('button', { name: 'Edit Contact Details' }).click()
      const contactDialog = page.getByRole('dialog', { name: 'Edit Contact Details' })
      await contactDialog.getByLabel('Alternate Mobile Number').fill('')
      await contactDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(contactDialog).toBeHidden()
      await expect(page.getByText('09840099887')).toHaveCount(0)
      await expect(page.getByText('09840011223')).toBeVisible()

      // 4. Address & Emergency Contact
      await page.getByRole('button', { name: 'Edit Address' }).click()
      const addressDialog = page.getByRole('dialog', { name: 'Edit Address' })
      await addressDialog.getByLabel('Postal Code').fill('054321')
      await addressDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(addressDialog).toBeHidden()
      await expect(page.getByText('054321')).toBeVisible()

      await page.getByRole('button', { name: 'Edit Emergency Contact' }).click()
      const emergencyDialog = page.getByRole('dialog', { name: 'Edit Emergency Contact' })
      await emergencyDialog.getByLabel('Contact Name').fill('Nitrogen Oxygen')
      await emergencyDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(emergencyDialog).toBeHidden()
      await expect(page.getByText('Nitrogen Oxygen (Parent)')).toBeVisible()

      // 5. Education tab: Add + Edit independently + Remove with confirmation
      const tablist = page.getByRole('tablist', { name: 'Student profile sections' })
      await tablist.getByRole('tab', { name: 'Education' }).click()
      await expect(tablist.getByRole('tab', { name: 'Education' })).toHaveAttribute('aria-selected', 'true')

      // Untouched create drawer is not dirty and closes immediately without discard confirmation
      await page.getByRole('button', { name: 'Add qualification' }).click()
      const untouchedEduDialog = page.getByRole('dialog', { name: 'Add Qualification' })
      await expect(untouchedEduDialog.getByRole('button', { name: 'Save Changes' })).toBeDisabled()
      await untouchedEduDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(untouchedEduDialog).toBeHidden()

      await page.getByRole('button', { name: 'Add qualification' }).click()
      const eduDialog = page.getByRole('dialog', { name: 'Add Qualification' })
      await eduDialog.getByLabel('Course / Degree Name').fill('HSC Chemistry')
      await eduDialog.getByLabel('Passing Year').fill('2019')
      await eduDialog.getByLabel('Percentage (%)').fill('92.5')
      await page.waitForTimeout(250)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '03-desktop-education-drawer-1440.png'),
        fullPage: false,
      })
      await eduDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(eduDialog).toBeHidden()
      await expect(page.getByText('HSC Chemistry')).toBeVisible()

      // Edit first qualification without disturbing HSC Chemistry
      await page.getByRole('button', { name: 'Edit qualification B.Sc Material Science' }).click()
      const editEduDialog = page.getByRole('dialog', { name: 'Edit Qualification' })
      await editEduDialog.getByLabel('Specialization / Stream').fill('Inorganic Chemistry')
      await editEduDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(editEduDialog).toBeHidden()
      await expect(page.getByText('Inorganic Chemistry')).toBeVisible()
      await expect(page.getByText('HSC Chemistry')).toBeVisible()

      // Remove HSC Chemistry with confirmation
      await page.getByRole('button', { name: 'Remove qualification HSC Chemistry' }).click()
      const removeEduAlert = page.getByRole('alertdialog')
      await expect(removeEduAlert).toBeVisible()
      await removeEduAlert.getByRole('button', { name: 'Remove' }).click()
      await expect(page.getByText('HSC Chemistry')).toHaveCount(0)
      await expect(page.getByText('B.Sc Material Science')).toBeVisible()

      // 6. Training tab: Edit Training Preferences (intended course + preferred mode)
      await tablist.getByRole('tab', { name: 'Training' }).click()
      await page.getByRole('button', { name: 'Edit training preferences' }).click()
      const trainDialog = page.getByRole('dialog', { name: 'Edit Training Preferences' })
      await trainDialog.getByLabel('Intended Course').click()
      await page.getByRole('option', { name: /Crystal Engineering/ }).click()
      await trainDialog.getByLabel('Preferred Training Mode').click()
      await page.getByRole('option', { name: 'Hybrid' }).click()
      await trainDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(trainDialog).toBeHidden()
      await expect(page.getByText(`Crystal Engineering (${E2E_PREFIX}CRY)`)).toBeVisible()
      await expect(page.getByText('Hybrid')).toBeVisible()

      // 7. Career & Skills tab: Career Preferences + Skills + Certifications + Links/Languages
      await tablist.getByRole('tab', { name: 'Career & Skills' }).click()
      await page.getByRole('button', { name: 'Edit career preferences' }).click()
      const careerDialog = page.getByRole('dialog', { name: 'Edit Career Preferences' })
      await careerDialog.getByRole('button', { name: 'Experienced' }).click()
      await careerDialog.getByLabel('Total Experience (Years)').fill('2.5')
      await careerDialog.getByLabel('Previous Company').fill('Helium Labs')
      await careerDialog.getByLabel('Expected CTC').fill('750000')
      await careerDialog.getByRole('textbox', { name: 'Preferred Job Roles' }).fill('Process Chemist')
      await careerDialog.getByRole('button', { name: 'Add Preferred Job Roles' }).click()
      await page.waitForTimeout(250)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-desktop-career-drawer-1440.png'),
        fullPage: false,
      })
      await careerDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(careerDialog).toBeHidden()
      await expect(page.getByText('Helium Labs')).toBeVisible()
      await expect(page.getByText('₹7,50,000.00 (Per Year)')).toBeVisible()

      // Add Skill + duplicate check
      await page.getByRole('button', { name: 'Add skill' }).first().click()
      const skillDialog = page.getByRole('dialog', { name: 'Add Technical Skill' })
      await skillDialog.getByLabel(/Skill Name/).fill('Spectroscopy')
      await skillDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(skillDialog).toBeHidden()
      await expect(page.getByText('Spectroscopy')).toBeVisible()

      // Add Certification with intentionally delayed GET reload so Links & Languages opens while background reload finishes
      await page.route(`**/api/students/*`, async (route) => {
        if (route.request().method() === 'GET' && !route.request().url().includes('/documents')) {
          await page.waitForTimeout(350)
        }
        await route.continue()
      })
      await page.getByRole('button', { name: 'Add certification' }).first().click()
      const certDialog = page.getByRole('dialog', { name: 'Add Certification' })
      await certDialog.getByLabel(/Certification Name/).fill('ISO 9001 Lab Auditor')
      await certDialog.getByLabel('Provider').fill('Carbon Standards')
      await certDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(certDialog).toBeHidden()

      // Immediately open Links & Languages & type while background reloadProfile() settles; dirty values must persist!
      await page.getByRole('button', { name: 'Edit languages and profile links' }).click()
      const linksDialog = page.getByRole('dialog', { name: 'Edit Links & Languages' })
      await linksDialog.getByRole('textbox', { name: 'Languages Known' }).fill('English')
      await linksDialog.getByRole('button', { name: 'Add Languages Known' }).click()
      await linksDialog.getByLabel('GitHub URL').fill('https://github.com/titanium-element')
      // Wait past the delayed GET response and verify inputs & enabled Save Changes did not reset
      await page.waitForTimeout(500)
      await expect(page.getByText('ISO 9001 Lab Auditor')).toBeVisible()
      await expect(linksDialog.getByLabel('GitHub URL')).toHaveValue('https://github.com/titanium-element')
      await expect(linksDialog.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
      await page.unroute(`**/api/students/*`)
      await linksDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(linksDialog).toBeHidden()
      await expect(page.getByRole('link', { name: 'GitHub' })).toBeVisible()

      // 8. Documents tab: Real PDF upload, preview, download byte check, replace, failed replacement recovery, remove
      await tablist.getByRole('tab', { name: 'Documents' }).click()
      await expect(page.getByText('Resume pending')).toBeVisible()

      await page.locator('#profile-doc-file-input').setInputFiles({
        name: 'platinum-resume-v1.pdf',
        mimeType: 'application/pdf',
        buffer: syntheticPdfV1,
      })

      await expect(page.getByText('Resume uploaded (1)')).toBeVisible()
      await expect(page.getByText('platinum-resume-v1.pdf').first()).toBeVisible()
      // Completion should now reach 100% after Education + Training + Career + Skills + Resume!
      await expect(page.getByText('100%').first()).toBeVisible()

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '05-desktop-documents-management-1440.png'),
        fullPage: false,
      })

      // Preview uploaded PDF (verify HTTP 200 inline PDF response)
      const [previewRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/documents/') &&
            res.url().includes('/download') &&
            res.status() === 200
        ),
        page.getByRole('button', { name: 'Preview' }).click(),
      ])
      expect(previewRes.headers()['content-type']).toContain('application/pdf')

      // Download uploaded PDF and verify exact file bytes
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Download' }).click(),
      ])
      const downloadedPath = await download.path()
      expect(downloadedPath).toBeTruthy()
      const downloadedBuffer = fs.readFileSync(downloadedPath!)
      expect(downloadedBuffer.equals(syntheticPdfV1)).toBe(true)

      // Failed replacement preserves existing document
      let failOnce = true
      await page.route('**/api/documents/mock-upload*', async (route) => {
        if (failOnce) {
          failOnce = false
          await route.abort()
          return
        }
        await route.continue()
      })
      await page.getByRole('button', { name: 'Replace' }).click()
      await page.locator('#profile-doc-replace-input').setInputFiles({
        name: 'platinum-resume-v2.pdf',
        mimeType: 'application/pdf',
        buffer: syntheticPdfV2,
      })
      await expect(page.getByRole('alert')).toBeVisible()
      await expect(page.getByText('platinum-resume-v1.pdf').first()).toBeVisible()
      await page.unroute('**/api/documents/mock-upload*')

      // Successful replacement replaces V1 with V2
      await page.getByRole('button', { name: 'Replace' }).click()
      await page.locator('#profile-doc-replace-input').setInputFiles({
        name: 'platinum-resume-v2.pdf',
        mimeType: 'application/pdf',
        buffer: syntheticPdfV2,
      })
      await expect(page.getByText('platinum-resume-v2.pdf').first()).toBeVisible()
      await expect(page.getByText('platinum-resume-v1.pdf')).toHaveCount(0)

      // Verify replaced V2 bytes match on download
      const [dlV2] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Download' }).click(),
      ])
      const dlV2Path = await dlV2.path()
      expect(fs.readFileSync(dlV2Path!).equals(syntheticPdfV2)).toBe(true)

      // Remove resume with confirmation -> recalculates Resume Readiness & completion
      await page.getByRole('button', { name: 'Remove' }).click()
      const removeDocAlert = page.getByRole('alertdialog')
      await expect(removeDocAlert).toBeVisible()
      await removeDocAlert.getByRole('button', { name: 'Remove' }).click()
      await expect(page.getByText('Resume pending')).toBeVisible()
      await expect(page.getByText('85%').first()).toBeVisible()

      // 9. Tablet 768px & Mobile 390px layout + mobile editing drawer screenshot
      await page.setViewportSize({ width: 768, height: 1024 })
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 390, height: 844 })
      await tablist.getByRole('tab', { name: 'Overview' }).click()
      await expect(page.getByRole('navigation', { name: 'Breadcrumbs', exact: true })).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.getByRole('button', { name: 'Edit Personal Information' }).click()
      await expect(page.getByRole('dialog', { name: 'Edit Personal Information' })).toBeVisible()
      await page.waitForTimeout(300)
      await assertNoHorizontalOverflow(page)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '06-mobile-editing-drawer-390.png'),
        fullPage: false,
      })
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()

      // 10. Directory return-state preservation + fresh name reflected
      await page.getByRole('link', { name: 'Back to Students' }).click()
      await expect(page).toHaveURL(/pageSize=10/)
      await expect(page).toHaveURL(new RegExp(`courseId=${courseId}`))
      await expect(page.locator('table, [data-testid], main').getByText('Platinum Titanium').first()).toBeVisible()

      // 11. Archived student remains strictly read-only
      await page.goto(`/institute/students/${archivedStudentId}`, { waitUntil: 'networkidle' })
      await expect(page.getByText(/Editing is locked until restored/i)).toBeVisible()
      await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0)

      expect(consoleErrors).toEqual([])
    })
  })

  test.describe('Super Admin Student ID correction workflow', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('allows SUPER_ADMIN to correct Student ID with mandatory reason and confirmation', async ({
      page,
    }) => {
      const consoleErrors = attachConsoleGuard(page)
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/institute/students/${activeStudentId}`, { waitUntil: 'networkidle' })

      await page.getByRole('button', { name: 'Correct Student ID' }).click()
      const idDialog = page.getByRole('dialog', { name: 'Correct Student ID' })
      await expect(idDialog).toBeVisible()

      const correctedCode = `${E2E_PREFIX}0080`
      await idDialog.getByLabel(/New Student ID/).fill(correctedCode)
      await idDialog.getByLabel(/Correction Reason/).fill('Atomic number typo correction')
      await idDialog.getByLabel(/I confirm this Student ID change/).check()
      await idDialog.getByRole('button', { name: 'Confirm ID Correction' }).click()

      await expect(idDialog).toBeHidden()
      await expect(page.getByText(correctedCode).first()).toBeVisible()
      expect(consoleErrors).toEqual([])
    })
  })
})
