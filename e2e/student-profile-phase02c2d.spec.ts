import fs from 'node:fs'
import { createIsolatedRoleContext } from './role-auth'
import path from 'node:path'
import sharp from 'sharp'
import { Prisma, PrismaClient } from '@prisma/client'
import { test, expect, type Locator, type Page } from './fixtures'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const SCREENSHOT_DIR = path.resolve(
  process.env.E2E_SCREENSHOT_DIR || path.join('test-results', 'screenshots-02c2d')
)

const E2E_PREFIX = '02C2D_E2E_'

test.use({ channel: 'chromium' })

function buildValidOnePagePdf(lines: string[]): Buffer {
  const escapedLines = lines.map((l) => l.replace(/[()\\]/g, '\\$&'))
  const textOps = escapedLines
    .map((line, idx) => `BT\n/F1 ${idx === 0 ? 18 : 12} Tf\n72 ${720 - idx * 24} Td\n(${line}) Tj\nET\n`)
    .join('')

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(textOps, 'utf8')} >>\nstream\n${textOps}endstream\nendobj\n`,
  ]
  const header = '%PDF-1.4\n'
  const offsets: number[] = []
  let body = header
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'))
    body += obj
  }
  const xrefStart = Buffer.byteLength(body, 'utf8')
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(body + xref + trailer, 'utf8')
}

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

async function measureProgressFillRatio(progressLocator: Locator): Promise<number> {
  // Wait for CSS inline-size transition (150ms) to finish before sampling pixels
  await progressLocator.page().waitForTimeout(260)
  const pngBuffer = await progressLocator.screenshot()
  const { data, info } = await sharp(pngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const midY = Math.floor(info.height / 2)
  let filledColumns = 0
  for (let x = 0; x < info.width; x++) {
    const idx = (midY * info.width + x) * 4
    const r = data[idx] ?? 255
    const g = data[idx + 1] ?? 255
    const b = data[idx + 2] ?? 255
    // Fill color in light mode is #92400E (warm dark amber: r > 110, r - b > 80)
    if (r > 100 && r - b > 70 && g < 120) {
      filledColumns++
    }
  }
  return filledColumns / info.width
}

async function cleanupSyntheticData(prisma: PrismaClient) {
  await prisma.auditLog.deleteMany({
    where: { entity: 'Student', entityId: { startsWith: E2E_PREFIX } },
  })
  const students = await prisma.student.findMany({
    where: { code: { startsWith: E2E_PREFIX } },
    select: { id: true },
  })
  const studentIds = students.map((s) => s.id)
  if (studentIds.length > 0) {
    await prisma.document.deleteMany({
      where: { ownerType: 'STUDENT', ownerId: { in: studentIds } },
    })
    await prisma.auditLog.deleteMany({
      where: { entity: 'Student', entityId: { in: studentIds } },
    })
    await prisma.feePayment.deleteMany({
      where: { studentId: { in: studentIds }, kind: 'REFUND' },
    })
    await prisma.feePayment.deleteMany({
      where: { studentId: { in: studentIds } },
    })
  }
  await prisma.assessmentResult.deleteMany({
    where: { assessmentId: { startsWith: E2E_PREFIX } },
  })
  await prisma.assessment.deleteMany({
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

test.describe('Phase 02C.2D: Student Profile Fees, Assessments, History & Refinements', () => {
  const course1Id = `${E2E_PREFIX}crs_1`
  const course2Id = `${E2E_PREFIX}crs_2`
  const batch1Id = `${E2E_PREFIX}bat_1`
  const batch2Id = `${E2E_PREFIX}bat_2`
  const sodiumId = `${E2E_PREFIX}stu_sodium`
  const sodiumCode = `${E2E_PREFIX}SOD01`
  const bariumId = `${E2E_PREFIX}stu_barium`
  const potassiumArchivedId = `${E2E_PREFIX}stu_potassium`
  const calciumZeroPctId = `${E2E_PREFIX}stu_calcium`

  const syntheticPdfV1 = buildValidOnePagePdf([
    'Sodium Chloride - Analytical Resume V1',
    'Student ID: 02C2D_E2E_SOD01',
    'Specialization: Inorganic Titration & Spectroscopy',
  ])
  const syntheticPdfV2 = buildValidOnePagePdf([
    'Sodium Chloride - Analytical Resume V2 Updated',
    'Student ID: 02C2D_E2E_SOD01',
    'Updated Qualification: M.Sc Chemistry',
  ])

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
      const hrUser = await prisma.user.findFirst({
        where: { email: 'hr.ybw@unihr.test' },
        select: { id: true },
      })
      if (!ybw || !hrUser) {
        throw new Error('Missing seeded YBW institute or hr.ybw@unihr.test user in unihr_test')
      }

      await prisma.course.createMany({
        data: [
          {
            id: course1Id,
            companyId: ybw.id,
            name: 'Analytical Chemistry',
            code: `${E2E_PREFIX}ACH`,
            durationWeeks: 12,
            fee: new Prisma.Decimal('40000.00'),
          },
          {
            id: course2Id,
            companyId: ybw.id,
            name: 'Chromatography Lab',
            code: `${E2E_PREFIX}CHR`,
            durationWeeks: 8,
            fee: new Prisma.Decimal('20000.00'),
          },
        ],
      })

      await prisma.batch.createMany({
        data: [
          {
            id: batch1Id,
            companyId: ybw.id,
            courseId: course1Id,
            name: 'Helium Cohort A',
            startDate: new Date('2026-10-01'),
            status: 'ONGOING',
          },
          {
            id: batch2Id,
            companyId: ybw.id,
            courseId: course1Id,
            name: 'Neon Cohort B',
            startDate: new Date('2026-11-01'),
            status: 'ONGOING',
          },
        ],
      })

      // Student 1: Sodium Chloride (85% completion initially -> reaches 100% upon Resume upload)
      await prisma.student.create({
        data: {
          id: sodiumId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}SOD01`,
          name: 'Sodium Chloride',
          gender: 'MALE',
          dateOfBirth: new Date('2001-05-12'),
          phone: '09840020001',
          email: 'sodium.chloride@synthetic.test',
          addressLine1: '10 Valence Lane',
          city: 'Chennai',
          state: 'Tamil Nadu',
          status: 'IN_TRAINING',
          registrationDate: new Date('2026-10-01'),
          intendedCourseId: course1Id,
          createdById: hrUser.id,
          updatedById: hrUser.id,
          enrollments: {
            create: [
              { companyId: ybw.id, batchId: batch1Id, status: 'ACTIVE', enrolledAt: new Date('2026-10-02T09:00:00Z') },
              // Second batch of the same course to verify zero double-counting of course fee
              { companyId: ybw.id, batchId: batch2Id, status: 'ACTIVE', enrolledAt: new Date('2026-11-02T09:00:00Z') },
            ],
          },
          educations: {
            create: [
              {
                companyId: ybw.id,
                level: 'UG',
                degreeName: 'B.Sc Chemistry',
                institution: 'Periodic College',
                passingYear: 2023,
                academicStatus: 'COMPLETED',
                gradingSystem: 'PERCENTAGE',
                scoreValue: new Prisma.Decimal('86.50'),
              },
            ],
          },
          careerPreference: {
            create: {
              companyId: ybw.id,
              experienceType: 'FRESHER',
              preferredJobRoles: ['Lab Analyst'],
              preferredLocations: ['Chennai'],
              availabilityStatus: 'IMMEDIATE',
            },
          },
          skills: {
            create: [
              { companyId: ybw.id, name: 'Titration', normalizedName: 'titration', proficiencyLevel: 'ADVANCED' },
            ],
          },
        },
      })

      // Student 2: Barium Sulfate (no enrollments, no payments, no assessments; ~50% completion check)
      await prisma.student.create({
        data: {
          id: bariumId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}BAR02`,
          name: 'Barium Sulfate',
          gender: 'FEMALE',
          dateOfBirth: new Date('2002-02-14'),
          phone: '09840020002',
          email: 'barium.sulfate@synthetic.test',
          addressLine1: '22 Crystal Ave',
          city: 'Coimbatore',
          status: 'ENQUIRY',
          registrationDate: new Date('2026-10-03'),
          educations: {
            create: [
              {
                companyId: ybw.id,
                level: 'UG',
                degreeName: 'B.Sc Physics',
                institution: 'Atomic Institute',
                passingYear: 2024,
              },
            ],
          },
        },
      })

      // Student 3: Potassium Bromide (archived, read-only)
      await prisma.student.create({
        data: {
          id: potassiumArchivedId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}POT03`,
          name: 'Potassium Bromide',
          phone: '09840020003',
          status: 'DROPPED',
          archivedAt: new Date('2026-11-25'),
          registrationDate: new Date('2026-09-10'),
        },
      })

      // Student 4: Calcium Fluoride (0% completion check — minimal record without DOB/gender/phone/email/address/etc.)
      await prisma.student.create({
        data: {
          id: calciumZeroPctId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}CAL04`,
          name: '',
          status: 'ENQUIRY',
          registrationDate: new Date('2026-12-01'),
        },
      })

      // 8 minimal active synthetic rows so Sodium Chloride (2026-10-01) deterministically starts
      // outside page 1 (10 / page, default registrationDate desc) alongside Barium (2026-10-03)
      // and Calcium (2026-12-01) = 10 newer active students owned by this spec.
      await prisma.student.createMany({
        data: Array.from({ length: 8 }, (_, idx) => {
          const seq = String(idx + 1).padStart(2, '0')
          return {
            id: `${E2E_PREFIX}stu_page_${seq}`,
            companyId: ybw.id,
            code: `${E2E_PREFIX}PAG${seq}`,
            name: `Pagination Filler ${seq}`,
            status: 'ENQUIRY',
            registrationDate: new Date(Date.UTC(2026, 9, 10 + idx)),
          }
        }),
      })

      // FeePayments for Sodium Chloride:
      // +18,000.50 (UPI Confirmed) + 7,000.50 (Cash Confirmed) - 3,000.00 (Confirmed Refund) = 22,001.00
      // + 2,000.00 (Void Refund - excluded) + 5,000.00 (Pending Cheque - excluded) + 4,000.00 (Bounced Cheque - excluded)
      const p1 = await prisma.feePayment.create({
        data: {
          companyId: ybw.id,
          studentId: sodiumId,
          courseId: course1Id,
          kind: 'PAYMENT',
          status: 'CONFIRMED',
          amount: new Prisma.Decimal('18000.50'),
          method: 'UPI',
          invoiceNo: `${E2E_PREFIX}REC-001`,
          referenceDisplay: 'UPI-NA-001',
          paidAt: new Date('2026-10-05T10:00:00Z'),
          note: 'Installment 1',
          receivedById: hrUser.id,
        },
      })
      await prisma.feePayment.createMany({
        data: [
          {
            companyId: ybw.id,
            studentId: sodiumId,
            courseId: course1Id,
            kind: 'PAYMENT',
            status: 'CONFIRMED',
            amount: new Prisma.Decimal('7000.50'),
            method: 'CASH',
            invoiceNo: `${E2E_PREFIX}REC-002`,
            paidAt: new Date('2026-10-20T11:30:00Z'),
            note: 'Installment 2',
            receivedById: hrUser.id,
          },
          {
            companyId: ybw.id,
            studentId: sodiumId,
            courseId: course1Id,
            kind: 'REFUND',
            status: 'CONFIRMED',
            amount: new Prisma.Decimal('3000.00'),
            method: 'BANK_TRANSFER',
            invoiceNo: `${E2E_PREFIX}REF-001`,
            referenceDisplay: 'NEFT-REF-001',
            refundOfId: p1.id,
            reason: 'Lab fee adjustment',
            paidAt: new Date('2026-10-25T14:00:00Z'),
            receivedById: hrUser.id,
          },
          {
            companyId: ybw.id,
            studentId: sodiumId,
            courseId: course1Id,
            kind: 'REFUND',
            status: 'VOID',
            amount: new Prisma.Decimal('2000.00'),
            method: 'CASH',
            invoiceNo: `${E2E_PREFIX}REF-002`,
            refundOfId: p1.id,
            reason: 'Duplicate refund',
            voidReason: 'Voided duplicate refund entry',
            voidedAt: new Date('2026-10-26T10:00:00Z'),
            paidAt: new Date('2026-10-26T09:00:00Z'),
            receivedById: hrUser.id,
          },
          {
            companyId: ybw.id,
            studentId: sodiumId,
            courseId: course1Id,
            kind: 'PAYMENT',
            status: 'PENDING',
            amount: new Prisma.Decimal('5000.00'),
            method: 'CHEQUE',
            invoiceNo: `${E2E_PREFIX}REC-003`,
            chequeNo: '774411',
            chequeBank: 'SBI',
            chequeDate: new Date('2026-12-22T00:00:00Z'),
            paidAt: new Date('2026-12-10T10:15:00Z'),
            receivedById: hrUser.id,
          },
          {
            companyId: ybw.id,
            studentId: sodiumId,
            courseId: course1Id,
            kind: 'PAYMENT',
            status: 'BOUNCED',
            amount: new Prisma.Decimal('4000.00'),
            method: 'CHEQUE',
            invoiceNo: `${E2E_PREFIX}REC-004`,
            chequeNo: '774410',
            chequeBank: 'HDFC',
            chequeDate: new Date('2026-11-15T00:00:00Z'),
            reason: 'Insufficient balance',
            bouncedAt: new Date('2026-11-17T10:00:00Z'),
            paidAt: new Date('2026-11-15T10:00:00Z'),
            receivedById: hrUser.id,
          },
        ],
      })

      // Assessments for Sodium Chloride (different maxScores, pending, absent/0, retake)
      const asm1 = `${E2E_PREFIX}asm_1`
      const asm2 = `${E2E_PREFIX}asm_2`
      const asm3 = `${E2E_PREFIX}asm_3`
      const asm4 = `${E2E_PREFIX}asm_4`
      await prisma.assessment.createMany({
        data: [
          { id: asm1, companyId: ybw.id, batchId: batch1Id, title: 'Volumetric Analysis Test', date: new Date('2026-11-05'), maxScore: 100 },
          { id: asm2, companyId: ybw.id, batchId: batch1Id, title: 'Spectra Practical', date: new Date('2026-11-15'), maxScore: 50 },
          { id: asm3, companyId: ybw.id, batchId: batch1Id, title: 'Spectra Practical (Retake)', date: new Date('2026-11-22'), maxScore: 50 },
          { id: asm4, companyId: ybw.id, batchId: batch2Id, title: 'Neon Final Evaluation', date: new Date('2026-12-16'), maxScore: 100 },
        ],
      })
      await prisma.assessmentResult.createMany({
        data: [
          { companyId: ybw.id, assessmentId: asm1, studentId: sodiumId, score: 85, remarks: 'Accurate endpoint detection' },
          { companyId: ybw.id, assessmentId: asm2, studentId: sodiumId, score: 0, remarks: 'Absent' },
          { companyId: ybw.id, assessmentId: asm3, studentId: sodiumId, score: 45, remarks: 'Retake completed' },
        ],
      })

      // Seed 24 audit events for Sodium Chloride so History Load More (> 20) is verified
      const auditRows: Array<{
        userId: string
        action: string
        entity: string
        entityId: string
        meta: string
        createdAt: Date
      }> = [
        {
          userId: hrUser.id,
          action: 'STUDENT_CREATE',
          entity: 'Student',
          entityId: sodiumId,
          meta: JSON.stringify({ companyId: ybw.id, code: `${E2E_PREFIX}SOD01`, name: 'Sodium Chloride' }),
          createdAt: new Date('2026-10-01T04:00:00Z'),
        },
      ]
      for (let i = 1; i <= 22; i++) {
        auditRows.push({
          userId: hrUser.id,
          action: 'STUDENT_UPDATE',
          entity: 'Student',
          entityId: sodiumId,
          meta: JSON.stringify({ companyId: ybw.id, code: `${E2E_PREFIX}SOD01`, status: 'IN_TRAINING', step: i }),
          createdAt: new Date(Date.UTC(2026, 10, 1 + Math.floor(i / 2), 5 + (i % 6), i % 60)),
        })
      }
      // Unrelated student audit row that must NEVER leak into Sodium Chloride's history
      auditRows.push({
        userId: hrUser.id,
        action: 'STUDENT_CREATE',
        entity: 'Student',
        entityId: bariumId,
        meta: JSON.stringify({ companyId: ybw.id, code: `${E2E_PREFIX}BAR02`, name: 'Barium Sulfate' }),
        createdAt: new Date('2026-12-18T03:00:00Z'),
      })
      await prisma.auditLog.createMany({ data: auditRows })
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

  test.describe('Assigned YBW HR complete Phase 02C.2D flow', () => {
    test.use({ storageState: '.playwright/auth/hr-ybw.json' })

    test('verifies progress bar proportions, mobile toast isolation, valid PDF preview, 8 tabs, Fees, Assessments, History & directory edit routing', async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const consoleErrors = attachConsoleGuard(page)

      // 1A. Verify 0% and 50% progress bar visual pixel proportions
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/institute/students/${calciumZeroPctId}`, { waitUntil: 'networkidle' })
      await expect(page.getByText('0%').first()).toBeVisible()
      const ratio0 = await measureProgressFillRatio(page.getByRole('progressbar', { name: 'Profile completion' }))
      expect(ratio0).toBeLessThan(0.02)

      await page.goto(`/institute/students/${bariumId}`, { waitUntil: 'networkidle' })
      await expect(page.getByText('50%').first()).toBeVisible()
      const ratio50 = await measureProgressFillRatio(page.getByRole('progressbar', { name: 'Profile completion' }))
      expect(ratio50).toBeGreaterThan(0.45)
      expect(ratio50).toBeLessThan(0.55)

      // 9. Legacy Directory Edit Consistency: search finds off-page student and Edit routes to profile with returnTo state
      await page.goto('/institute/students', { waitUntil: 'networkidle' })
      const pageSize10Response = page.waitForResponse((res) => {
        if (!res.url().includes('/api/students/directory?') || res.status() !== 200) return false
        const sp = new URL(res.url()).searchParams
        return sp.get('pageSize') === '10' && !sp.has('search')
      })
      await page.getByLabel('Rows per page').click()
      await page.getByRole('option', { name: '10 / page' }).click()
      await pageSize10Response
      await expect(page.getByText(/Showing 1–10 of /)).toBeVisible()
      await expect(page.locator('tbody tr')).toHaveCount(10)

      // Regression precondition: target must start outside page 1 under default registrationDate desc sort
      const sodiumRow = page.locator('tbody tr', { hasText: sodiumCode })
      await expect(sodiumRow).toHaveCount(0)

      // Search by unique seeded student code and wait for the debounced directory response + unique matching row
      const searchResponse = page.waitForResponse((res) => {
        if (!res.url().includes('/api/students/directory?') || res.status() !== 200) return false
        const sp = new URL(res.url()).searchParams
        return sp.get('search') === sodiumCode && sp.get('pageSize') === '10'
      })
      await page.getByLabel('Search students').fill(sodiumCode)
      await searchResponse
      await expect(page.getByText('Showing 1–1 of 1')).toBeVisible()
      await expect(page.locator('tbody tr')).toHaveCount(1)
      await expect(sodiumRow).toBeVisible()
      await expect(sodiumRow).toContainText('Sodium Chloride')
      await expect(sodiumRow).toContainText(sodiumCode)
      await sodiumRow.getByRole('button', { name: 'More actions for Sodium Chloride' }).click()
      await page.getByRole('menuitem', { name: 'Edit' }).click()
      await expect(page).toHaveURL(new RegExp(`/institute/students/${sodiumId}.*returnTo=`))
      await expect(page.getByRole('dialog', { name: 'Edit Student' })).toHaveCount(0)

      // 1A continued: Verify 85% completion fill ratio on Sodium Chloride
      await expect(page.getByText('85%').first()).toBeVisible()
      const ratio85 = await measureProgressFillRatio(page.getByRole('progressbar', { name: 'Profile completion' }))
      expect(ratio85).toBeGreaterThan(0.80)
      expect(ratio85).toBeLessThan(0.90)

      // 2. Verify all 8 horizontal tabs in exact order + keyboard navigation
      const tablist = page.getByRole('tablist', { name: 'Student profile sections' })
      const tabTexts = await tablist.getByRole('tab').allTextContents()
      expect(tabTexts.map((t) => t.trim())).toEqual([
        'Overview',
        'Education',
        'Training',
        'Career & Skills',
        'Documents',
        'Fees',
        'Assessments',
        'History',
      ])

      await tablist.getByRole('tab', { name: 'Overview' }).focus()
      await page.keyboard.press('ArrowRight')
      await expect(tablist.getByRole('tab', { name: 'Education' })).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('End')
      await expect(tablist.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Home')
      await expect(tablist.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')

      // 1C & 1A: Upload valid 1-page synthetic PDF -> 100% progress bar fills entire track -> Preview renders real PDF -> Download matches bytes -> Replace -> Failed Replace -> Remove
      await tablist.getByRole('tab', { name: 'Documents' }).click()
      await expect(page.getByText('Resume pending')).toBeVisible()

      await page.locator('#profile-doc-file-input').setInputFiles({
        name: 'sodium-chloride-resume-v1.pdf',
        mimeType: 'application/pdf',
        buffer: syntheticPdfV1,
      })
      await expect(page.getByText('Resume uploaded (1)')).toBeVisible()
      await expect(page.getByText('100%').first()).toBeVisible()

      const ratio100 = await measureProgressFillRatio(page.getByRole('progressbar', { name: 'Profile completion' }))
      expect(ratio100).toBeGreaterThanOrEqual(0.98)

      // Open PDF preview in popup tab & verify readable PDF embed + capture screenshot
      const [previewPage] = await Promise.all([
        page.context().waitForEvent('page'),
        page.getByRole('button', { name: 'Preview' }).click(),
      ])
      await expect.poll(() => previewPage.url()).toMatch(/^blob:/)
      await expect.poll(() => previewPage.evaluate(() => document.contentType)).toBe('application/pdf')
      await previewPage.waitForTimeout(800)
      await previewPage.screenshot({
        path: path.join(SCREENSHOT_DIR, '06-pdf-preview-1440.png'),
        fullPage: false,
      })
      await previewPage.close()

      // Download matches uploaded bytes
      const [dlV1] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Download' }).click(),
      ])
      const dlV1Buf = fs.readFileSync((await dlV1.path())!)
      expect(dlV1Buf.equals(syntheticPdfV1)).toBe(true)

      // Failed replacement preserves existing V1
      let abortOnce = true
      await page.route('**/api/documents/mock-upload*', async (route) => {
        if (abortOnce) {
          abortOnce = false
          await route.abort()
          return
        }
        await route.continue()
      })
      await page.getByRole('button', { name: 'Replace' }).click()
      await page.locator('#profile-doc-replace-input').setInputFiles({
        name: 'sodium-chloride-resume-v2.pdf',
        mimeType: 'application/pdf',
        buffer: syntheticPdfV2,
      })
      await expect(page.getByRole('alert')).toBeVisible()
      await expect(page.getByText('sodium-chloride-resume-v1.pdf').first()).toBeVisible()
      await page.unroute('**/api/documents/mock-upload*')

      // Successful replacement replaces V1 with V2
      await page.getByRole('button', { name: 'Replace' }).click()
      await page.locator('#profile-doc-replace-input').setInputFiles({
        name: 'sodium-chloride-resume-v2.pdf',
        mimeType: 'application/pdf',
        buffer: syntheticPdfV2,
      })
      await expect(page.getByText('sodium-chloride-resume-v2.pdf').first()).toBeVisible()
      await expect(page.getByText('sodium-chloride-resume-v1.pdf')).toHaveCount(0)

      // 3. Fees Tab (Desktop 1440px)
      await tablist.getByRole('tab', { name: 'Fees' }).click()
      await expect(page).toHaveURL(/tab=fees/)
      await expect(page.getByText('₹22,001.00').first()).toBeVisible()
      await expect(page.getByText(/₹5,000\.00 pending cheque clearance/)).toBeVisible()
      await expect(page.getByText('Unavailable').first()).toBeVisible()
      await expect(page.getByText(`${E2E_PREFIX}REC-001`).first()).toBeVisible()
      await expect(page.getByText(`${E2E_PREFIX}REF-001`).first()).toBeVisible()
      await expect(page.getByText(`${E2E_PREFIX}REC-003`).first()).toBeVisible()
      await expect(page.getByText(`${E2E_PREFIX}REC-004`).first()).toBeVisible()
      await assertNoHorizontalOverflow(page)

      // Dismiss any transient status toast before capturing the Fees screenshot
      const toastViewport = page.locator('[data-toast-viewport]')
      const closeToastBtn = toastViewport.locator('button[toast-close]')
      if ((await closeToastBtn.count()) > 0) {
        await closeToastBtn.first().click().catch(() => {})
        await page.waitForTimeout(200)
      }

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '01-desktop-fees-1440.png'),
        fullPage: false,
      })

      // Receipt view dialog works
      await page.getByRole('button', { name: `View receipt ${E2E_PREFIX}REC-001` }).click()
      const receiptDialog = page.getByRole('dialog', { name: 'Fee Receipt Details' })
      await expect(receiptDialog).toBeVisible()
      await expect(receiptDialog.getByText('₹18,000.50')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(receiptDialog).toBeHidden()

      // Refresh persistence on Fees tab
      await page.reload({ waitUntil: 'networkidle' })
      await expect(page).toHaveURL(/tab=fees/)
      await expect(tablist.getByRole('tab', { name: 'Fees' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('₹22,001.00').first()).toBeVisible()

      // 4. Assessments Tab (Desktop 1440px)
      await tablist.getByRole('tab', { name: 'Assessments' }).click()
      await expect(page).toHaveURL(/tab=assessments/)
      await expect(page.getByText('Volumetric Analysis Test').first()).toBeVisible()
      await expect(page.getByText('Spectra Practical (Retake)').first()).toBeVisible()
      await expect(page.getByText('Neon Final Evaluation').first()).toBeVisible()
      await expect(page.getByText('Absent').first()).toBeVisible()
      // Weighted overall: (85 + 0 + 45) / (100 + 50 + 50) = 130 / 200 = 65%
      await expect(page.getByText('65%').first()).toBeVisible()
      await assertNoHorizontalOverflow(page)

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '02-desktop-assessments-1440.png'),
        fullPage: false,
      })

      // 5. History Tab (Desktop 1440px) + Pagination Load More + Isolation
      await tablist.getByRole('tab', { name: 'History' }).click()
      await expect(page).toHaveURL(/tab=history/)
      await expect(page.getByText('Activity History')).toBeVisible()
      await expect(page.getByText('Resume uploaded').first()).toBeVisible()
      // Must NOT show Barium Sulfate events or raw JSON
      await expect(page.getByText('Barium Sulfate')).toHaveCount(0)
      await expect(page.getByText(/"companyId"/)).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '03-desktop-history-1440.png'),
        fullPage: false,
      })

      const loadMoreBtn = page.getByRole('button', { name: /Load More|Loading more/ })
      await expect(loadMoreBtn).toBeVisible()
      for (let step = 0; step < 20; step += 1) {
        if ((await page.getByText('Student registered').count()) > 0) break
        if ((await loadMoreBtn.count()) > 0 && (await loadMoreBtn.isVisible())) {
          const nextPage = step + 2
          const pageResponse = page.waitForResponse(
            (res) =>
              res.url().includes('/history?') &&
              res.url().includes(`page=${nextPage}&`) &&
              res.status() === 200
          )
          await expect(loadMoreBtn).toBeEnabled()
          await loadMoreBtn.click()
          await pageResponse
          await expect(page.getByRole('button', { name: /Loading more/ })).toHaveCount(0)
        } else {
          break
        }
      }
      await expect(page.getByText('Student registered').first()).toBeVisible()

      // Tablet 768px check across new tabs
      await page.setViewportSize({ width: 768, height: 1024 })
      await assertNoHorizontalOverflow(page)

      // Mobile 390px: Fees + History screenshots & zero horizontal overflow
      await page.setViewportSize({ width: 390, height: 844 })
      await tablist.getByRole('tab', { name: 'Fees' }).click()
      await expect(page.getByText('₹22,001.00').first()).toBeVisible()
      await assertNoHorizontalOverflow(page)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '04-mobile-fees-390.png'),
        fullPage: false,
      })

      await tablist.getByRole('tab', { name: 'History' }).click()
      await expect(page.getByRole('heading', { name: 'Activity History' })).toBeVisible()
      await expect(page.getByText('Resume uploaded').first()).toBeVisible()
      await page.waitForTimeout(200)
      await assertNoHorizontalOverflow(page)
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '05-mobile-history-390.png'),
        fullPage: false,
      })

      // 1B. Mobile toast overlap verification: remove document -> immediately open editing drawer -> verify header/controls/save are unobstructed
      await tablist.getByRole('tab', { name: 'Documents' }).click()
      await page.getByRole('button', { name: 'Remove' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
      await expect(page.getByText('Resume pending')).toBeVisible()

      await tablist.getByRole('tab', { name: 'Overview' }).click()
      await page.getByRole('button', { name: 'Edit Personal Information' }).click()
      const drawer = page.getByRole('dialog', { name: 'Edit Personal Information' })
      await expect(drawer).toBeVisible()
      await expect(page.getByText('Document removed')).toHaveCount(0)
      await expect(drawer.getByRole('button', { name: 'Close' })).toBeVisible()
      await expect(drawer.getByRole('button', { name: 'Save Changes' })).toBeVisible()
      await drawer.getByRole('button', { name: 'Cancel' }).click()

      // Student without enrollment/payments/assessments (Barium Sulfate) -> no previous student data flash, no fabricated ₹0 balance
      await page.goto(`/institute/students/${bariumId}?tab=fees`, { waitUntil: 'networkidle' })
      await expect(page.getByText('No payment records')).toBeVisible()
      await expect(page.getByText(`${E2E_PREFIX}REC-001`)).toHaveCount(0)
      await expect(page.getByText('Unavailable').first()).toBeVisible()

      await tablist.getByRole('tab', { name: 'Assessments' }).click()
      await expect(page.getByText('No assessments yet')).toBeVisible()
      await expect(page.getByText('Volumetric Analysis Test')).toHaveCount(0)

      // Archived student (Potassium Bromide) remains readable across tabs
      await page.goto(`/institute/students/${potassiumArchivedId}?tab=fees`, { waitUntil: 'networkidle' })
      await expect(page.getByText(/Editing is locked until restored/i)).toBeVisible()
      await expect(page.getByText('No payment records')).toBeVisible()

      expect(consoleErrors).toEqual([])
    })
  })

  test.describe('Restricted roles denied access to student fees, assessments, and history APIs', () => {
    for (const denied of [
      { label: 'Non-institute HR', storageState: '.playwright/auth/hr-primary.json' },
      { label: 'Manager', storageState: '.playwright/auth/manager.json' },
      { label: 'Employee', storageState: '.playwright/auth/employee.json' },
    ]) {
      test(`${denied.label} gets 403 on student fees, assessments, and history`, async ({ browser }) => {
        const context = await createIsolatedRoleContext(browser, denied.storageState)
        try {
          for (const endpoint of ['fees', 'assessments', 'history']) {
            const res = await context.request.get(`/api/students/${sodiumId}/${endpoint}`)
            expect(res.status()).toBe(403)
          }
        } finally {
          await context.close()
        }
      })
    }
  })
})
