import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { test, expect, type Page } from '@playwright/test'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const SCREENSHOT_DIR = path.resolve(
  process.env.E2E_SCREENSHOT_DIR || path.join('test-results', 'screenshots-02c2a')
)

const E2E_PREFIX = '02C2A_E2E_'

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

test.describe('Phase 02C.2A: Student Profile Overview Only', () => {
  const courseId = `${E2E_PREFIX}course_1`
  const batchId = `${E2E_PREFIX}batch_1`
  const primaryStudentId = `${E2E_PREFIX}stu_001`
  const archivedStudentId = `${E2E_PREFIX}stu_arch`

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
      const uploader = await prisma.user.findFirst({
        where: { role: 'HR', isActive: true },
        select: { id: true },
      })
      if (!ybw || !uploader) {
        throw new Error('Missing seeded INSTITUTE company or HR user in unihr_test')
      }

      await prisma.course.create({
        data: {
          id: courseId,
          companyId: ybw.id,
          name: 'Product Design & UI',
          code: `${E2E_PREFIX}UI`,
        },
      })

      await prisma.batch.create({
        data: {
          id: batchId,
          companyId: ybw.id,
          courseId,
          name: 'Cohort Alpha',
          startDate: new Date('2026-10-01'),
        },
      })

      await prisma.student.create({
        data: {
          id: primaryStudentId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}0042`,
          name: 'Nithya Raman',
          gender: 'FEMALE',
          dateOfBirth: new Date('2002-05-14'),
          phone: '+91 9840012345',
          alternatePhone: '+91 9840098765',
          email: 'nithya.0042@synthetic.test',
          addressLine1: '18 Cathedral Road',
          addressLine2: 'Gopalapuram',
          city: 'Chennai',
          district: 'Chennai',
          state: 'Tamil Nadu',
          postalCode: '600086',
          country: 'India',
          emergencyContactName: 'Lakshmi Raman',
          emergencyContactRelation: 'Mother',
          emergencyContactPhone: '+91 9840055511',
          status: 'IN_TRAINING',
          registrationDate: new Date('2026-12-01'),
          registrationSource: 'WALK_IN',
          intendedCourseId: courseId,
          educations: {
            create: {
              companyId: ybw.id,
              level: 'UG',
              degreeName: 'B.E. Computer Science',
              institution: 'Anna University',
              passingYear: 2024,
            },
          },
          enrollments: {
            create: {
              companyId: ybw.id,
              batchId,
              status: 'ACTIVE',
            },
          },
          careerPreference: {
            create: {
              companyId: ybw.id,
              experienceType: 'FRESHER',
              preferredJobRoles: ['Frontend Engineer'],
              preferredLocations: ['Chennai'],
              availabilityStatus: 'IMMEDIATE',
            },
          },
          skills: {
            create: {
              companyId: ybw.id,
              name: 'TypeScript',
              normalizedName: 'typescript',
            },
          },
        },
      })

      await prisma.document.create({
        data: {
          ownerType: 'STUDENT',
          ownerId: primaryStudentId,
          type: 'RESUME',
          fileKey: `synthetic/${primaryStudentId}.pdf`,
          fileName: 'nithya-resume.pdf',
          mime: 'application/pdf',
          size: 2048,
          uploadedBy: uploader.id,
        },
      })

      // Add extra students for pagination state verification
      for (let i = 2; i <= 12; i++) {
        const num = String(i).padStart(3, '0')
        await prisma.student.create({
          data: {
            id: `${E2E_PREFIX}stu_${num}`,
            companyId: ybw.id,
            code: `${E2E_PREFIX}${num}`,
            name: `Overview Cohort ${num}`,
            gender: i % 2 === 0 ? 'MALE' : 'NON_BINARY',
            phone: `+91 98401${String(10000 + i)}`,
            status: 'ENROLLED',
            registrationDate: new Date(Date.UTC(2026, 10, i)),
            intendedCourseId: courseId,
          },
        })
      }

      await prisma.student.create({
        data: {
          id: archivedStudentId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}ARCH`,
          name: 'Archived Profile Zero',
          gender: 'MALE',
          phone: '+91 9840077777',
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

  test.describe('Assigned YBW HR profile navigation, overview, screenshots & read-only checks', () => {
    test.use({ storageState: '.playwright/auth/hr-ybw.json' })

    test('renders dedicated overview at 1440px and 390px, preserves directory state, supports Edit & archived read-only', async ({
      page,
    }) => {
      const consoleErrors = attachConsoleGuard(page)

      // 1. Desktop 1440px: Start in directory, set pagination/filter, navigate to profile & return
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/institute/students', { waitUntil: 'networkidle' })

      await page.getByLabel('Rows per page').click()
      await page.getByRole('option', { name: '10 / page' }).click()
      await expect(page.getByText(/Page 1 of/)).toBeVisible()

      // Filter via course in Filters drawer
      await page.getByRole('button', { name: 'Filters' }).click()
      const filtersDialog = page.getByRole('dialog', { name: 'Filter Students' })
      await expect(filtersDialog).toBeVisible()
      await filtersDialog.getByLabel('Course').click()
      await page.getByRole('option', { name: 'Product Design & UI' }).click()
      await filtersDialog.getByRole('button', { name: 'Apply Filters' }).click()
      await expect(filtersDialog).toBeHidden()
      await expect(page).toHaveURL(/pageSize=10/)
      await expect(page).toHaveURL(new RegExp(`courseId=${courseId}`))

      // Click student name link to go to dedicated profile
      await page.locator('table').getByRole('link', { name: 'Nithya Raman' }).click()
      await expect(page).toHaveURL(new RegExp(`/institute/students/${primaryStudentId}`))

      // Verify Profile Header & Overview
      await expect(page.getByRole('heading', { level: 1, name: 'Nithya Raman' })).toBeVisible()
      await expect(page.locator('[data-avatar-variant="female"]').first()).toBeVisible()
      await expect(page.getByText(`${E2E_PREFIX}0042`).first()).toBeVisible()
      await expect(page.getByText('In Training').first()).toBeVisible()
      await expect(page.getByText('100%').first()).toBeVisible()
      await expect(page.getByRole('progressbar', { name: /Profile completion/i })).toBeVisible()

      // Single breadcrumb on desktop: global header breadcrumb visible, mobile page breadcrumb hidden
      const headerBreadcrumb = page.getByRole('navigation', { name: 'Breadcrumb', exact: true })
      await expect(headerBreadcrumb.getByText('Student Profile')).toBeVisible()
      await expect(headerBreadcrumb.getByText(primaryStudentId)).toHaveCount(0)

      const pageBreadcrumb = page.getByRole('navigation', { name: 'Breadcrumbs', exact: true })
      await expect(pageBreadcrumb).toBeHidden()

      // Overview sections content
      await expect(page.getByRole('heading', { level: 2, name: 'Personal Information' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Contact Details' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Address' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Emergency Contact' })).toBeVisible()
      await expect(page.getByText('14 May 2002')).toBeVisible()
      await expect(page.getByText('Walk-in')).toBeVisible()
      await expect(page.getByText('+91 9840012345')).toBeVisible()
      await expect(page.getByText('+91 9840098765')).toBeVisible()
      await expect(page.getByText('nithya.0042@synthetic.test')).toBeVisible()
      await expect(page.getByText('18 Cathedral Road, Gopalapuram')).toBeVisible()
      await expect(page.getByText('Lakshmi Raman (Mother)')).toBeVisible()
      await expect(page.getByText('+91 9840055511')).toBeVisible()

      // Verify Overview tab is active in the horizontal profile tabs
      await expect(page.getByRole('tablist', { name: 'Student profile sections' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')

      // Desktop screenshot at 1440px
      await assertNoHorizontalOverflow(page)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-desktop-student-profile-1440.png'),
        fullPage: false,
      })

      // Sidebar toggle compatibility on desktop
      const collapseBtn = page.getByRole('button', { name: /Toggle Sidebar/i })
      if ((await collapseBtn.count()) > 0) {
        await collapseBtn.first().click()
        await assertNoHorizontalOverflow(page)
        await collapseBtn.first().click()
      }

      // Section-level Edit drawer works when active
      await page.getByRole('button', { name: 'Edit Personal Information' }).click()
      const editDialog = page.getByRole('dialog', { name: 'Edit Personal Information' })
      await expect(editDialog).toBeVisible()
      await editDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(editDialog).toBeHidden()

      // Back to Students preserves directory filters & pageSize
      await page.getByRole('link', { name: 'Back to Students' }).click()
      await expect(page).toHaveURL(new RegExp(`pageSize=10`))
      await expect(page).toHaveURL(new RegExp(`courseId=${courseId}`))
      await expect(page.getByRole('heading', { level: 1, name: 'Students' })).toBeVisible()

      // Quick Preview -> View Student navigates to dedicated profile
      await page.locator('table').getByRole('button', { name: 'Quick preview Nithya Raman' }).click()
      const previewDrawer = page.getByRole('dialog', { name: 'Student Preview' })
      await expect(previewDrawer).toBeVisible()
      await previewDrawer.getByRole('link', { name: 'View Student' }).click()
      await expect(page).toHaveURL(new RegExp(`/institute/students/${primaryStudentId}`))

      // 2. Mobile 390px check + screenshot (mobile breadcrumb visible when global header breadcrumb hidden)
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(page.getByRole('heading', { level: 1, name: 'Nithya Raman' })).toBeVisible()
      await expect(pageBreadcrumb).toBeVisible()
      await expect(pageBreadcrumb.getByRole('link', { name: 'Students' })).toBeVisible()
      await expect(pageBreadcrumb.getByText('Nithya Raman')).toHaveAttribute('aria-current', 'page')
      await assertNoHorizontalOverflow(page)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-mobile-student-profile-390.png'),
        fullPage: true,
      })

      // 3. Archived student read-only check (no Edit buttons)
      await page.goto(`/institute/students/${archivedStudentId}`, { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Archived Profile Zero' })).toBeVisible()
      await expect(page.getByText(/Editing is locked until restored/i)).toBeVisible()
      await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0)

      expect(consoleErrors).toEqual([])
    })
  })

  test.describe('Non-institute Employee role denied', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('redirects unauthorized employee away from student profile', async ({ page }) => {
      await page.goto(`/institute/students/${primaryStudentId}`, { waitUntil: 'networkidle' })
      await expect(page).toHaveURL(/\/dashboard$/)
    })
  })
})
