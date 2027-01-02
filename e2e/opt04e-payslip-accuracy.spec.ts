import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient, Prisma } from '@prisma/client'
import { test, expect } from './fixtures'
import { createFreshRoleSession, deleteOwnedTestSessions } from './role-auth'
import { resolveAndEnforceTestDbEnv } from './test-env'

const EVIDENCE_DIR = path.resolve(process.cwd(), '.playwright/screenshots/opt04e')
const testDb = resolveAndEnforceTestDbEnv()

function isIgnoredConsoleError(text: string): boolean {
  return text.includes('favicon') || text.includes('Failed to load resource: the server responded with a status of 404')
}

async function dismissOnboardingIfPresent(page: import('@playwright/test').Page) {
  const skip = page.getByRole('button', { name: /Skip|Close|Got it/i }).first()
  if (await skip.isVisible({ timeout: 1000 }).catch(() => false)) {
    await skip.click().catch(() => {})
  }
}

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page, label: string) {
  const metrics = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    bodyScroll: document.body.scrollWidth,
    inner: window.innerWidth,
  }))
  expect(metrics.docScroll, `${label} document scrollWidth`).toBeLessThanOrEqual(metrics.inner)
  expect(metrics.bodyScroll, `${label} body scrollWidth`).toBeLessThanOrEqual(metrics.inner)
}

