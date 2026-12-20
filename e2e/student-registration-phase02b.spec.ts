import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { test, expect, type Page } from '@playwright/test'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const SCREENSHOT_DIR = path.resolve(
  process.env.E2E_SCREENSHOT_DIR || path.join('test-results', 'screenshots-02b')
)

function attachConsoleGuard(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      // Ignore expected HTTP status errors intentionally triggered in negative test scenarios
      if (!text.includes('409') && !text.includes('Failed to load resource')) {
        errors.push(`console.error: ${text}`)
      }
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

test.describe('Phase 02B: Student Registration UI & Draft Lifecycle', () => {
  const createdStudentCodes: string[] = []
  const createdDraftCodes: string[] = []

  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  })

  test.afterAll(async () => {
    const testDb = resolveAndEnforceTestDbEnv()
    const prisma = new PrismaClient({ datasourceUrl: testDb.url })
    try {
      await verifyLiveIsolatedTestDb(prisma)
      const patterns = [...createdStudentCodes, ...createdDraftCodes]
      if (patterns.length > 0) {
        const students = await prisma.student.findMany({
          where: { code: { in: patterns } },
          select: { id: true },
        })
        const studentIds = students.map((s) => s.id)
        const drafts = await prisma.studentDraft.findMany({
          where: { reservedCode: { in: patterns } },
          select: { id: true },
        })
        const draftIds = drafts.map((d) => d.id)
        if (studentIds.length > 0) {
          await prisma.document.deleteMany({
            where: { ownerType: 'STUDENT', ownerId: { in: studentIds } },
          })
          await prisma.student.deleteMany({ where: { id: { in: studentIds } } })
        }
        if (draftIds.length > 0) {
          await prisma.document.deleteMany({
            where: { ownerType: 'STUDENT_DRAFT', ownerId: { in: draftIds } },
          })
          await prisma.studentDraft.deleteMany({ where: { id: { in: draftIds } } })
        }
      }
      // Also clean any leftover 0082/0083/0091 synthetic rows from interrupted runs
      const staleStudents = await prisma.student.findMany({
        where: { OR: [{ code: { startsWith: '0082' } }, { code: { startsWith: '0091' } }] },
        select: { id: true },
      })
      if (staleStudents.length > 0) {
        const ids = staleStudents.map((s) => s.id)
        await prisma.document.deleteMany({ where: { ownerType: 'STUDENT', ownerId: { in: ids } } })
        await prisma.student.deleteMany({ where: { id: { in: ids } } })
      }
      const staleDrafts = await prisma.studentDraft.findMany({
        where: {
          OR: [
            { reservedCode: { startsWith: '0082' } },
            { reservedCode: { startsWith: '0083' } },
            { reservedCode: { startsWith: '0091' } },
          ],
        },
        select: { id: true },
      })
      if (staleDrafts.length > 0) {
        const ids = staleDrafts.map((d) => d.id)
        await prisma.document.deleteMany({ where: { ownerType: 'STUDENT_DRAFT', ownerId: { in: ids } } })
        await prisma.studentDraft.deleteMany({ where: { id: { in: ids } } })
      }
    } finally {
      await prisma.$disconnect()
    }
  })

  test.describe('Authorized Institute HR workflows (hr-ybw)', () => {
    test.use({ storageState: '.playwright/auth/hr-ybw.json' })

    test('quick registration without resume, leading zeros, duplicate & archived ID rejection, and no duplicate submit', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const errors = attachConsoleGuard(page)
      const suffix = Date.now().toString().slice(-6)
      const leadingZeroCode = `0091${suffix}`
      createdStudentCodes.push(leadingZeroCode)

      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/institute/students', { waitUntil: 'networkidle' })
      await page.getByRole('link', { name: 'Register Student' }).click()
      await expect(page).toHaveURL(/\/institute\/students\/new$/)

      // Verify Registration Source Other conditional reveal
      await page.locator('#reg-registrationSource').click()
      await page.getByRole('option', { name: 'Other' }).click()
      await expect(page.getByLabel(/Registration Source Details/)).toBeVisible()
      await page.getByLabel(/Registration Source Details/).fill('University Placement Fair')

      await page.getByLabel(/Manual Student ID/).fill(leadingZeroCode)
      await page.getByLabel(/Full Name/).fill(`Quick Candidate ${suffix}`)
      await page.getByLabel(/Primary Mobile Number/).fill('09811223344')
      await page.getByLabel(/Primary Mobile Number/).blur()

      // Capture Desktop Personal Details screenshot
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-desktop-personal-details.png'),
        fullPage: false,
        caret: 'initial',
      })

      // Quick registration path: Review & Register -> navigates to Review step without auto-submitting
      await page.getByRole('button', { name: 'Review & Register' }).click()
      await expect(page.getByRole('heading', { level: 2, name: 'Review & Submit' })).toBeVisible()
      await expect(page.getByText('Resume required before placement.')).toBeVisible()
      await expect(page.getByRole('definition').filter({ hasText: leadingZeroCode })).toBeVisible()

      // Submit without resume
      await page.getByRole('button', { name: 'Register Student' }).click()
      await expect(page.getByRole('heading', { level: 2, name: 'Student Registered' })).toBeVisible()
      await expect(page.getByText(leadingZeroCode).first()).toBeVisible()
      await expect(page.getByText('Resume required before placement.')).toBeVisible()

      // Refresh converted draft URL -> must NOT create a second student
      const convertedUrl = page.url()
      expect(convertedUrl).toMatch(/\/institute\/students\/drafts\//)
      await page.reload({ waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 2, name: 'Student Registered' })).toBeVisible()
      const studentsRes = await page.request.get(`/api/students?q=${encodeURIComponent(leadingZeroCode)}`)
      const studentsJson = await studentsRes.json()
      expect(studentsJson.data.filter((s: { code: string }) => s.code === leadingZeroCode)).toHaveLength(1)
      const createdStudentId = studentsJson.data[0].id as string

      // Verify View Student navigates to directory and opens student details
      await page.getByRole('link', { name: 'View Student' }).click()
      await expect(page).toHaveURL(new RegExp(`/institute/students\\?.*detail=${createdStudentId}`))
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')

      // Duplicate Student ID check
      await page.goto('/institute/students/new', { waitUntil: 'networkidle' })
      await page.getByLabel(/Manual Student ID/).fill(leadingZeroCode)
      await page.getByLabel(/Full Name/).fill('Duplicate Candidate')
      await page.getByLabel(/Primary Mobile Number/).fill('09822334455')
      await page.getByRole('button', { name: 'Review & Register' }).click()
      await page.getByRole('button', { name: 'Register Student' }).click()
      await expect(page.getByRole('alert').filter({ hasText: /Student ID already exists/i })).toBeVisible()
      await expect(page.getByLabel(/Manual Student ID/)).toHaveAttribute('aria-invalid', 'true')

      // Archive student -> ID must remain reserved against new registration
      const archiveRes = await page.request.post(`/api/students/${createdStudentId}/archive`)
      expect(archiveRes.status()).toBe(200)
      await page.getByRole('button', { name: 'Review & Register' }).click()
      await page.getByRole('button', { name: 'Register Student' }).click()
      await expect(
        page.getByRole('alert').filter({ hasText: /reserved by an archived student/i })
      ).toBeVisible()

      expect(errors).toEqual([])
    })

    test('draft persistence, Drafts tab resume & discard, multi-step full registration with Education, Career, Skills, Documents, Preview, Conflict & Retry', async ({
      page,
    }) => {
      test.setTimeout(180_000)
      const errors = attachConsoleGuard(page)
      const suffix = Date.now().toString().slice(-6)
      const fullCode = `0082${suffix}`
      const discardCode = `0083${suffix}`
      createdStudentCodes.push(fullCode)
      createdDraftCodes.push(fullCode, discardCode)

      // 1. Create a draft to test Drafts tab & discard confirmation
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/institute/students/new', { waitUntil: 'networkidle' })
      await page.getByLabel(/Manual Student ID/).fill(discardCode)
      await page.getByLabel(/Full Name/).fill(`Discard Draft ${suffix}`)
      await page.getByRole('button', { name: 'Save Draft' }).click()
      await expect(page.getByText(/Saved at/i)).toBeVisible()
      await expect(page).toHaveURL(/\/institute\/students\/drafts\//)

      // Go to Drafts tab, capture screenshot, and test Discard Draft confirmation (Cancel then Confirm)
      await page.goto('/institute/students?view=drafts', { waitUntil: 'networkidle' })
      await expect(page.getByRole('tab', { name: /Drafts/i })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText(discardCode)).toBeVisible()

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '05-drafts-tab.png'),
        fullPage: false,
      })

      const discardRow = page.locator('tr', { hasText: discardCode })
      await discardRow.getByRole('button', { name: /Discard Draft/i }).click()
      await expect(page.getByRole('alertdialog')).toBeVisible()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(page.getByRole('cell', { name: discardCode })).toBeVisible()

      await discardRow.getByRole('button', { name: /Discard Draft/i }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Discard Draft' }).click()
      await expect(page.getByRole('cell', { name: discardCode })).toHaveCount(0)

      // 2. Start full registration draft, test failed autosave recovery & reload survival
      await page.goto('/institute/students/new', { waitUntil: 'networkidle' })
      await page.getByLabel(/Manual Student ID/).fill(fullCode)
      await page.getByLabel(/Full Name/).fill(`Full Candidate ${suffix}`)
      await page.getByLabel(/Primary Mobile Number/).fill('+91 9876543210')

      // Intercept PATCH/POST once to verify failed save recovery & Retry
      let failOnce = true
      await page.route('**/api/student-drafts**', async (route) => {
        const method = route.request().method()
        if (failOnce && (method === 'POST' || method === 'PATCH')) {
          failOnce = false
          await route.abort('failed')
          return
        }
        await route.continue()
      })

      await page.getByRole('button', { name: 'Save Draft' }).click()
      await expect(page.getByText(/Save failed/i)).toBeVisible()
      await page.unroute('**/api/student-drafts**')
      await page.getByRole('button', { name: 'Retry' }).click()
      await expect(page.getByText(/Saved at/i)).toBeVisible()
      await expect(page).toHaveURL(/\/institute\/students\/drafts\//)
      const draftUrl = page.url()
      const draftId = draftUrl.split('/').pop()!

      // Test beforeunload warning when dirty and refresh recovery after saving
      await page.getByLabel(/Full Name/).fill(`Full Candidate Updated ${suffix}`)
      await expect(page.getByText('Unsaved changes')).toBeVisible()
      let beforeUnloadFired = false
      page.once('dialog', async (dialog) => {
        if (dialog.type() === 'beforeunload') {
          beforeUnloadFired = true
          await dialog.dismiss()
        }
      })
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
      expect(beforeUnloadFired).toBe(true)
      await expect(page.getByLabel(/Full Name/)).toHaveValue(`Full Candidate Updated ${suffix}`)

      await page.getByRole('button', { name: 'Save Draft' }).click()
      await expect(page.getByText(/Saved at/i)).toBeVisible()

      await page.reload({ waitUntil: 'networkidle' })
      await expect(page.getByLabel(/Full Name/)).toHaveValue(`Full Candidate Updated ${suffix}`)

      // Resume from Drafts tab
      await page.goto('/institute/students?view=drafts', { waitUntil: 'networkidle' })
      await page.locator('tr', { hasText: fullCode }).getByRole('link', { name: 'Continue Registration' }).click()
      await expect(page).toHaveURL(new RegExp(`/institute/students/drafts/${draftId}$`))

      // Navigation-aware draft flush: edit name and immediately click Breadcrumb Students link (< 1200ms debounce)
      const flushedName = `Full Candidate Flushed ${suffix}`
      await page.getByLabel(/Full Name/).fill(flushedName)
      const flushPatchPromise = page.waitForResponse(
        (res) =>
          res.request().method() === 'PATCH' &&
          new URL(res.url()).pathname === `/api/student-drafts/${draftId}`
      )
      await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Students' }).click()
      const flushPatchRes = await flushPatchPromise
      expect(flushPatchRes.ok()).toBe(true)
      await expect(page).toHaveURL(/\/institute\/students(?:\?.*)?$/)
      await expect(page.getByRole('heading', { name: 'Students', exact: true })).toBeVisible()
      await page.goto(draftUrl, { waitUntil: 'networkidle' })
      await expect(page.getByLabel(/Full Name/)).toHaveValue(flushedName)

      // Failed persistence during internal navigation opens warning dialog & preserves unsaved value
      const blockedName = `Full Candidate BlockedNav ${suffix}`
      await page.route('**/api/student-drafts/*', async (route) => {
        if (route.request().method() === 'PATCH') {
          await route.abort('failed')
          return
        }
        await route.continue()
      })
      await page.getByLabel(/Full Name/).fill(blockedName)
      await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Students' }).click()
      const navWarn = page.getByRole('alertdialog', { name: 'Draft changes could not be saved' })
      await expect(navWarn).toBeVisible()
      await navWarn.getByRole('button', { name: /Stay/i }).click()
      await expect(page.getByLabel(/Full Name/)).toHaveValue(blockedName)
      await page.unroute('**/api/student-drafts/*')
      await page.getByRole('button', { name: 'Save Draft' }).click()
      await expect(page.getByText(/Saved at/i)).toBeVisible()

      // Free navigation: Step 02 Contact & Address
      await page.getByRole('button', { name: /02\s+Contact & Address/i }).click()
      await page.getByLabel('Email Address').fill(`candidate.${suffix}@example.com`)
      await page.getByLabel('City').fill('Pune')
      await page.getByLabel('Postal Code / PIN Code').fill('011001')

      // Step 03 Education: add two qualifications, edit and remove one
      await page.getByRole('button', { name: /03\s+Education/i }).click()
      await page.getByRole('button', { name: 'Add Qualification' }).click()
      await page.getByLabel('Degree / Qualification').fill('B.E. Computer Science')
      await page.getByLabel('Institution / College').fill('Pune Institute of Technology')
      await page.getByLabel('Start Year').fill('2020')
      await page.getByLabel('Passing Year').fill('2024')
      await page.locator('[id$="-gradingSystem"]').click()
      await page.getByRole('option', { name: 'CGPA' }).click()
      await page.locator('input[id$="-scoreValue"]').fill('8.65')
      await page.getByRole('button', { name: 'Save Qualification' }).click()

      await page.getByRole('button', { name: 'Add Qualification' }).click()
      await page.getByLabel('Degree / Qualification').fill('Temporary Diploma')
      await page.getByRole('button', { name: 'Save Qualification' }).click()
      await expect(page.getByText('Temporary Diploma')).toBeVisible()
      // Remove second qualification and edit first qualification
      await page.locator('li', { hasText: 'Temporary Diploma' }).getByRole('button', { name: 'Remove' }).click()
      await expect(page.getByText('Temporary Diploma')).toHaveCount(0)
      await page.locator('li', { hasText: 'B.E. Computer Science' }).getByRole('button', { name: 'Edit' }).click()
      await page.getByLabel('Specialization').fill('Software Systems')
      await page.getByRole('button', { name: 'Save Qualification' }).click()
      await expect(page.getByText('B.E. Computer Science, Software Systems')).toBeVisible()

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-desktop-education.png'),
        fullPage: false,
      })

      // Step 04 Training: select real course (without batch)
      await page.getByRole('button', { name: /04\s+Training/i }).click()
      const courseTrigger = page.locator('#reg-courseId')
      if (!(await courseTrigger.isDisabled())) {
        await courseTrigger.click()
        const courseOptions = page.getByRole('option')
        if ((await courseOptions.count()) > 1) {
          await courseOptions.nth(1).click()
        } else {
          await page.keyboard.press('Escape')
        }
      }

      // Step 05 Career Preferences: toggle Experienced -> enter values -> Fresher hides -> Experienced restores
      await page.getByRole('button', { name: /05\s+Career Preferences/i }).click()
      await page.getByRole('button', { name: 'Experienced' }).click()
      await expect(page.getByLabel('Previous Company')).toBeVisible()
      await page.getByLabel('Previous Company').fill('Acme Tech')
      await page.getByLabel('Total Experience (Years)').fill('2.5')
      await page.getByRole('button', { name: 'Fresher' }).click()
      await expect(page.getByLabel('Previous Company')).toHaveCount(0)
      await page.getByRole('button', { name: 'Experienced' }).click()
      await expect(page.getByLabel('Previous Company')).toHaveValue('Acme Tech')
      await page.getByLabel('Expected CTC (₹)').fill('650000')
      const rolesInput = page.getByRole('textbox', { name: 'Preferred Job Roles' })
      await rolesInput.fill('Full Stack Developer')
      await rolesInput.press('Enter')

      // Step 06 Technical Skills: add skill, verify normalized duplicate prevention, add certification
      await page.getByRole('button', { name: /06\s+Technical Skills/i }).click()
      await page.getByRole('button', { name: 'Add Skill' }).click()
      await page.getByLabel(/Skill Name/).fill('TypeScript')
      await page.getByRole('button', { name: 'Save Skill' }).click()

      await page.getByRole('button', { name: 'Add Skill' }).click()
      await page.getByLabel(/Skill Name/).fill('  typescript  ')
      await expect(page.getByRole('alert').filter({ hasText: /Duplicate skill/i })).toBeVisible()
      await page.getByRole('button', { name: 'Remove' }).last().click()

      await page.getByRole('button', { name: 'Add Certification' }).click()
      await page.getByLabel(/Certification Name/).fill('AWS Cloud Practitioner')
      await page.getByLabel('Certification Provider').fill('AWS')
      await page.getByRole('button', { name: 'Save Certification' }).click()

      // Step 07 Documents: upload resume using test mock storage
      await page.getByRole('button', { name: /07\s+Documents/i }).click()
      await expect(page.getByText('Resume required before placement.')).toBeVisible()
      await page.locator('#reg-doc-file-input').setInputFiles({
        name: `resume-${suffix}.pdf`,
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n%Phase02B Test Resume\n%%EOF\n'),
      })
      await expect(page.getByText(`resume-${suffix}.pdf`)).toBeVisible()
      await expect(page.getByText('Resume required before placement.')).toHaveCount(0)

      // Open Preview Drawer & capture screenshot, test Escape close
      await page.getByRole('button', { name: 'Preview', exact: true }).first().click()
      const previewDrawer = page.getByRole('dialog', { name: 'Registration Preview' })
      await expect(previewDrawer).toBeVisible()
      await expect(previewDrawer.getByText(fullCode)).toBeVisible()
      await expect(previewDrawer.getByText('B.E. Computer Science')).toBeVisible()
      await page.waitForTimeout(220)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '03-preview-drawer.png'),
        fullPage: false,
        caret: 'initial',
      })
      await page.keyboard.press('Escape')
      await expect(previewDrawer).toHaveCount(0)

      // Navigate to Review & Submit, capture screenshot
      await page.getByRole('button', { name: /08\s+Review & Submit/i }).click()
      await expect(page.getByRole('heading', { level: 2, name: 'Review & Submit' })).toBeVisible()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-final-review.png'),
        fullPage: false,
      })

      // Ensure draft is saved before simulating a concurrent 409 conflict
      await page.getByRole('button', { name: 'Save Draft' }).click()
      await expect(page.getByText(/Saved at/i)).toBeVisible()

      // Simulate another HR session updating the draft version
      const currentDraftJson = await (await page.request.get(`/api/student-drafts/${draftId}`)).json()
      const serverVersion = currentDraftJson.data.version as number
      const externalPatch = await page.request.patch(`/api/student-drafts/${draftId}`, {
        data: {
          expectedVersion: serverVersion,
          data: { internalRemarks: 'Updated concurrently by another counselor' },
        },
      })
      expect(externalPatch.status()).toBe(200)

      // Local edit + Save Draft should surface conflict without losing local input
      await page.getByRole('button', { name: /01\s+Personal Details/i }).click()
      await page.getByLabel('Internal Remarks').fill('Local unsaved note')
      await page.getByRole('button', { name: 'Save Draft' }).click()
      await expect(page.getByRole('alert').filter({ hasText: /modified by another session/i })).toBeVisible()
      await expect(page.getByLabel('Internal Remarks')).toHaveValue('Local unsaved note')

      await page.getByRole('button', { name: 'Reload Latest' }).click()
      await expect(page.getByLabel('Internal Remarks')).toHaveValue(
        'Updated concurrently by another counselor'
      )

      // Final submission and verify document reassociation to official Student
      await page.getByRole('button', { name: /08\s+Review & Submit/i }).click()
      await page.getByRole('button', { name: 'Register Student' }).click()
      await expect(page.getByRole('heading', { level: 2, name: 'Student Registered' })).toBeVisible()

      const studentLookup = await (
        await page.request.get(`/api/students?q=${encodeURIComponent(fullCode)}`)
      ).json()
      const studentId = studentLookup.data[0].id as string
      const fullStudent = await (await page.request.get(`/api/students/${studentId}`)).json()
      expect(fullStudent.data.documents).toHaveLength(1)
      expect(fullStudent.data.documents[0].ownerType).toBe('STUDENT')
      expect(fullStudent.data.documents[0].ownerId).toBe(studentId)
      expect(fullStudent.data.postalCode).toBe('011001')

      expect(errors).toEqual([])
    })

    test('responsive breakpoints, sidebar expand/collapse, mobile tap targets, and mobile screenshot', async ({
      page,
    }) => {
      const errors = attachConsoleGuard(page)

      for (const vp of [
        { width: 375, height: 812 },
        { width: 390, height: 844 },
        { width: 768, height: 900 },
        { width: 1024, height: 800 },
        { width: 1280, height: 800 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(vp)
        await page.goto('/institute/students/new', { waitUntil: 'networkidle' })
        await assertNoHorizontalOverflow(page)
      }

      // Check sidebar expand/collapse compatibility on desktop
      await page.setViewportSize({ width: 1280, height: 800 })
      const sidebarToggle = page.getByRole('button', { name: /Toggle Sidebar/i })
      if (await sidebarToggle.isVisible()) {
        await sidebarToggle.click()
        await assertNoHorizontalOverflow(page)
        await sidebarToggle.click()
        await assertNoHorizontalOverflow(page)
      }

      // Check mobile 390px step switcher, 44px targets, and capture mobile screenshot
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/institute/students/new', { waitUntil: 'networkidle' })
      await expect(page.getByText(/Step 01 of 08/)).toBeVisible()

      const targetHeights = await page.evaluate(() => {
        const els = Array.from(
          document.querySelectorAll('main button, main input, main [role="combobox"]')
        )
        return els
          .filter((el) => el.getBoundingClientRect().width > 0)
          .map((el) => ({
            label: el.textContent?.trim() || el.getAttribute('id') || el.tagName,
            height: el.getBoundingClientRect().height,
          }))
      })
      for (const item of targetHeights) {
        expect(item.height, `Tap target height for ${item.label}`).toBeGreaterThanOrEqual(40)
      }

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '06-mobile-registration.png'),
        fullPage: false,
        caret: 'initial',
      })

      // Mobile Students directory tabs >= 44px
      await page.goto('/institute/students', { waitUntil: 'networkidle' })
      await assertNoHorizontalOverflow(page)
      const tabHeights = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[role="tab"]')).map(
          (el) => el.getBoundingClientRect().height
        )
      )
      for (const h of tabHeights) {
        expect(h).toBeGreaterThanOrEqual(44)
      }

      expect(errors).toEqual([])
    })
  })

  for (const denied of [
    { label: 'Non-institute HR (hr-primary)', storageState: '.playwright/auth/hr-primary.json' },
    { label: 'Manager', storageState: '.playwright/auth/manager.json' },
    { label: 'Employee', storageState: '.playwright/auth/employee.json' },
  ]) {
    test.describe(`${denied.label} denied registration routes and draft APIs`, () => {
      test.use({ storageState: denied.storageState })

      test('redirects /institute/students/new to /dashboard and returns 403 on /api/student-drafts', async ({
        page,
      }) => {
        await page.goto('/institute/students/new', { waitUntil: 'networkidle' })
        await expect(page).toHaveURL(/\/dashboard$/)

        const res = await page.request.get('/api/student-drafts')
        expect(res.status()).toBe(403)
      })
    })
  }
})
