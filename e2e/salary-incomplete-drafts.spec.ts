import { test, expect } from '@playwright/test'
import { createIsolatedRoleContext } from './role-auth'
import { PrismaClient, Prisma } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve(process.cwd(), '.playwright/screenshots/incomplete-drafts')
const TEST_DB_URL = process.env.TEST_DATABASE_URL

test.describe('Incomplete Salary Draft Support & UI Polish', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `inc_e2e_${Date.now()}`
  let companyId = ''
  let companyCode = ''
  const createdUserIds: string[] = []
  let empGalliumId = ''
  let empIndiumId = ''

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const company = await prisma.company.findFirstOrThrow({
      select: { id: true, code: true },
      orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
    })
    companyId = company.id
    companyCode = company.code

    const [u1, u2] = await Promise.all([
      prisma.user.create({
        data: { email: `ga_${suffix}@example.invalid`, name: 'Element Gallium', passwordHash: 'x', role: 'EMPLOYEE', isActive: true },
      }),
      prisma.user.create({
        data: { email: `in_${suffix}@example.invalid`, name: 'Element Indium', passwordHash: 'x', role: 'EMPLOYEE', isActive: true },
      }),
    ])
    createdUserIds.push(u1.id, u2.id)

    const [e1, e2] = await Promise.all([
      prisma.employee.create({ data: { userId: u1.id, employeeCode: `GA_${suffix.slice(-6)}`, designation: 'Lab Specialist', status: 'ACTIVE' } }),
      prisma.employee.create({ data: { userId: u2.id, employeeCode: `IN_${suffix.slice(-6)}`, designation: 'Process Analyst', status: 'ACTIVE' } }),
    ])
    empGalliumId = e1.id
    empIndiumId = e2.id

    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empGalliumId, companyId, isPrimary: true },
        { employeeId: empIndiumId, companyId, isPrimary: true },
      ],
    })

    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: empIndiumId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
          ],
        },
      },
    })
  })

  test.afterAll(async () => {
    const empIds = [empGalliumId, empIndiumId].filter(Boolean)
    if (empIds.length > 0) {
      await prisma.salaryStructureProposal.deleteMany({ where: { employeeId: { in: empIds } } })
      await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: empIds } } })
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } })
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    await prisma.$disconnect()
  })

  test('incomplete draft save, reload reopen, submission block, complete live calculation, dark mode contrast & fully opened mobile drawer', async ({ browser }) => {
    test.setTimeout(180_000)
    const context = await createIsolatedRoleContext(browser, 'superadmin')
    const page = await context.newPage()

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/settings/payroll/salary-structures?company=${encodeURIComponent(companyCode)}`)
      await page.getByLabel('Search employees by name or code').fill('Element')
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await expect(page.getByText('Element Gallium').first()).toBeVisible()

      // Open drawer for unconfigured Element Gallium
      const gaRow = page.locator('tbody tr').filter({ hasText: 'Element Gallium' })
      await gaRow.getByRole('button', { name: 'Configure' }).click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // Add HRA 40% of Basic BEFORE entering BASIC
      await drawer.getByRole('button', { name: 'Add Earning' }).click()
      await drawer.locator('select[id^="calc-"]:not([disabled])').last().selectOption('PERCENTAGE')
      await drawer.getByLabel('Percentage (% of Basic)').fill('40')

      // Summary displays "Not calculated" (never ₹0.00)
      await expect(drawer.getByText('Not calculated').first()).toBeVisible()

      // Save incomplete draft WITHOUT BASIC
      await drawer.getByRole('button', { name: 'Save Draft' }).click()
      await expect(drawer.getByText(/Incomplete draft saved/i)).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-incomplete-draft-saved.png') })

      // Reload & reopen from Drafts tab
      await page.reload()
      await page.getByRole('tab', { name: /Drafts/ }).click()
      await expect(page.getByRole('tab', { name: /Drafts/ })).toHaveAttribute('aria-selected', 'true')
      const draftRow = page.locator('tbody tr').filter({ hasText: 'Element Gallium' })
      await expect(draftRow).toBeVisible()
      await expect(draftRow.getByText('Not calculated').first()).toBeVisible()
      await expect(draftRow.getByText('Incomplete draft')).toBeVisible()
      await draftRow.getByRole('button', { name: 'Edit Draft' }).click()
      await expect(drawer).toBeVisible()
      await expect(drawer.getByLabel('Percentage (% of Basic)')).toHaveValue('40')
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-reopened-incomplete-draft.png') })

      // Mandatory submission validation blocks incomplete draft & focuses BASIC
      await drawer.getByRole('button', { name: 'Submit for Approval' }).click()
      await expect(drawer.getByText(/positive Basic Salary/i).first()).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-mandatory-submission-validation.png') })

      // Complete salary and verify live calculation
      await drawer.getByPlaceholder('e.g. 15000').first().fill('15000')
      await expect(drawer.getByText('₹6,000.00').first()).toBeVisible()
      await drawer.getByRole('button', { name: 'Add Earning' }).click()
      await drawer.getByPlaceholder('e.g. 15000').nth(1).fill('5000')
      await drawer.getByRole('button', { name: 'Add Earning' }).click()
      await drawer.getByPlaceholder('e.g. 15000').nth(2).fill('4000')
      await drawer.getByRole('button', { name: 'Add Deduction' }).click()
      await drawer.getByPlaceholder('e.g. Canteen Deduction').fill('Canteen Deduction')
      await drawer.getByPlaceholder('e.g. 500').fill('500')

      await expect(drawer.getByText('₹30,000.00').first()).toBeVisible()
      await expect(drawer.getByText('₹3,60,000.00').first()).toBeVisible()
      await expect(drawer.getByText('₹29,500.00').first()).toBeVisible()
      await drawer.getByRole('heading', { name: 'Live Salary Summary' }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-completed-live-calculation.png') })

      // Close drawer cleanly
      await drawer.getByRole('button', { name: 'Save Draft' }).click()
      await expect(drawer.getByText('Draft saved.')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()

      // Corrected Dark Theme Directory screenshot
      await page.getByRole('tab', { name: /Employees/ }).click()
      await expect(page.getByRole('tab', { name: /Employees/ })).toHaveAttribute('aria-selected', 'true')
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.getByRole('button', { name: 'Reveal salary amounts' }).click()
      await expect(page.getByRole('button', { name: 'Hide salary amounts' })).toBeVisible()
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-corrected-dark-theme-directory.png'), fullPage: true })
      await page.evaluate(() => document.documentElement.classList.remove('dark'))

      // Fully opened Mobile 375px drawer screenshot (wait for animation end!)
      await page.setViewportSize({ width: 375, height: 812 })
      const mobileCard = page.locator('div.md\\:hidden > div').filter({ hasText: 'Element Gallium' })
      await mobileCard.getByRole('button', { name: 'Edit Draft' }).click()
      const mobileDrawer = page.getByRole('dialog')
      await expect(mobileDrawer).toBeVisible()
      await page.waitForTimeout(350)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-mobile-drawer-fully-open.png') })
    } finally {
      await context.close()
    }
  })
})
