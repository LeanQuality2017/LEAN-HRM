import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { test, expect, type Page } from '@playwright/test'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const SCREENSHOT_DIR = path.resolve(
  process.env.E2E_SCREENSHOT_DIR || path.join('test-results', 'screenshots-02c2b')
)

const E2E_PREFIX = '02C2B_E2E_'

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

test.describe('Phase 02C.2B: Student Profile Horizontal Tabs', () => {
  const courseId = `${E2E_PREFIX}course_1`
  const batchId = `${E2E_PREFIX}batch_1`
  const populatedStudentId = `${E2E_PREFIX}stu_full`
  const emptyStudentId = `${E2E_PREFIX}stu_empty`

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
          name: 'Full Stack Engineering',
          code: `${E2E_PREFIX}FSE`,
          durationWeeks: 16,
          fee: '45000.00',
        },
      })

      await prisma.batch.create({
        data: {
          id: batchId,
          companyId: ybw.id,
          courseId,
          name: 'Batch Orion 2026',
          startDate: new Date('2026-09-15'),
          endDate: new Date('2026-12-30'),
          status: 'ONGOING',
        },
      })

      await prisma.student.create({
        data: {
          id: populatedStudentId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}0101`,
          name: 'Karthik Subramanian',
          gender: 'MALE',
          dateOfBirth: new Date('2001-08-22'),
          phone: '+91 9840111222',
          email: 'karthik.0101@synthetic.test',
          addressLine1: '42 Mount Road',
          city: 'Chennai',
          state: 'Tamil Nadu',
          postalCode: '600002',
          country: 'India',
          status: 'IN_TRAINING',
          registrationDate: new Date('2026-09-10'),
          registrationSource: 'COLLEGE',
          intendedCourseId: courseId,
          intendedTrainingMode: 'HYBRID',
          languagesKnown: ['English', 'Tamil'],
          linkedinUrl: 'https://linkedin.com/in/synthetic-karthik',
          githubUrl: 'https://github.com/synthetic-karthik',
          educations: {
            create: [
              {
                companyId: ybw.id,
                level: 'UG',
                degreeName: 'B.Tech Information Technology',
                specialization: 'Software Systems',
                institution: 'MIT Campus',
                boardOrUniversity: 'Anna University',
                startYear: 2019,
                passingYear: 2023,
                academicStatus: 'COMPLETED',
                gradingSystem: 'CGPA',
                scoreValue: '8.75',
                maxScale: '10.00',
                activeBacklogs: 0,
                sortOrder: 0,
              },
              {
                companyId: ybw.id,
                level: 'HSC',
                degreeName: 'Higher Secondary (12th)',
                institution: 'DAV Senior Secondary School',
                boardOrUniversity: 'CBSE',
                startYear: 2017,
                passingYear: 2019,
                academicStatus: 'COMPLETED',
                gradingSystem: 'PERCENTAGE',
                scoreValue: '91.40',
                maxScale: '100.00',
                sortOrder: 1,
              },
            ],
          },
          enrollments: {
            create: {
              companyId: ybw.id,
              batchId,
              trainingMode: 'HYBRID',
              status: 'ACTIVE',
              enrolledAt: new Date('2026-09-14'),
            },
          },
          careerPreference: {
            create: {
              companyId: ybw.id,
              experienceType: 'EXPERIENCED',
              totalExperienceYears: '1.5',
              previousCompany: 'Acme Systems',
              previousDesignation: 'Junior Developer',
              currentCtcAmount: '420000.00',
              currentCtcFrequency: 'ANNUAL',
              expectedCtcAmount: '650000.00',
              expectedCtcFrequency: 'ANNUAL',
              preferredJobRoles: ['Full Stack Developer', 'Backend Engineer'],
              preferredLocations: ['Chennai', 'Bengaluru'],
              willingToRelocate: true,
              availabilityStatus: 'SERVING_NOTICE',
              noticePeriodDays: 30,
            },
          },
          skills: {
            create: [
              {
                companyId: ybw.id,
                name: 'TypeScript',
                normalizedName: 'typescript',
                category: 'Frontend',
                proficiencyLevel: 'ADVANCED',
                duration: '2 years',
              },
              {
                companyId: ybw.id,
                name: 'PostgreSQL',
                normalizedName: 'postgresql',
                category: 'Database',
                proficiencyLevel: 'INTERMEDIATE',
                duration: '1 year',
              },
            ],
          },
          certifications: {
            create: {
              companyId: ybw.id,
              name: 'AWS Certified Cloud Practitioner',
              provider: 'Amazon Web Services',
              completionDate: new Date('2025-11-10'),
              credentialId: 'AWS-CCP-9921',
            },
          },
        },
      })

      await prisma.document.createMany({
        data: [
          {
            ownerType: 'STUDENT',
            ownerId: populatedStudentId,
            type: 'RESUME',
            fileKey: `synthetic/${populatedStudentId}-resume.pdf`,
            fileName: 'karthik-resume.pdf',
            mime: 'application/pdf',
            size: 153600,
            uploadedBy: uploader.id,
          },
          {
            ownerType: 'STUDENT',
            ownerId: populatedStudentId,
            type: 'EDUCATION_CERTIFICATE',
            fileKey: `synthetic/${populatedStudentId}-degree.pdf`,
            fileName: 'btech-provisional.pdf',
            mime: 'application/pdf',
            size: 245760,
            uploadedBy: uploader.id,
          },
        ],
      })

      await prisma.student.create({
        data: {
          id: emptyStudentId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}0102`,
          name: 'Empty Profile Minimal',
          phone: '+91 9840222333',
          status: 'ENQUIRY',
          registrationDate: new Date('2026-11-01'),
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

  test.describe('Assigned YBW HR horizontal tabs, keyboard nav, refresh & screenshots', () => {
    test.use({ storageState: '.playwright/auth/hr-ybw.json' })

    test('renders all five tabs with populated and empty data at 1440px and 390px without overflow or console errors', async ({
      page,
    }) => {
      const consoleErrors = attachConsoleGuard(page)
      const returnTo = '/institute/students?page=1&pageSize=10'
      const populatedUrl = `/institute/students/${populatedStudentId}?returnTo=${encodeURIComponent(returnTo)}`

      // 1. Desktop 1440px: Populated student across all 5 tabs
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(populatedUrl, { waitUntil: 'networkidle' })

      // Preserved profile header, avatar, completion percentage
      await expect(page.getByRole('heading', { level: 1, name: 'Karthik Subramanian' })).toBeVisible()
      await expect(page.locator('[data-avatar-variant="male"]').first()).toBeVisible()
      await expect(page.getByRole('progressbar', { name: /Profile completion/i })).toBeVisible()
      await expect(page.getByText('100%').first()).toBeVisible()

      const tablist = page.getByRole('tablist', { name: 'Student profile sections' })
      await expect(tablist).toBeVisible()

      const tabNames = ['Overview', 'Education', 'Training', 'Career & Skills', 'Documents'] as const
      for (const label of tabNames) {
        await expect(tablist.getByRole('tab', { name: label })).toBeVisible()
      }

      // Overview active by default
      await expect(tablist.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { level: 2, name: 'Personal Information' })).toBeVisible()
      await assertNoHorizontalOverflow(page)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-desktop-overview-1440.png'),
        fullPage: false,
      })

      // Keyboard navigation: ArrowRight from Overview -> Education
      await tablist.getByRole('tab', { name: 'Overview' }).focus()
      await page.keyboard.press('ArrowRight')
      await expect(tablist.getByRole('tab', { name: 'Education' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { level: 2, name: /Educational Qualifications/i })).toBeVisible()
      await expect(page.getByText('B.Tech Information Technology')).toBeVisible()
      await expect(page.getByText('Higher Secondary (12th)')).toBeVisible()
      await expect(page.getByText('CGPA 8.75 / 10.00')).toBeVisible()
      await expect(page.getByText('91.40%')).toBeVisible()
      await assertNoHorizontalOverflow(page)

      // ArrowRight -> Training
      await page.keyboard.press('ArrowRight')
      await expect(tablist.getByRole('tab', { name: 'Training' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { level: 2, name: 'Training Overview' })).toBeVisible()
      await expect(page.getByText('Batch Orion 2026')).toBeVisible()
      await expect(page.getByText('Full Stack Engineering (02C2B_E2E_FSE)').first()).toBeVisible()
      await expect(page.getByText('₹45,000.00')).toBeVisible()
      await assertNoHorizontalOverflow(page)

      // ArrowRight -> Career & Skills
      await page.keyboard.press('ArrowRight')
      await expect(tablist.getByRole('tab', { name: 'Career & Skills' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { level: 2, name: 'Career Preferences' })).toBeVisible()
      await expect(page.getByText('Junior Developer at Acme Systems')).toBeVisible()
      await expect(page.getByText('₹6,50,000.00 (Per Year)')).toBeVisible()
      await expect(page.getByText('TypeScript')).toBeVisible()
      await expect(page.getByText('PostgreSQL')).toBeVisible()
      await expect(page.getByText('AWS Certified Cloud Practitioner')).toBeVisible()
      await expect(page.getByRole('link', { name: 'LinkedIn' })).toBeVisible()
      await assertNoHorizontalOverflow(page)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-desktop-career-skills-1440.png'),
        fullPage: false,
      })

      // Refresh preserves selected tab & returnTo param
      await expect(page).toHaveURL(/tab=career-skills/)
      await expect(page).toHaveURL(/returnTo=/)
      await page.reload({ waitUntil: 'networkidle' })
      await expect(tablist.getByRole('tab', { name: 'Career & Skills' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { level: 2, name: 'Career Preferences' })).toBeVisible()

      // Click Documents tab
      await tablist.getByRole('tab', { name: 'Documents' }).click()
      await expect(tablist.getByRole('tab', { name: 'Documents' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('Resume uploaded (1)')).toBeVisible()
      await expect(page.getByText('karthik-resume.pdf').first()).toBeVisible()
      await expect(page.getByText('btech-provisional.pdf')).toBeVisible()
      await assertNoHorizontalOverflow(page)

      // 2. Mobile 390px: check all tabs with zero page overflow + screenshots
      await page.setViewportSize({ width: 390, height: 844 })
      for (const label of tabNames) {
        await tablist.getByRole('tab', { name: label }).click()
        await expect(tablist.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true')
        await assertNoHorizontalOverflow(page)
      }
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '03-mobile-documents-390.png'),
        fullPage: false,
      })
      await tablist.getByRole('tab', { name: 'Education' }).click()
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-mobile-education-390.png'),
        fullPage: false,
      })

      // 3. Empty data student: verify meaningful empty states on all tabs at 1440px & 390px
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/institute/students/${emptyStudentId}`, { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Empty Profile Minimal' })).toBeVisible()

      await tablist.getByRole('tab', { name: 'Education' }).click()
      await expect(page.getByText('No educational qualifications recorded')).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await tablist.getByRole('tab', { name: 'Training' }).click()
      await expect(page.getByText('No batch enrollments yet')).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await tablist.getByRole('tab', { name: 'Career & Skills' }).click()
      await expect(page.getByText('No career preferences recorded')).toBeVisible()
      await expect(page.getByText('No technical skills added')).toBeVisible()
      await expect(page.getByText('No certifications recorded')).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await tablist.getByRole('tab', { name: 'Documents' }).click()
      await expect(page.getByText('Resume pending')).toBeVisible()
      await expect(page.getByText('No documents uploaded')).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 390, height: 844 })
      await assertNoHorizontalOverflow(page)

      expect(consoleErrors).toEqual([])
    })
  })
})
