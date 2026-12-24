import { test, expect } from '@playwright/test'
import { PrismaClient, Prisma } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve(process.cwd(), '.playwright/screenshots/phase08b4d4c')
const TEST_DB_URL = process.env.TEST_DATABASE_URL

test.describe('Phase 08B.4D.4C SalaryZone Employee Self-Service', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `sz_e2e_${Date.now()}`
  let employeeId = ''
  let companyId = ''
  let createdStructureIds: string[] = []
  let createdRunIds: string[] = []
  let paidLineId = ''

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const empUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'employee@unihr.test' },
      select: { id: true, employee: { select: { id: true } } },
    })
    employeeId = empUser.employee!.id

    const primaryAssignment = await prisma.employeeCompanyAssignment.findFirstOrThrow({
      where: { employeeId },
      orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
      select: { companyId: true },
    })
    companyId = primaryAssignment.companyId

    // Seed synthetic approved effective revisions + 1 PAID payslip strictly in unihr_test
    const s1 = await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId,
        effectiveFrom: new Date('2025-04-01T00:00:00.000Z'),
        effectiveTo: new Date('2025-12-31T23:59:59.999Z'),
        versionNumber: 901,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('20000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('50.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('10000.00') },
          ],
        },
      },
    })
    const s2 = await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 902,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('22000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('50.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('11000.00') },
            { name: 'CONVEYANCE', code: 'CONVEYANCE', displayName: 'Conveyance Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('2000.00') },
            { name: 'CANTEEN', code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('1000.00') },
          ],
        },
      },
    })
    createdStructureIds = [s1.id, s2.id]

    const existingRun = await prisma.payrollRun.findUnique({
      where: { companyId_month_year: { companyId, month: 4, year: 2026 } },
    })
    let runId = existingRun?.id
    if (!runId) {
      const createdRun = await prisma.payrollRun.create({
        data: {
          companyId,
          month: 4,
          year: 2026,
          status: 'PAID',
          paidAt: new Date('2026-04-30T09:00:00.000Z'),
        },
      })
      runId = createdRun.id
      createdRunIds.push(runId)
    }

    const existingLine = await prisma.payrollLine.findUnique({
      where: { runId_employeeId: { runId, employeeId } },
    })
    if (existingLine) {
      paidLineId = existingLine.id
    } else {
      const createdLine = await prisma.payrollLine.create({
        data: {
          runId,
          employeeId,
          gross: new Prisma.Decimal('35000.00'),
          deductions: new Prisma.Decimal('1000.00'),
          statutory: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('34000.00'),
          daysPaid: new Prisma.Decimal('30'),
          lopDays: new Prisma.Decimal('0'),
        },
      })
      paidLineId = createdLine.id
    }
    void suffix
  })

  test.afterAll(async () => {
    if (createdRunIds.length > 0) {
      await prisma.payrollRun.deleteMany({ where: { id: { in: createdRunIds } } })
    }
    if (createdStructureIds.length > 0) {
      await prisma.salaryStructure.deleteMany({ where: { id: { in: createdStructureIds } } })
    }
    await prisma.$disconnect()
  })

  test('salary inbox opens the masked structure and marks only its item read', async ({ browser }) => {
    const { userId } = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId } })
    const ctx = await browser.newContext({ storageState: '.playwright/auth/employee.json' })
    const page = await ctx.newPage()
    try {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 850 })
        const item = await prisma.notification.create({ data: {
          userId, title: 'Salary revision effective', link: '/salary-zone',
        } })
        try {
          const other = await browser.newContext({ storageState: '.playwright/auth/hr-primary.json' })
          try {
            const response = await other.request.get('/api/notifications')
            expect(response.ok()).toBe(true)
            expect((await response.json()).data).not.toContainEqual(expect.objectContaining({ id: item.id }))
            const attempt = await other.request.patch('/api/notifications', { data: { id: item.id } })
            expect(attempt.ok()).toBe(true)
            expect((await prisma.notification.findUniqueOrThrow({ where: { id: item.id } })).isRead).toBe(false)
          } finally {
            await other.close()
          }
          await page.goto('/dashboard#notifications', { waitUntil: 'networkidle' })
          const onboarding = page.locator('[data-onboarding-dialog]')
          if (await onboarding.isVisible().catch(() => false)) {
            await onboarding.locator('[data-onboarding-action="skip"]').click()
            await expect(onboarding).toBeHidden()
          }
          const inbox = page.locator('#notifications')
          await expect(inbox.getByRole('button', { name: 'Mark all read' })).toBeVisible()
          await expect(inbox.getByText(/^[1-9]\d*$/)).toBeVisible()
          await inbox.getByRole('button', { name: 'View SalaryZone' }).first().click()
          await expect(page).toHaveURL(/salary-zone$/)
          await expect(page.getByText('₹ ••••••').first()).toBeVisible()
          expect((await prisma.notification.findUniqueOrThrow({ where: { id: item.id } })).isRead).toBe(true)
        } finally {
          await prisma.notification.deleteMany({ where: { id: item.id } })
        }
      }
    } finally {
      await ctx.close()
    }
  })

  test('captures SalaryZone masked, revealed, earnings/deductions, payslips, history, mobile, dark & printable payslip', async ({ browser }) => {
    test.setTimeout(180_000)
    const context = await browser.newContext({
      storageState: '.playwright/auth/employee.json',
      acceptDownloads: true,
    })
    const page = await context.newPage()

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/salary-zone')
      await expect(page.getByRole('heading', { name: 'SalaryZone' })).toBeVisible()
      await expect(page.getByText('₹ ••••••').first()).toBeVisible()

      // 01: Desktop masked
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-desktop-masked.png'), fullPage: true })

      // Verify amounts AND percentage rates are not exposed when masked
      await expect(page.getByText('35,000')).toHaveCount(0)
      await expect(page.getByText('50% of BASIC')).toHaveCount(0)
      await expect(page.getByText('•••% of BASIC').locator('visible=true').first()).toBeVisible()

      // Reveal amounts
      await page.getByRole('button', { name: 'Show Amounts' }).click()
      await expect(page.getByText('₹ 35,000').first()).toBeVisible()
      await expect(page.getByText('₹ 4,20,000').first()).toBeVisible()
      await expect(page.getByText('50% of BASIC').locator('visible=true').first()).toBeVisible()

      // 02: Desktop revealed
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-desktop-revealed.png'), fullPage: true })

      // 03: Earnings and deductions view (scrolled)
      await page.getByRole('heading', { name: 'Fixed Deductions' }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-earnings-deductions.png') })

      // Download Salary Structure PDF and verify magic bytes
      const downloadPromise = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Download Salary Structure' }).click()
      const download = await downloadPromise
      const pdfTarget = path.join(SCREENSHOT_DIR, download.suggestedFilename())
      await download.saveAs(pdfTarget)
      const pdfBytes = fs.readFileSync(pdfTarget)
      expect(pdfBytes.subarray(0, 8).toString('utf-8')).toBe('%PDF-1.4')

      // 04: Payslips tab
      await page.getByRole('tab', { name: 'Payslips' }).click()
      await expect(page.getByText('April 2026').first()).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-payslips.png'), fullPage: true })

      // 05: Revision history tab (keyboard arrow navigation)
      await page.getByRole('tab', { name: 'Payslips' }).focus()
      await page.keyboard.press('ArrowRight')
      await expect(page.getByRole('tab', { name: 'Revision History' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('Initial salary configuration').first()).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-revision-history.png'), fullPage: true })

      // 06: Mobile 390px masked (verify amounts AND percentages stay masked)
      await page.getByRole('tab', { name: 'Salary Structure' }).click()
      await page.getByRole('button', { name: 'Hide Amounts' }).click()
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(page.getByText('₹ ••••••').first()).toBeVisible()
      await expect(page.getByText('50% of BASIC')).toHaveCount(0)
      await expect(page.getByText('•••% of BASIC').locator('visible=true').first()).toBeVisible()
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      expect(hasOverflow).toBe(false)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-mobile-salary-zone.png'), fullPage: true })

      // Also check 375px overflow quickly
      await page.setViewportSize({ width: 375, height: 812 })
      const hasOverflow375 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      expect(hasOverflow375).toBe(false)

      // 07: Dark theme desktop
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.getByRole('button', { name: 'Show Amounts' }).click()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-dark-theme.png'), fullPage: true })
      await page.evaluate(() => document.documentElement.classList.remove('dark'))

      // 08: Printable payslip
      if (paidLineId) {
        await page.goto(`/salary-zone/payslips/${encodeURIComponent(paidLineId)}/print`)
        await expect(page.getByText('April 2026').first()).toBeVisible()
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-printable-payslip.png'), fullPage: true })
      }
    } finally {
      await context.close()
    }
  })
})
