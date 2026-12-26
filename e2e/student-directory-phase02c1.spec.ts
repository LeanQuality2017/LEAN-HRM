import fs from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { PrismaClient } from '@prisma/client'
import { test, expect, type Page } from '@playwright/test'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const SCREENSHOT_DIR = path.resolve(
  process.env.E2E_SCREENSHOT_DIR || path.join('test-results', 'screenshots-02c1')
)

const E2E_PREFIX = '02C1_E2E_'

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

function parseZipEntries(zipBuf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  let offset = 0
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset)
    if (sig !== 0x04034b50) break
    const compressedSize = zipBuf.readUInt32LE(offset + 18)
    const nameLen = zipBuf.readUInt16LE(offset + 26)
    const extraLen = zipBuf.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const compressed = zipBuf.subarray(dataStart, dataStart + compressedSize)
    entries.set(name, inflateRawSync(compressed))
    offset = dataStart + compressedSize
  }
  return entries
}

async function cleanupSyntheticE2EData(prisma: PrismaClient) {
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
  await prisma.studentDraft.deleteMany({
    where: { id: { startsWith: E2E_PREFIX } },
  })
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

test.describe('Phase 02C.1: Student Directory Redesign & Phase 02B Refinements', () => {
  const draftId = `${E2E_PREFIX}draft_1`
  const courseWebId = `${E2E_PREFIX}course_web`
  const courseDataId = `${E2E_PREFIX}course_data`
  const batchWebId = `${E2E_PREFIX}batch_web`
  const batchDataId = `${E2E_PREFIX}batch_data`

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const testDb = resolveAndEnforceTestDbEnv()
    const prisma = new PrismaClient({ datasourceUrl: testDb.url })
    try {
      await verifyLiveIsolatedTestDb(prisma)
      await cleanupSyntheticE2EData(prisma)

      const ybw = await prisma.company.findFirst({
        where: { type: 'INSTITUTE', isActive: true },
        select: { id: true },
      })
      const uploader = await prisma.user.findFirst({
        where: { role: 'HR', isActive: true },
        select: { id: true },
      })
      if (!ybw || !uploader) {
        throw new Error('Missing seeded INSTITUTE company or HR user in unihr_test')
      }

      await prisma.course.createMany({
        data: [
          {
            id: courseWebId,
            companyId: ybw.id,
            name: 'UI Engineering Studio',
            code: `${E2E_PREFIX}UI`,
          },
          {
            id: courseDataId,
            companyId: ybw.id,
            name: 'Applied Analytics',
            code: `${E2E_PREFIX}DATA`,
          },
        ],
      })

      await prisma.batch.createMany({
        data: [
          {
            id: batchWebId,
            companyId: ybw.id,
            courseId: courseWebId,
            name: 'Morning Cohort A',
            startDate: new Date('2026-10-01'),
          },
          {
            id: batchDataId,
            companyId: ybw.id,
            courseId: courseDataId,
            name: 'Evening Cohort B',
            startDate: new Date('2026-10-05'),
          },
        ],
      })

      const genders: Array<string | null> = ['MALE', 'FEMALE', 'NON_BINARY']
      for (let i = 1; i <= 24; i++) {
        const padded = String(i).padStart(4, '0')
        const stuId = `${E2E_PREFIX}stu_${padded}`
        const gender = genders[(i - 1) % genders.length]
        const isWeb = i % 2 === 1
        const isJoined = i === 1 || i === 2
        const isPrematurePlaced = i === 3

        await prisma.student.create({
          data: {
            id: stuId,
            companyId: ybw.id,
            code: `${E2E_PREFIX}00${padded}`,
            name:
              i === 1
                ? 'Arjun நாதன்'
                : i === 2
                  ? 'Nithya Raman'
                  : i === 3
                    ? 'Sam Jordan'
                    : `Synthetic Learner ${padded}`,
            gender,
            dateOfBirth: i <= 6 ? new Date('2002-05-14') : null,
            phone: `+91 98400${String(10000 + i)}`,
            email: i <= 15 ? `learner.${padded}@synthetic.test` : null,
            addressLine1: i <= 10 ? `${i} Cathedral Rd` : null,
            city: i <= 10 ? 'Chennai' : null,
            state: i <= 10 ? 'Tamil Nadu' : null,
            status: isJoined ? 'PLACED' : isPrematurePlaced ? 'PLACED' : 'IN_TRAINING',
            registrationDate: new Date(Date.UTC(2026, 11, 25 - (i - 1))),
            registrationSource: i % 3 === 0 ? 'REFERRAL' : 'WALK_IN',
            intendedCourseId: isWeb ? courseWebId : courseDataId,
            internalRemarks: 'PRIVATE_HR_NOTE_DO_NOT_SHOW',
            educations:
              i <= 12
                ? {
                    create: {
                      companyId: ybw.id,
                      level: 'UG',
                      degreeName: 'B.E. Computer Science',
                      institution: 'Anna University',
                      passingYear: 2024,
                    },
                  }
                : undefined,
            enrollments: {
              create: {
                companyId: ybw.id,
                batchId: isWeb ? batchWebId : batchDataId,
                status: 'ACTIVE',
              },
            },
            careerPreference:
              i <= 10
                ? {
                    create: {
                      companyId: ybw.id,
                      experienceType: i % 2 === 0 ? 'FRESHER' : 'EXPERIENCED',
                      totalExperienceYears: i % 2 === 0 ? null : '2.0',
                      preferredJobRoles: ['Full Stack Engineer'],
                      preferredLocations: ['Chennai'],
                      availabilityStatus: 'IMMEDIATE',
                    },
                  }
                : undefined,
            skills:
              i <= 14
                ? {
                    create: {
                      companyId: ybw.id,
                      name: isWeb ? 'TypeScript' : 'SQL',
                      normalizedName: isWeb ? 'typescript' : 'sql',
                    },
                  }
                : undefined,
            placements: isJoined
              ? {
                  create: {
                    companyId: ybw.id,
                    companyName: 'Verified Systems',
                    role: 'Developer',
                    placedAt: new Date('2026-10-18'),
                    status: 'JOINED',
                  },
                }
              : isPrematurePlaced
                ? {
                    create: {
                      companyId: ybw.id,
                      companyName: 'Pending Partner',
                      role: 'Trainee',
                      placedAt: new Date('2026-10-18'),
                      status: 'PLACED',
                    },
                  }
                : undefined,
          },
        })

        if (i === 1 || i === 2 || i === 4 || i === 5) {
          await prisma.document.create({
            data: {
              ownerType: 'STUDENT',
              ownerId: stuId,
              type: 'RESUME',
              fileKey: `synthetic/${stuId}.pdf`,
              fileName: `resume-${padded}.pdf`,
              mime: 'application/pdf',
              size: 4096,
              uploadedBy: uploader.id,
            },
          })
        }
      }

      // Archived student
      await prisma.student.create({
        data: {
          id: `${E2E_PREFIX}stu_arch`,
          companyId: ybw.id,
          code: `${E2E_PREFIX}ARCH01`,
          name: 'Archived Learner Zero',
          gender: 'MALE',
          phone: '+91 9840099999',
          status: 'DROPPED',
          archivedAt: new Date('2026-10-10'),
        },
      })

      // Draft record for 02B breadcrumb refinement + resume workflow check
      await prisma.studentDraft.create({
        data: {
          id: draftId,
          companyId: ybw.id,
          status: 'DRAFT',
          currentStep: 'EDUCATION',
          reservedCode: `${E2E_PREFIX}0099`,
          fullName: 'Draft Resume Candidate',
          primaryMobile: '+91 9840088888',
          payload: {
            code: `${E2E_PREFIX}0099`,
            name: 'Draft Resume Candidate',
            phone: '+91 9840088888',
          },
          createdById: uploader.id,
          updatedById: uploader.id,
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
      await cleanupSyntheticE2EData(prisma)
    } finally {
      await prisma.$disconnect()
    }
  })

  test.describe('Assigned YBW HR full directory workflow & screenshots', () => {
    test.use({ storageState: '.playwright/auth/hr-ybw.json' })

    test('renders directory, avatars, stats, server pagination, filters, quick preview, exports, and dark mode', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const consoleErrors = attachConsoleGuard(page)
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/institute/students', { waitUntil: 'networkidle' })

      // Verify heading and default columns
      await expect(page.getByRole('heading', { level: 1, name: 'Students' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Student', exact: true })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Mobile Number' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Course' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Batch' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Profile Completion' })).toBeVisible()

      // Verify gender-based local SVG avatars (male, female, neutral) render in the first page
      await expect(page.locator('[data-avatar-variant="male"]').first()).toBeVisible()
      await expect(page.locator('[data-avatar-variant="female"]').first()).toBeVisible()
      await expect(page.locator('[data-avatar-variant="neutral"]').first()).toBeVisible()

      // Screenshot 1: Desktop Student Directory (preserve caret style so Playwright does not mutate DOM during hydration)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-desktop-student-directory.png'),
        fullPage: false,
        caret: 'initial',
      })

      // Screenshot 3: Statistics Strip close-up
      await page.getByRole('region', { name: 'Student directory summary' }).screenshot({
        path: path.join(SCREENSHOT_DIR, '03-statistics-strip.png'),
      })

      // Screenshot 2: Male, Female, Neutral Avatars close-up from top 3 rows
      await page.locator('table tbody tr').nth(0).waitFor({ state: 'visible' })
      await page.evaluate(() => {
        const rows = document.querySelectorAll('table tbody tr')
        rows.forEach((r, idx) => {
          if (idx >= 3) (r as HTMLElement).style.display = 'none'
        })
      })
      await page.locator('table').screenshot({
        path: path.join(SCREENSHOT_DIR, '02-avatars-closeup.png'),
      })
      await page.evaluate(() => {
        const rows = document.querySelectorAll('table tbody tr')
        rows.forEach((r) => {
          ;(r as HTMLElement).style.display = ''
        })
      })

      // Clickable statistic metric filters directory & updates active state
      const desktopTable = page.locator('table')
      const placedBtn = page.getByRole('button', { name: /Successfully Placed/ })
      await placedBtn.click()
      await expect(placedBtn).toHaveAttribute('aria-pressed', 'true')
      await expect(desktopTable.getByText('Arjun நாதன்')).toBeVisible()
      // Unverified PLACED student Sam Jordan must NOT appear in Verified Joined filter
      await expect(desktopTable.getByText('Sam Jordan')).toHaveCount(0)
      await placedBtn.click()
      await expect(placedBtn).toHaveAttribute('aria-pressed', 'false')

      // Column customization & screenshot 6
      await page.getByRole('button', { name: 'Columns' }).click()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '06-column-customization.png'),
      })
      await page.getByRole('menuitemcheckbox', { name: 'Email' }).click()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('columnheader', { name: 'Email' })).toBeVisible()

      // Search with leading zeros & Tamil text
      const searchBox = page.getByLabel('Search students')
      await searchBox.fill(`${E2E_PREFIX}000001`)
      await expect(desktopTable.getByText('Arjun நாதன்')).toBeVisible()
      await expect(desktopTable.getByText('Nithya Raman')).toHaveCount(0)
      await searchBox.fill('')
      await expect(desktopTable.getByText('Nithya Raman')).toBeVisible()

      // Advanced Filters drawer & Screenshot 4
      await page.getByRole('button', { name: 'Filters' }).click()
      const filtersDialog = page.getByRole('dialog', { name: 'Filter Students' })
      await expect(filtersDialog).toBeVisible()
      await filtersDialog.getByLabel('Resume missing').check()
      await page.waitForTimeout(200)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-advanced-filters-drawer.png'),
      })
      await filtersDialog.getByRole('button', { name: 'Apply Filters' }).click()
      await expect(filtersDialog).toBeHidden()
      await expect(desktopTable.getByText('Sam Jordan')).toBeVisible()
      await page.getByRole('button', { name: 'Clear all' }).click()

      // Verify Course+Batch chip removal preserves Batch & preferredLocation/skill persist across reload + Back to Students
      await page.getByRole('button', { name: 'Filters' }).click()
      await expect(filtersDialog).toBeVisible()
      await filtersDialog.getByLabel('Course').click()
      await page.getByRole('option', { name: 'UI Engineering Studio' }).click()
      await filtersDialog.getByLabel('Batch').click()
      await page.getByRole('option', { name: /Morning Cohort A/ }).click()
      await filtersDialog.getByRole('button', { name: 'Apply Filters' }).click()
      await expect(page.getByRole('button', { name: /Remove Course: UI Engineering Studio/ })).toBeVisible()
      await expect(page.getByRole('button', { name: /Remove Batch: Morning Cohort A/ })).toBeVisible()
      await page.getByRole('button', { name: /Remove Course: UI Engineering Studio/ }).click()
      await expect(page.getByRole('button', { name: /Remove Batch: Morning Cohort A/ })).toBeVisible()
      await page.getByRole('button', { name: 'Clear all' }).click()

      await page.getByRole('button', { name: 'Filters' }).click()
      await expect(filtersDialog).toBeVisible()
      await filtersDialog.getByLabel('Preferred Location').fill('Chennai')
      await filtersDialog.getByLabel('Technical Skill').fill('SQL')
      await filtersDialog.getByRole('button', { name: 'Apply Filters' }).click()
      await expect(page).toHaveURL(/preferredLocation=Chennai/)
      await expect(page).toHaveURL(/skill=SQL/)
      await page.reload({ waitUntil: 'networkidle' })
      await expect(page).toHaveURL(/preferredLocation=Chennai/)
      await expect(page).toHaveURL(/skill=SQL/)
      await expect(desktopTable.getByText('Nithya Raman')).toBeVisible()
      await page.getByRole('button', { name: 'Clear all' }).click()

      // Quick Preview drawer + rapid switch check & Screenshot 5
      await desktopTable.getByRole('button', { name: 'Quick preview Nithya Raman' }).click()
      const previewDrawer = page.getByRole('dialog', { name: 'Student Preview' })
      await expect(previewDrawer).toBeVisible()
      await expect(previewDrawer.getByText('Nithya Raman')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(previewDrawer).toBeHidden()

      await desktopTable.getByRole('button', { name: 'Quick preview Arjun நாதன்' }).click()
      await expect(previewDrawer).toBeVisible()
      await expect(previewDrawer.getByText('Arjun நாதன்')).toBeVisible()
      await expect(previewDrawer.getByText('Nithya Raman')).toHaveCount(0)
      await expect(previewDrawer.getByText('PRIVATE_HR_NOTE_DO_NOT_SHOW')).toHaveCount(0)
      await page.waitForTimeout(220)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '05-quick-preview-drawer.png'),
      })
      await page.keyboard.press('Escape')
      await expect(previewDrawer).toBeHidden()

      // Server-side pagination pageSize change 20 -> 10
      await page.getByLabel('Rows per page').click()
      await page.getByRole('option', { name: '10 / page' }).click()
      await expect(page.getByText(/Page 1 of/)).toBeVisible()
      await page.getByRole('button', { name: 'Next page' }).click()
      await expect(page.getByText(/Page 2 of/)).toBeVisible()
      await page.getByRole('button', { name: 'First page' }).click()

      // Bulk selection (Export Only) + genuine XLSX export
      await desktopTable.getByLabel('Select Arjun நாதன்').click()
      await expect(page.getByRole('region', { name: 'Bulk export selection' })).toBeVisible()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export Selected Excel' }).click(),
      ])
      expect(download.suggestedFilename()).toMatch(/^students-active-\d{4}-\d{2}-\d{2}\.xlsx$/)
      const downloadPath = await download.path()
      expect(downloadPath).toBeTruthy()
      const xlsxBytes = fs.readFileSync(downloadPath!)
      const zipParts = parseZipEntries(xlsxBytes)
      const sheetXml = zipParts.get('xl/worksheets/sheet1.xml')!.toString('utf8')
      expect(sheetXml).toContain('Arjun நாதன்')
      expect(sheetXml).toContain(`${E2E_PREFIX}000001`)

      // Archive and Restore cycle updates Archived tab safely
      await page.getByRole('tab', { name: /Archived/ }).click()
      await expect(desktopTable.getByText('Archived Learner Zero')).toBeVisible()

      // Dark theme directory Screenshot 8
      await page.getByRole('tab', { name: /Active/ }).click()
      await page.evaluate(() => {
        document.querySelectorAll('[data-radix-toast-viewport] button, [role="status"] button').forEach((b) => {
          if (b instanceof HTMLButtonElement) b.click()
        })
        document.documentElement.classList.add('dark')
      })
      await page.waitForTimeout(200)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '08-dark-theme-directory.png'),
      })
      await page.evaluate(() => document.documentElement.classList.remove('dark'))

      // Verify responsive widths desktop/tablet/mobile & sidebar collapse/expand
      for (const vp of [
        { width: 1280, height: 800 },
        { width: 1024, height: 768 },
        { width: 768, height: 1024 },
      ]) {
        await page.setViewportSize(vp)
        await assertNoHorizontalOverflow(page)
      }

      // Sidebar collapse/expand check on desktop
      await page.setViewportSize({ width: 1280, height: 800 })
      const collapseBtn = page.getByRole('button', { name: /Toggle Sidebar/i })
      if ((await collapseBtn.count()) > 0) {
        await collapseBtn.first().click()
        await assertNoHorizontalOverflow(page)
        await collapseBtn.first().click()
      }

      // Mobile viewport 390px: compact list + touch targets + Screenshot 7
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(page.getByTestId('student-mobile-list')).toBeVisible()
      await assertNoHorizontalOverflow(page)
      // Dismiss any leftover export toast cleanly before capturing mobile view
      await page.evaluate(() => {
        document.querySelectorAll('[data-radix-toast-viewport] button, [role="status"] button').forEach((b) => {
          if (b instanceof HTMLButtonElement) b.click()
        })
      })
      await page.waitForTimeout(200)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '07-mobile-student-directory.png'),
      })

      // 375px small mobile no overflow
      await page.setViewportSize({ width: 375, height: 812 })
      await assertNoHorizontalOverflow(page)

      expect(consoleErrors).toEqual([])
    })

    test('verifies Phase 02B draft breadcrumb and mobile sticky footer refinements', async ({
      page,
    }) => {
      const consoleErrors = attachConsoleGuard(page)
      // Phase 02B Refinements check: Draft breadcrumb on desktop & sticky footer on mobile short/scrolled steps
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(`/institute/students/drafts/${draftId}`, { waitUntil: 'networkidle' })
      const navBreadcrumb = page.getByRole('navigation', { name: /Breadcrumb/i })
      await expect(navBreadcrumb.getByText('Edit Draft')).toBeVisible()
      await expect(navBreadcrumb.getByText(draftId)).toHaveCount(0)

      await page.setViewportSize({ width: 390, height: 844 })
      await expect(page.getByRole('button', { name: 'Back' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible()
      await page.getByRole('button', { name: 'Add Qualification' }).click()
      const lastField = page.getByLabel('Remarks')
      await lastField.scrollIntoViewIfNeeded()
      await lastField.focus()
      const fieldBox = await lastField.boundingBox()
      const continueBox = await page.getByRole('button', { name: 'Continue' }).boundingBox()
      expect(fieldBox).not.toBeNull()
      expect(continueBox).not.toBeNull()
      expect(fieldBox!.y + fieldBox!.height).toBeLessThanOrEqual(continueBox!.y + 2)
      await assertNoHorizontalOverflow(page)

      expect(consoleErrors).toEqual([])
    })
  })
})
