import { PrismaClient } from '@prisma/client'
import { test, expect, type Page } from './fixtures'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const E2E_PREFIX = 'OPT03B4D_E2E_'

const syntheticPdfV1 = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% Synthetic Soft Delete V1\n%%EOF\n',
  'utf8'
)
const syntheticPdfV2 = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% Synthetic Soft Delete V2\n%%EOF\n',
  'utf8'
)

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    bodyScroll: document.body.scrollWidth,
    inner: window.innerWidth,
  }))
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.inner + 1)
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.inner + 1)
}

async function cleanupSyntheticData(prisma: PrismaClient) {
  const students = await prisma.student.findMany({
    where: { code: { startsWith: E2E_PREFIX } },
    select: { id: true },
  })
  const studentIds = students.map((s) => s.id)
  if (studentIds.length > 0) {
    await prisma.auditLog.deleteMany({
      where: { entity: 'Student', entityId: { in: studentIds } },
    })
    await prisma.document.deleteMany({
      where: { ownerType: 'STUDENT', ownerId: { in: studentIds } },
    })
  }
  await prisma.student.deleteMany({
    where: { code: { startsWith: E2E_PREFIX } },
  })
}

test.describe('OPT-03B.4D: Document Soft Delete & Storage Integrity E2E', () => {
  const studentId = `${E2E_PREFIX}stu_1`

  test.beforeAll(async () => {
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

      await prisma.student.create({
        data: {
          id: studentId,
          companyId: ybw.id,
          code: `${E2E_PREFIX}0001`,
          name: 'Soft Delete Student',
          phone: '09840011999',
          status: 'IN_TRAINING',
          registrationDate: new Date('2026-10-05'),
          registrationSource: 'WALK_IN',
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

  test.describe('1440px replace + 390px remove soft-delete lifecycle', () => {
    test.use({ storageState: '.playwright/auth/hr-ybw.json' })

    test('preserves metadata & storage on replace/remove, persists across reload, and denies deleted downloads', async ({
      page,
    }) => {
      test.setTimeout(90_000)

      // --- 1440px Desktop: Upload V1 -> Replace with V2 -> Reload -> Verify download denial & DB metadata ---
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/institute/students/${studentId}`, { waitUntil: 'networkidle' })
      await assertNoHorizontalOverflow(page)

      const tablist = page.getByRole('tablist', { name: 'Student profile sections' })
      await tablist.getByRole('tab', { name: 'Documents' }).click()
      await expect(page.getByText('Resume pending')).toBeVisible()

      // Upload V1 and capture docId from presign response
      const [presignV1Res] = await Promise.all([
        page.waitForResponse(
          (res) => res.url().includes('/api/documents/presign') && res.request().method() === 'POST'
        ),
        page.locator('#profile-doc-file-input').setInputFiles({
          name: 'soft-delete-v1.pdf',
          mimeType: 'application/pdf',
          buffer: syntheticPdfV1,
        }),
      ])
      expect(presignV1Res.status()).toBe(200)
      const presignV1Json = (await presignV1Res.json()) as { data: { document: { id: string } } }
      const v1DocId = presignV1Json.data.document.id

      await expect(page.getByText('soft-delete-v1.pdf').first()).toBeVisible()
      await expect(page.getByText('Resume uploaded (1)')).toBeVisible()

      // Replace V1 with V2 and capture v2DocId
      await page.getByRole('button', { name: 'Replace' }).click()
      const [presignV2Res] = await Promise.all([
        page.waitForResponse(
          (res) => res.url().includes('/api/documents/presign') && res.request().method() === 'POST'
        ),
        page.locator('#profile-doc-replace-input').setInputFiles({
          name: 'soft-delete-v2.pdf',
          mimeType: 'application/pdf',
          buffer: syntheticPdfV2,
        }),
      ])
      expect(presignV2Res.status()).toBe(200)
      const presignV2Json = (await presignV2Res.json()) as { data: { document: { id: string } } }
      const v2DocId = presignV2Json.data.document.id

      await expect(page.getByText('soft-delete-v2.pdf').first()).toBeVisible()
      await expect(page.getByText('soft-delete-v1.pdf')).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      // Refresh persistence check at 1440px
      await page.reload({ waitUntil: 'networkidle' })
      await tablist.getByRole('tab', { name: 'Documents' }).click()
      await expect(page.getByText('soft-delete-v2.pdf').first()).toBeVisible()
      await expect(page.getByText('soft-delete-v1.pdf')).toHaveCount(0)

      // Soft-deleted V1 download MUST return 404
      const v1Download = await page.request.get(`/api/documents/${encodeURIComponent(v1DocId)}/download`)
      expect(v1Download.status()).toBe(404)

      // Listing MUST exclude V1 and include V2
      const listRes = await page.request.get(
        `/api/documents?ownerType=STUDENT&ownerId=${encodeURIComponent(studentId)}`
      )
      expect(listRes.status()).toBe(200)
      const listJson = (await listRes.json()) as { data: Array<{ id: string }> }
      expect(listJson.data.map((d) => d.id)).toEqual([v2DocId])

      // Duplicate DELETE on V1 MUST return 404 safely
      const dupDelRes = await page.request.delete(
        `/api/students/${encodeURIComponent(studentId)}/documents/${encodeURIComponent(v1DocId)}`
      )
      expect(dupDelRes.status()).toBe(404)

      // --- 390px Mobile: Remove V2 -> Verify soft-delete dialog copy -> Reload -> Verify download denial ---
      await page.setViewportSize({ width: 390, height: 844 })
      await assertNoHorizontalOverflow(page)

      await page.getByRole('button', { name: 'Remove' }).click()
      const removeAlert = page.getByRole('alertdialog')
      await expect(removeAlert).toBeVisible()
      await expect(removeAlert.getByText(/file history is preserved/i)).toBeVisible()
      await expect(removeAlert.getByText(/permanently remove/i)).toHaveCount(0)
      await removeAlert.getByRole('button', { name: 'Remove' }).click()

      await expect(page.getByText('Resume pending')).toBeVisible()
      await expect(page.getByText('soft-delete-v2.pdf')).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      // Refresh persistence check at 390px
      await page.reload({ waitUntil: 'networkidle' })
      await tablist.getByRole('tab', { name: 'Documents' }).click()
      await expect(page.getByText('Resume pending')).toBeVisible()
      await expect(page.getByText('soft-delete-v2.pdf')).toHaveCount(0)

      // Soft-deleted V2 download MUST return 404
      const v2Download = await page.request.get(`/api/documents/${encodeURIComponent(v2DocId)}/download`)
      expect(v2Download.status()).toBe(404)

      // Verify DB metadata rows preserved with soft-delete fields & replacement link
      const testDb = resolveAndEnforceTestDbEnv()
      const prisma = new PrismaClient({ datasourceUrl: testDb.url })
      try {
        await verifyLiveIsolatedTestDb(prisma)
        const v1Row = await prisma.document.findUnique({ where: { id: v1DocId } })
        const v2Row = await prisma.document.findUnique({ where: { id: v2DocId } })
        expect(v1Row?.deletedAt).not.toBeNull()
        expect(v1Row?.deletedById).toBeTruthy()
        expect(v1Row?.deleteReason).toBe('REPLACED')
        expect(v1Row?.replacedById).toBe(v2DocId)
        expect(v2Row?.deletedAt).not.toBeNull()
        expect(v2Row?.deletedById).toBeTruthy()
      } finally {
        await prisma.$disconnect()
      }
    })
  })
})
