import crypto from 'node:crypto'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { test, expect, type Page } from '@playwright/test'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const AUTH_DIR = path.resolve(process.cwd(), '.playwright/auth')
const PREFIX = 'B3_E2E_'

function attachConsoleGuard(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      // Ignore expected 403/404/409 network logs when negative authz checks run via page.request or explicit fetch
      if (text.includes('Failed to load resource: the server responded with a status of 403')) return
      if (text.includes('Failed to load resource: the server responded with a status of 404')) return
      if (text.includes('Failed to load resource: the server responded with a status of 409')) return
      errors.push(`console.error: ${text}`)
    }
  })
  return errors
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }))
  expect(
    overflow.docScroll,
    `${label}: horizontal overflow ${overflow.docScroll} > ${overflow.inner}`
  ).toBeLessThanOrEqual(overflow.inner + 1)
}

async function cleanupSynthetic(prisma: PrismaClient) {
  const companies = await prisma.company.findMany({
    where: { code: { startsWith: PREFIX } },
    select: { id: true },
  })
  const students = await prisma.student.findMany({
    where: { code: { startsWith: PREFIX } },
    select: { id: true },
  })
  const studentIds = students.map((s) => s.id)
  if (studentIds.length > 0) {
    await prisma.studentFeeReminder.deleteMany({ where: { studentId: { in: studentIds } } })
    await prisma.feePayment.deleteMany({ where: { studentId: { in: studentIds } } })
    await prisma.studentFeeInstallment.deleteMany({ where: { studentId: { in: studentIds } } })
    await prisma.studentFeeCharge.deleteMany({ where: { studentId: { in: studentIds } } })
    await prisma.studentFeeAccount.deleteMany({ where: { studentId: { in: studentIds } } })
    await prisma.studentEnrollment.deleteMany({ where: { studentId: { in: studentIds } } })
    await prisma.student.deleteMany({ where: { id: { in: studentIds } } })
  }
  await prisma.batch.deleteMany({ where: { id: { startsWith: PREFIX } } })
  await prisma.course.deleteMany({ where: { id: { startsWith: PREFIX } } })
  if (companies.length > 0) {
    await prisma.company.deleteMany({ where: { id: { in: companies.map((c) => c.id) } } })
  }
}