test.describe('OPT-04E: Payslip Financial Accuracy & Adjustment Transparency', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: testDb.url } } })
  const ownedSessionIds: string[] = []
  let employeeId = ''
  let companyId = ''
  let paidRunId = ''
  let draftRunId = ''
  let paidLineId = ''
  let draftLineId = ''
  let createdPaidRun = false
  let createdDraftRun = false

  test.beforeAll(async () => {
    const dbInfo = (await prisma.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(dbInfo[0]?.db).toBe('unihr_test')
    expect(dbInfo[0]?.usr).toBe('unihr_tester')

    fs.mkdirSync(EVIDENCE_DIR, { recursive: true })

    const empUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'employee@unihr.test' },
      select: { id: true, employee: { select: { id: true } } },
    })
    employeeId = empUser.employee!.id

    const assignment = await prisma.employeeCompanyAssignment.findFirstOrThrow({
      where: { employeeId },
      orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
      select: { companyId: true },
    })
    companyId = assignment.companyId

    // Pick unused period months in 2028 (FY 2028-29) so zero collision with existing seeded rows
    let paidRun = await prisma.payrollRun.findUnique({
      where: { companyId_month_year: { companyId, month: 5, year: 2028 } },
    })
    if (!paidRun) {
      paidRun = await prisma.payrollRun.create({
        data: {
          companyId,
          month: 5,
          year: 2028,
          status: 'PAID',
          paidAt: new Date('2028-05-31T10:00:00.000Z'),
          totalGross: new Prisma.Decimal('52500.00'),
          totalDeductions: new Prisma.Decimal('3500.00'),
          totalStatutory: new Prisma.Decimal('2000.00'),
          totalNet: new Prisma.Decimal('49000.00'),
        },
      })
      createdPaidRun = true
    }
    paidRunId = paidRun.id

    let draftRun = await prisma.payrollRun.findUnique({
      where: { companyId_month_year: { companyId, month: 6, year: 2028 } },
    })
    if (!draftRun) {
      draftRun = await prisma.payrollRun.create({
        data: {
          companyId,
          month: 6,
          year: 2028,
          status: 'DRAFT',
          totalGross: new Prisma.Decimal('50000.00'),
          totalDeductions: new Prisma.Decimal('2000.00'),
          totalStatutory: new Prisma.Decimal('2000.00'),
          totalNet: new Prisma.Decimal('48000.00'),
        },
      })
      createdDraftRun = true
    }
    draftRunId = draftRun.id

    const breakdown = JSON.stringify({
      month: 5,
      year: 2028,
      earnings: [
        { name: 'BASIC', amount: '30000.00' },
        { name: 'HRA', amount: '20000.00' },
      ],
      deductions: [{ name: 'CANTEEN', amount: '1000.00' }],
      statutory: {
        pf: { employee: '1800.00' },
        esi: { employee: '0.00' },
        professionalTax: '200.00',
        tds: '0.00',
      },
      adjustments: [
        {
          id: 'opt04e-e2e-adj-add',
          type: 'ADDITION',
          reason: 'Quarterly Performance Bonus',
          amount: '2500.00',
          internalNote: 'CONFIDENTIAL_E2E_INTERNAL_NOTE',
          approvedById: 'e2e-hidden-approver',
        },
        {
          id: 'opt04e-e2e-adj-ded',
          type: 'DEDUCTION',
          reason: 'Salary Advance Recovery',
          amount: '500.00',
        },
      ],
      attendance: { paidDays: '31.00', lopDays: '0.00' },
    })

    const paidLine = await prisma.payrollLine.upsert({
      where: { runId_employeeId: { runId: paidRunId, employeeId } },
      create: {
        runId: paidRunId,
        employeeId,
        gross: new Prisma.Decimal('52500.00'),
        deductions: new Prisma.Decimal('3500.00'),
        statutory: new Prisma.Decimal('2000.00'),
        tds: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('49000.00'),
        daysPaid: new Prisma.Decimal('31.00'),
        lopDays: new Prisma.Decimal('0.00'),
        componentBreakdown: breakdown,
      },
      update: {
        gross: new Prisma.Decimal('52500.00'),
        deductions: new Prisma.Decimal('3500.00'),
        statutory: new Prisma.Decimal('2000.00'),
        tds: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('49000.00'),
        componentBreakdown: breakdown,
      },
    })
    paidLineId = paidLine.id

    const draftLine = await prisma.payrollLine.upsert({
      where: { runId_employeeId: { runId: draftRunId, employeeId } },
      create: {
        runId: draftRunId,
        employeeId,
        gross: new Prisma.Decimal('50000.00'),
        deductions: new Prisma.Decimal('2000.00'),
        statutory: new Prisma.Decimal('2000.00'),
        tds: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('48000.00'),
        daysPaid: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
      },
      update: {},
    })
    draftLineId = draftLine.id
  })

  test.afterAll(async () => {
    if (ownedSessionIds.length > 0) {
      await deleteOwnedTestSessions(ownedSessionIds).catch(() => {})
    }
    if (paidLineId) await prisma.payrollLine.delete({ where: { id: paidLineId } }).catch(() => {})
    if (draftLineId) await prisma.payrollLine.delete({ where: { id: draftLineId } }).catch(() => {})
    if (createdPaidRun && paidRunId) await prisma.payrollRun.delete({ where: { id: paidRunId } }).catch(() => {})
    if (createdDraftRun && draftRunId) await prisma.payrollRun.delete({ where: { id: draftRunId } }).catch(() => {})
    await prisma.$disconnect()
  })

  test('Employee verifies SalaryZone API, print view, PDF reconciliation, access denials at 1440px and 390px', async ({
    browser,
    baseURL,
  }) => {
    const resolvedBase = baseURL || 'http://localhost:3001'
    const empSession = await createFreshRoleSession(resolvedBase, 'employee')
    if (empSession.sessionId) ownedSessionIds.push(empSession.sessionId)

    const context = await browser.newContext({
      storageState: empSession.storageState,
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !isIgnoredConsoleError(msg.text())) {
        consoleErrors.push(msg.text())
      }
    })

    try {
      // 1. Verify SalaryZone API totals (zero double counting of statutory deductions)
      const szRes = await page.request.get(`${resolvedBase}/api/salary-zone/payslips?fy=2028&companyId=${companyId}`)
      expect(szRes.status()).toBe(200)
      const szJson = (await szRes.json()) as {
        data: { payslips: Array<{ id: string; grossEarnings: string; totalDeductions: string; netPay: string }> }
      }
      const row = szJson.data.payslips.find((p) => p.id === paidLineId)
      expect(row).toMatchObject({
        grossEarnings: '52500.00',
        totalDeductions: '3500.00',
        netPay: '49000.00',
      })
      expect(szJson.data.payslips.some((p) => p.id === draftLineId)).toBe(false)

      // 2. View printable payslip at 1440px
      await page.goto(`/salary-zone/payslips/${paidLineId}/print`, { waitUntil: 'networkidle' })
      await dismissOnboardingIfPresent(page)
      const bodyText = await page.locator('article').innerText()
      expect(bodyText).toContain('Quarterly Performance Bonus')
      expect(bodyText).toContain('Adjustment · Addition')
      expect(bodyText).toContain('Salary Advance Recovery')
      expect(bodyText).toContain('Adjustment · Deduction')
      expect(bodyText).toContain('52,500.00')
      expect(bodyText).toContain('3,500.00')
      expect(bodyText).toContain('49,000.00')
      expect(bodyText).not.toContain('5,500.00')
      expect(bodyText).not.toContain('CONFIDENTIAL_E2E_INTERNAL_NOTE')
      expect(bodyText).not.toContain('e2e-hidden-approver')
      expect(bodyText).not.toContain('opt04e-e2e-adj-add')
      await assertNoHorizontalOverflow(page, 'SalaryZone print 1440px')
      await page.screenshot({ path: path.join(EVIDENCE_DIR, 'salary-zone-print-1440.png'), fullPage: true })

      // 3. View printable payslip at 390px
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(150)
      await assertNoHorizontalOverflow(page, 'SalaryZone print 390px')
      await page.screenshot({ path: path.join(EVIDENCE_DIR, 'salary-zone-print-390.png'), fullPage: true })

      // 4. Download SalaryZone PDF and save evidence
      const pdfRes = await page.request.get(`${resolvedBase}/api/salary-zone/payslips/${paidLineId}/pdf`)
      expect(pdfRes.status()).toBe(200)
      expect(pdfRes.headers()['content-type']).toContain('application/pdf')
      const pdfBytes = Buffer.from(await pdfRes.body())
      fs.writeFileSync(path.join(EVIDENCE_DIR, 'salary-zone-payslip-sample.pdf'), pdfBytes)
      const pdfText = pdfBytes.toString('utf-8')
      expect(pdfText.startsWith('%PDF-1.4')).toBe(true)
      expect(pdfText).toContain('Quarterly Performance Bonus')
      expect(pdfText).toContain('Salary Advance Recovery')
      expect(pdfText).toContain('INR 52500.00')
      expect(pdfText).toContain('INR 3500.00')
      expect(pdfText).toContain('INR 49000.00')
      expect(pdfText).not.toContain('INR 5500.00')
      expect(pdfText).not.toContain('CONFIDENTIAL_E2E_INTERNAL_NOTE')

      // 5. Access permissions: DRAFT hidden (API returns 404; streaming App Router page renders Not Found with zero payslip data)
      expect((await page.request.get(`${resolvedBase}/api/salary-zone/payslips/${draftLineId}/pdf`)).status()).toBe(404)
      expect((await page.request.get(`${resolvedBase}/api/payroll/${draftLineId}/pdf`)).status()).toBe(404)
      await page.goto(`/salary-zone/payslips/${draftLineId}/print`, { waitUntil: 'networkidle' })
      const draftPageText = await page.locator('body').innerText()
      expect(draftPageText).toMatch(/404|could not be found|not found/i)
      expect(draftPageText).not.toContain('48,000.00')
      expect(draftPageText).not.toContain('50,000.00')
      expect(await page.locator('article.sz-print-sheet').count()).toBe(0)

      expect(consoleErrors, 'Employee console errors').toEqual([])
    } finally {
      await context.close()
    }
  })

  test('SUPER_ADMIN sees reconciled management slip & PDF and remains excluded from SalaryZone', async ({
    browser,
    baseURL,
  }) => {
    const resolvedBase = baseURL || 'http://localhost:3001'
    const saSession = await createFreshRoleSession(resolvedBase, 'superadmin')
    if (saSession.sessionId) ownedSessionIds.push(saSession.sessionId)

    const context = await browser.newContext({
      storageState: saSession.storageState,
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !isIgnoredConsoleError(msg.text())) {
        consoleErrors.push(msg.text())
      }
    })

    try {
      // 1. Management slip HTML at 1440px
      await page.goto(`/payroll/${paidLineId}/slip`, { waitUntil: 'networkidle' })
      await dismissOnboardingIfPresent(page)
      const slipText = await page.locator('.print-card').innerText()
      expect(slipText).toContain('Quarterly Performance Bonus')
      expect(slipText).toContain('Adjustment · Addition')
      expect(slipText).toContain('Salary Advance Recovery')
      expect(slipText).toContain('Adjustment · Deduction')
      expect(slipText).toContain('52,500.00')
      expect(slipText).toContain('3,500.00')
      expect(slipText).toContain('49,000.00')
      expect(slipText).not.toContain('5,500.00')
      expect(slipText).not.toContain('CONFIDENTIAL_E2E_INTERNAL_NOTE')
      await assertNoHorizontalOverflow(page, 'Management slip 1440px')
      await page.screenshot({ path: path.join(EVIDENCE_DIR, 'management-slip-1440.png'), fullPage: true })

      // 2. Management slip HTML at 390px
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(150)
      await assertNoHorizontalOverflow(page, 'Management slip 390px')
      await page.screenshot({ path: path.join(EVIDENCE_DIR, 'management-slip-390.png'), fullPage: true })

      // 3. Management PDF download & reconciliation
      const pdfRes = await page.request.get(`${resolvedBase}/api/payroll/${paidLineId}/pdf`)
      expect(pdfRes.status()).toBe(200)
      const pdfBytes = Buffer.from(await pdfRes.body())
      fs.writeFileSync(path.join(EVIDENCE_DIR, 'management-payslip-sample.pdf'), pdfBytes)
      const pdfText = pdfBytes.toString('utf-8')
      expect(pdfText).toContain('INR 52500.00')
      expect(pdfText).toContain('INR 3500.00')
      expect(pdfText).toContain('INR 49000.00')
      expect(pdfText).not.toContain('INR 5500.00')
      expect(pdfText).not.toContain('CONFIDENTIAL_E2E_INTERNAL_NOTE')

      // 4. SUPER_ADMIN owner exclusion on SalaryZone personal payslip endpoint
      expect((await page.request.get(`${resolvedBase}/api/salary-zone/payslips/${paidLineId}/pdf`)).status()).toBe(404)

      expect(consoleErrors, 'SUPER_ADMIN console errors').toEqual([])
    } finally {
      await context.close()
    }
  })
})
