import { test, expect } from '@playwright/test'
import { createIsolatedRoleContext } from './role-auth'
import { PrismaClient, Prisma } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve(process.cwd(), '.playwright/screenshots/phase08b4d2')
const TEST_DB_URL = process.env.TEST_DATABASE_URL

test.describe('Phase 08B.4D.2 Salary Directory & Configuration Drawer', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `e2ess_${Date.now()}`
  let companyCode = ''
  let companyId = ''
  let secondCompanyCode = ''
  const createdUserIds: string[] = []
  let cobaltEmpId = ''
  let lithiumEmpId = ''
  let titaniumEmpId = ''

  const nextMonthStart = (() => {
    const d = new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
  })()

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })

    const companies = await prisma.company.findMany({
      select: { id: true, code: true },
      orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
    })
    if (companies.length === 0) {
      throw new Error('No companies found in unihr_test')
    }
    companyId = companies[0].id
    companyCode = companies[0].code
    secondCompanyCode = companies[1]?.code ?? companies[0].code

    const [cobaltUser, lithiumUser, titaniumUser] = await Promise.all([
      prisma.user.create({
        data: {
          email: `cobalt_${suffix}@example.invalid`,
          name: 'Element Cobalt',
          passwordHash: 'not-used',
          role: 'EMPLOYEE',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `lithium_${suffix}@example.invalid`,
          name: 'Element Lithium',
          passwordHash: 'not-used',
          role: 'EMPLOYEE',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `titanium_${suffix}@example.invalid`,
          name: 'Element Titanium',
          passwordHash: 'not-used',
          role: 'EMPLOYEE',
          isActive: true,
        },
      }),
    ])
    createdUserIds.push(cobaltUser.id, lithiumUser.id, titaniumUser.id)

    const [cobaltEmp, lithiumEmp, titaniumEmp] = await Promise.all([
      prisma.employee.create({
        data: {
          userId: cobaltUser.id,
          employeeCode: `CO_${suffix.slice(-6)}`,
          designation: 'Process Chemist',
          status: 'ACTIVE',
        },
      }),
      prisma.employee.create({
        data: {
          userId: lithiumUser.id,
          employeeCode: `LI_${suffix.slice(-6)}`,
          designation: 'Lab Analyst',
          status: 'ACTIVE',
        },
      }),
      prisma.employee.create({
        data: {
          userId: titaniumUser.id,
          employeeCode: `TI_${suffix.slice(-6)}`,
          designation: 'Quality Engineer',
          status: 'ACTIVE',
        },
      }),
    ])
    cobaltEmpId = cobaltEmp.id
    lithiumEmpId = lithiumEmp.id
    titaniumEmpId = titaniumEmp.id

    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: cobaltEmpId, companyId, isPrimary: true },
        { employeeId: lithiumEmpId, companyId, isPrimary: true },
        { employeeId: titaniumEmpId, companyId, isPrimary: true },
      ],
    })

    // Element Cobalt has Active Approved (30,000) + Scheduled Future Approved (35,000)
    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: cobaltEmpId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: new Date(nextMonthStart.getTime() - 1),
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('40.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('6000.00') },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('5000.00') },
            { name: 'CONVEYANCE', code: 'CONVEYANCE', displayName: 'Conveyance Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('4000.00') },
          ],
        },
      },
    })

    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: cobaltEmpId,
        effectiveFrom: nextMonthStart,
        effectiveTo: null,
        versionNumber: 2,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('17500.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('40.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('7000.00') },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('10500.00') },
          ],
        },
      },
    })

    // Element Titanium has a metadata-only company template available
    await prisma.salaryTemplate.upsert({
      where: { companyId_name: { companyId, name: 'E2E Standard Staff' } },
      update: {},
      create: {
        companyId,
        name: 'E2E Standard Staff',
        description: 'Synthetic metadata template',
        componentsJson: JSON.stringify([
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', isTaxable: true },
          { code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', isTaxable: true },
        ]),
      },
    })
  })

  test.afterAll(async () => {
    const empIds = [cobaltEmpId, lithiumEmpId, titaniumEmpId].filter(Boolean)
    if (empIds.length > 0) {
      await prisma.salaryStructureProposal.deleteMany({ where: { employeeId: { in: empIds } } })
      await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: empIds } } })
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } })
    }
    if (companyId) {
      await prisma.salaryTemplate.deleteMany({ where: { companyId, name: 'E2E Standard Staff' } })
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    await prisma.$disconnect()
  })

  test('full directory, masking, drawer calculation, draft persistence, review, submit, scheduled, dark mode & responsive screenshots', async ({ browser }) => {
    test.setTimeout(180_000)
    const context = await createIsolatedRoleContext(browser, 'superadmin')
    const page = await context.newPage()

    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/settings/payroll/salary-structures?company=${encodeURIComponent(companyCode)}`)
      await expect(page.getByRole('heading', { name: 'Salary Structures' })).toBeVisible()

      // Search for our synthetic chemical employees to keep screenshots clean
      await page.getByLabel('Search employees by name or code').fill('Element')
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await expect(page.getByText('Element Cobalt').first()).toBeVisible()
      await expect(page.getByText('Element Lithium').first()).toBeVisible()

      // 01: Masked salary directory (default masked state)
      await expect(page.getByText('••••••').first()).toBeVisible()
      await expect(page.getByText('₹30,000.00')).toHaveCount(0)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-desktop-salary-directory-masked.png'), fullPage: true })

      // 02: Reveal salary amounts
      await page.getByRole('button', { name: 'Reveal salary amounts' }).click()
      await expect(page.getByText('₹30,000.00').first()).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-desktop-salary-directory-revealed.png'), fullPage: true })

      // Re-mask on company switch (if second company exists)
      if (secondCompanyCode !== companyCode) {
        await page.getByLabel('Select company').selectOption(secondCompanyCode)
        await expect(page.getByRole('button', { name: 'Reveal salary amounts' })).toBeVisible()
        await page.getByLabel('Select company').selectOption(companyCode)
        await page.getByLabel('Search employees by name or code').fill('Element')
        await page.getByRole('button', { name: 'Search', exact: true }).click()
        await expect(page.getByText('Element Cobalt').first()).toBeVisible()
      }

      // Status filter test
      await page.getByLabel('Filter by status').selectOption('NOT_CONFIGURED')
      await expect(page.getByText('Element Lithium').first()).toBeVisible()
      await page.getByRole('button', { name: 'Reset' }).click()
      await page.getByLabel('Search employees by name or code').fill('Element')
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await expect(page.getByText('Element Lithium').first()).toBeVisible()

      // 10: Scheduled tab shows 35,000.00 (NOT active 30,000.00)
      await page.getByRole('tab', { name: /Scheduled/ }).click()
      await expect(page.getByText('Element Cobalt').first()).toBeVisible()
      await page.getByRole('button', { name: 'Reveal salary amounts' }).click()
      await expect(page.getByText('₹35,000.00').first()).toBeVisible()
      await expect(page.getByText('₹30,000.00')).toHaveCount(0)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '10-scheduled-salary-comparison.png'), fullPage: true })

      // Return to Employees tab for dark theme screenshot
      await page.getByRole('tab', { name: /Employees/ }).click()
      await expect(page.getByText('Element Cobalt').first()).toBeVisible()

      // 09: Dark theme directory
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '09-dark-theme-directory.png'), fullPage: true })
      await page.evaluate(() => document.documentElement.classList.remove('dark'))

      // Open Configure Salary drawer for unconfigured Element Lithium
      const lithiumRow = page.locator('tbody tr').filter({ hasText: 'Element Lithium' })
      await lithiumRow.getByRole('button', { name: 'Configure' }).click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // 03: Empty Configure Salary drawer
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-configure-salary-drawer.png') })

      // Inline BASIC validation check (preserve entered state, no fake success)
      await drawer.getByRole('button', { name: 'Save Draft' }).click()
      await expect(drawer.getByText(/positive Basic Salary/i).first()).toBeVisible()

      // Enter manual BASIC = 15,000
      await drawer.getByLabel('Monthly amount (₹)').first().fill('15000')

      // Add HRA as 40% of Basic (select newly added non-disabled calc selector)
      await drawer.getByRole('button', { name: 'Add Earning' }).click()
      await drawer.locator('select[id^="calc-"]:not([disabled])').last().selectOption('PERCENTAGE')
      await drawer.getByLabel('Percentage (% of Basic)').fill('40')
      await expect(drawer.getByText('₹6,000.00').first()).toBeVisible()

      // 04: Percentage calculation screenshot
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-percentage-calculation.png') })

      // Add Special Allowance = 5,000 & Conveyance = 4,000 & removable temp component
      await drawer.getByRole('button', { name: 'Add Earning' }).click()
      await drawer.getByPlaceholder('e.g. 15000').nth(1).fill('5000')
      await drawer.getByRole('button', { name: 'Add Earning' }).click()
      await drawer.getByPlaceholder('e.g. 15000').nth(2).fill('4000')

      // Add Deduction = 500
      await drawer.getByRole('button', { name: 'Add Deduction' }).click()
      await drawer.getByPlaceholder('e.g. Canteen Deduction').fill('Canteen Deduction')
      await drawer.getByPlaceholder('e.g. 500').fill('500')

      // Verify Live Salary Summary exact figures
      await expect(drawer.getByText('₹30,000.00').first()).toBeVisible()
      await expect(drawer.getByText('₹3,60,000.00').first()).toBeVisible()
      await expect(drawer.getByText('₹29,500.00').first()).toBeVisible()

      // Scroll summary into view for 05
      await drawer.getByRole('heading', { name: 'Live Salary Summary' }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-live-salary-summary.png') })

      // Save Draft and verify persistence across refresh
      await drawer.getByRole('button', { name: 'Save Draft' }).click()
      await expect(drawer.getByText('Draft saved.')).toBeVisible()

      // Reopen Draft via Drafts tab after reload
      await page.reload()
      await page.getByRole('tab', { name: /Drafts/ }).click()
      const draftRow = page.locator('tbody tr').filter({ hasText: 'Element Lithium' })
      await expect(draftRow).toBeVisible()
      await draftRow.getByRole('button', { name: 'Edit Draft' }).click()
      await expect(drawer).toBeVisible()
      await expect(drawer.getByText('₹30,000.00').first()).toBeVisible()

      // 06: Submission review step
      await drawer.getByRole('button', { name: 'Submit for Approval' }).click()
      await expect(drawer.getByRole('heading', { name: 'Review Salary Proposal' })).toBeVisible()
      await expect(drawer.getByText(/independent Super Admin reviewer/i).first()).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-submission-review.png') })

      // Confirm & Submit
      await drawer.getByRole('button', { name: 'Confirm & Submit' }).click()
      await expect(drawer).toBeHidden()

      // Verify Pending Approval read-only behavior ("In review")
      await page.getByRole('tab', { name: /Pending Approval/ }).click()
      const pendingRow = page.locator('tbody tr').filter({ hasText: 'Element Lithium' })
      await expect(pendingRow).toBeVisible()
      await expect(pendingRow.getByRole('button', { name: /^(View|Review)$/ })).toBeVisible()

      // Responsive overflow checks: 1280, 768, 390, 375
      for (const vp of [
        { width: 1280, height: 800 },
        { width: 768, height: 1024 },
        { width: 390, height: 844 },
        { width: 375, height: 812 },
      ]) {
        await page.setViewportSize(vp)
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth
        )
        expect(overflow, `Horizontal overflow at ${vp.width}px`).toBe(false)
      }

      // 07: Mobile 375px Salary Directory
      await page.getByRole('tab', { name: /Employees/ }).click()
      await expect(page.getByRole('tab', { name: /Employees/ })).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('div.md\\:hidden > div').filter({ hasText: 'Element Cobalt' })).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-mobile-salary-directory.png'), fullPage: true })

      // 08: Mobile 375px Configuration Drawer
      const mobileCard = page.locator('div.md\\:hidden > div').filter({ hasText: 'Element Titanium' })
      await mobileCard.getByRole('button', { name: 'Configure' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-mobile-configuration-drawer.png') })

      // Unsaved changes guard check on Escape
      await page.getByRole('dialog').getByPlaceholder('e.g. 15000').first().fill('12000')
      await page.keyboard.press('Escape')
      await expect(page.getByText('Discard unsaved salary changes?')).toBeVisible()
      await page.getByRole('button', { name: 'Discard' }).click()
      await expect(page.getByRole('dialog')).toBeHidden()

      // Verify zero console errors referencing hydration or CSP
      const seriousErrors = consoleErrors.filter((e) =>
        /hydration|content security policy|csp|uncaught/i.test(e)
      )
      expect(seriousErrors).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('denies HR and EMPLOYEE direct navigation to /settings/payroll/salary-structures', async ({ browser }) => {
    for (const authFile of ['.playwright/auth/hr-primary.json', '.playwright/auth/employee.json']) {
      const ctx = await createIsolatedRoleContext(browser, authFile)
      const p = await ctx.newPage()
      try {
        await p.goto('/settings/payroll/salary-structures')
        await expect(p).toHaveURL(/\/dashboard/)
      } finally {
        await ctx.close()
      }
    }
  })
})