test.describe('Batch 3: Student Finance Management (unihr_test)', () => {
  let ybwId = ''
  const course1Id = `${PREFIX}crs_1`
  const course2Id = `${PREFIX}crs_2`
  const batch1Id = `${PREFIX}bat_1`
  const studentId = `${PREFIX}stu_1`
  const student2Id = `${PREFIX}stu_2`

  test.beforeAll(async () => {
    const testDb = resolveAndEnforceTestDbEnv()
    const prisma = new PrismaClient({ datasourceUrl: testDb.url })
    try {
      await verifyLiveIsolatedTestDb(prisma)
      await cleanupSynthetic(prisma)

      const ybw = await prisma.company.findFirst({
        where: { type: 'INSTITUTE', isActive: true },
        orderBy: { createdAt: 'asc' },
      })
      if (!ybw) throw new Error('No active INSTITUTE company found in unihr_test')
      ybwId = ybw.id

      await prisma.course.createMany({
        data: [
          { id: course1Id, companyId: ybwId, code: `${PREFIX}QA`, name: 'Batch3 QA Auto', fee: 20000, durationWeeks: 10 },
          { id: course2Id, companyId: ybwId, code: `${PREFIX}SQL`, name: 'Batch3 SQL', fee: 10000, durationWeeks: 6 },
        ],
      })
      await prisma.batch.create({
        data: {
          id: batch1Id,
          companyId: ybwId,
          courseId: course1Id,
          name: `${PREFIX}Morning`,
          startDate: new Date('2026-12-01'),
          capacity: 20,
          status: 'ONGOING',
        },
      })
      await prisma.student.createMany({
        data: [
          { id: studentId, companyId: ybwId, code: `${PREFIX}001`, name: 'B3 Test Student', phone: '9876543210', status: 'ENROLLED' },
          { id: student2Id, companyId: ybwId, code: `${PREFIX}002`, name: 'B3 Settle Student', phone: '9876543211', status: 'DROPPED', dropoutReason: 'Relocated' },
        ],
      })
      await prisma.studentEnrollment.create({
        data: { companyId: ybwId, studentId, batchId: batch1Id, status: 'ACTIVE' },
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
      await cleanupSynthetic(prisma)
    } finally {
      await prisma.$disconnect()
    }
  })

  test('full student finance lifecycle, receipt PDF, Excel export, and RBAC at 1440px & 390px', async ({ browser }) => {
    test.setTimeout(180_000)

    // --- 1. SUPER_ADMIN at 1440px: Configure fee, discount, GST, installments, payments, cheque, void, settle ---
    const saCtx = await browser.newContext({
      storageState: path.join(AUTH_DIR, 'superadmin.json'),
      viewport: { width: 1440, height: 900 },
    })
    const saPage = await saCtx.newPage()
    const saErrors = attachConsoleGuard(saPage)

    try {
      await saPage.goto(`/institute/students/${studentId}?tab=fees`, { waitUntil: 'networkidle' })
      await expect(saPage.getByText(/configured course fee accounts/i)).toBeVisible()
      await assertNoHorizontalOverflow(saPage, 'SA student fees 1440')

      // Configure course1 fee via API (10000 - 2000 fixed + 10% GST EXCLUSIVE = 8800.00)
      const acc1Res = await saPage.request.post(`/api/students/${studentId}/fee-accounts`, {
        data: {
          courseId: course1Id,
          baseFee: '10000',
          discountType: 'FIXED',
          discountValue: '2000',
          discountReason: 'E2E discount',
          gstMode: 'EXCLUSIVE',
          gstRate: '10',
          paymentPlan: 'INSTALLMENT',
        },
      })
      expect(acc1Res.status()).toBe(200)
      const acc1 = (await acc1Res.json()).data
      expect(acc1.netAgreedFee).toBe('8800.00')

      // Installments (one overdue, one future)
      const instRes = await saPage.request.post(
        `/api/students/${studentId}/fee-accounts/${acc1.id}/installments`,
        {
          data: {
            installments: [
              { label: 'Inst 1 Overdue', amount: '4000', dueDate: '2026-11-15' },
              { label: 'Inst 2 Future', amount: '4800', dueDate: '2027-02-15' },
            ],
          },
        }
      )
      expect(instRes.status()).toBe(201)

      // Partial payment (CARD) 3000.00
      const pay1Res = await saPage.request.post('/api/fees', {
        data: {
          studentId,
          courseId: course1Id,
          category: 'COURSE',
          amount: '3000',
          method: 'CARD',
          idempotencyKey: crypto.randomUUID(),
        },
      })
      expect(pay1Res.status()).toBe(201)
      const pay1 = (await pay1Res.json()).data

      // Overcollection blocked (7000 > remaining 5800)
      const overRes = await saPage.request.post('/api/fees', {
        data: {
          studentId,
          courseId: course1Id,
          amount: '7000',
          method: 'CASH',
          idempotencyKey: crypto.randomUUID(),
        },
      })
      expect(overRes.status()).toBe(409)

      // Pending cheque (2000) -> clear; another cheque (1000) -> bounce
      const chqClearRes = await saPage.request.post('/api/fees', {
        data: {
          studentId,
          courseId: course1Id,
          amount: '2000',
          method: 'CHEQUE',
          chequeNo: `${PREFIX}C1`,
          chequeBank: 'HDFC',
          chequeDate: '2026-12-20',
          idempotencyKey: crypto.randomUUID(),
        },
      })
      expect(chqClearRes.status()).toBe(201)
      const chqClearId = (await chqClearRes.json()).data.id

      const chqPendingPdf = await saPage.request.get(`/api/fees/${chqClearId}/receipt`)
      expect(chqPendingPdf.status()).toBe(200)
      expect((await chqPendingPdf.body()).toString('latin1')).toContain('PENDING CLEARANCE')

      expect(
        (await saPage.request.post(`/api/fees/${chqClearId}/cheque`, { data: { action: 'CLEAR' } })).status()
      ).toBe(200)

      const chqBounceRes = await saPage.request.post('/api/fees', {
        data: {
          studentId,
          courseId: course1Id,
          amount: '1000',
          method: 'CHEQUE',
          chequeNo: `${PREFIX}C2`,
          chequeBank: 'SBI',
          chequeDate: '2026-12-20',
          idempotencyKey: crypto.randomUUID(),
        },
      })
      expect(chqBounceRes.status()).toBe(201)
      const chqBounceId = (await chqBounceRes.json()).data.id
      expect(
        (await saPage.request.post(`/api/fees/${chqBounceId}/cheque`, { data: { action: 'BOUNCE', reason: 'NSF' } })).status()
      ).toBe(200)

      // Void confirmed CARD payment -> receipt PDF stamped VOIDED RECEIPT & historical values preserved
      expect(
        (await saPage.request.post(`/api/fees/${pay1.id}/void`, { data: { reason: 'E2E void reversal check' } })).status()
      ).toBe(200)
      const voidPdf = await saPage.request.get(`/api/fees/${pay1.id}/receipt`)
      expect(voidPdf.status()).toBe(200)
      expect(voidPdf.headers()['content-type']).toBe('application/pdf')
      const voidPdfText = (await voidPdf.body()).toString('latin1')
      expect(voidPdfText.startsWith('%PDF-1.4')).toBe(true)
      expect(voidPdfText).toContain('VOIDED RECEIPT')
      expect(voidPdfText).toContain('8800.00')

      // Reload student Fees tab at 1440px -> verify persisted balance (8800 - 2000 cleared = 6800.00)
      await saPage.reload({ waitUntil: 'networkidle' })
      await expect(saPage.getByText('Batch3 QA Auto').first()).toBeVisible()
      await expect(saPage.getByText(/6,800\.00/).first()).toBeVisible()
      await expect(saPage.getByText('OVERDUE').first()).toBeVisible()
      await assertNoHorizontalOverflow(saPage, 'SA student fees after reload 1440')

      // Fees Dashboard 1440px + Excel export
      await saPage.goto('/institute/fees', { waitUntil: 'networkidle' })
      await expect(saPage.getByRole('heading', { name: /fee collections/i })).toBeVisible()
      await expect(saPage.getByRole('link', { name: /export excel/i })).toBeVisible()
      const xlsxRes = await saPage.request.get('/api/fees/export/xlsx')
      expect(xlsxRes.status()).toBe(200)
      expect((await xlsxRes.body()).subarray(0, 2).toString('latin1')).toBe('PK')
      await assertNoHorizontalOverflow(saPage, 'SA fees dashboard 1440')

      // Mobile 390px check (Fees Dashboard + Student Fees tab)
      await saPage.setViewportSize({ width: 390, height: 844 })
      await saPage.goto('/institute/fees', { waitUntil: 'networkidle' })
      await assertNoHorizontalOverflow(saPage, 'SA fees dashboard 390')
      await saPage.goto(`/institute/students/${studentId}?tab=fees`, { waitUntil: 'networkidle' })
      await assertNoHorizontalOverflow(saPage, 'SA student fees 390')

      // Dropout settlement on student2 (SUPER_ADMIN only)
      const acc2Res = await saPage.request.post(`/api/students/${student2Id}/fee-accounts`, {
        data: { courseId: course2Id, baseFee: '5000', gstMode: 'NONE', paymentPlan: 'FULL' },
      })
      expect(acc2Res.status()).toBe(200)
      const acc2Id = (await acc2Res.json()).data.id
      const settleRes = await saPage.request.post(
        `/api/students/${student2Id}/fee-accounts/${acc2Id}/settle`,
        { data: { reason: 'E2E dropout settlement verified' } }
      )
      expect(settleRes.status()).toBe(200)
      expect((await settleRes.json()).data.settlementWaivedAmount).toBe('5000.00')

      expect(saErrors).toEqual([])
    } finally {
      await saCtx.close()
    }

    // --- 2. YBW HR: read-only, NO export/receipt/write ---
    const hrCtx = await browser.newContext({
      storageState: path.join(AUTH_DIR, 'hr-ybw.json'),
      viewport: { width: 1440, height: 900 },
    })
    const hrPage = await hrCtx.newPage()
    const hrErrors = attachConsoleGuard(hrPage)
    try {
      await hrPage.goto('/institute/fees', { waitUntil: 'networkidle' })
      await expect(hrPage.getByRole('heading', { name: /fee collections/i })).toBeVisible()
      await expect(hrPage.getByRole('link', { name: /export excel/i })).toHaveCount(0)
      await expect(hrPage.getByRole('link', { name: /export csv/i })).toHaveCount(0)
      await expect(hrPage.getByRole('button', { name: /record payment/i })).toHaveCount(0)
      expect((await hrPage.request.get('/api/fees/export/xlsx')).status()).toBe(403)
      expect((await hrPage.request.get('/api/export/fees?from=2026-01-01&to=2026-12-31')).status()).toBe(403)
      expect(
        (await hrPage.request.post(`/api/students/${studentId}/fee-accounts`, {
          data: { courseId: course1Id, baseFee: '5000', gstMode: 'NONE' },
        })).status()
      ).toBe(403)
      await assertNoHorizontalOverflow(hrPage, 'HR fees dashboard 1440')
      await hrPage.setViewportSize({ width: 390, height: 844 })
      await assertNoHorizontalOverflow(hrPage, 'HR fees dashboard 390')
      expect(hrErrors).toEqual([])
    } finally {
      await hrCtx.close()
    }

    // --- 3. Non-institute HR (hr-primary): cross-company isolation ---
    const nonInstCtx = await browser.newContext({
      storageState: path.join(AUTH_DIR, 'hr-primary.json'),
      viewport: { width: 1440, height: 900 },
    })
    const nonInstPage = await nonInstCtx.newPage()
    try {
      expect((await nonInstPage.request.get('/api/fees/dashboard')).status()).toBe(403)
      expect((await nonInstPage.request.get(`/api/students/${studentId}/fees`)).status()).toBe(403)
    } finally {
      await nonInstCtx.close()
    }
  })
})
