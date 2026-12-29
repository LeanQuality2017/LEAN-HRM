import { test, expect } from '@playwright/test'
import { createIsolatedRoleContext } from './role-auth'
import { PrismaClient, Prisma } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve(process.cwd(), '.playwright/screenshots/phase08b4d3')
const TEST_DB_URL = process.env.TEST_DATABASE_URL

test.describe('Phase 08B.4D.3 Salary Approval Workspace, Comparison & History', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `p08b4d3_e2e_${Date.now()}`
  let companyId = ''
  let companyCode = ''
  let caUserId = ''
  const createdUserIds: string[] = []
  let empIncId = ''
  let empInitId = ''
  let empRedId = ''

  const monthPlus1 = (() => {
    const d = new Date()
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
  })()

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const company = await prisma.company.findFirstOrThrow({
      select: { id: true, code: true },
      orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
    })
    companyId = company.id
    companyCode = company.code

    const caUser = await prisma.user.findUnique({ where: { email: 'cadmin@unihr.test' }, select: { id: true } })
    caUserId = caUser?.id ?? (await prisma.user.findFirstOrThrow({ select: { id: true } })).id

    const [uInc, uInit, uRed] = await Promise.all([
      prisma.user.create({ data: { email: `rh_${suffix}@example.invalid`, name: 'Element Rhodium', passwordHash: 'x', role: 'EMPLOYEE', isActive: true } }),
      prisma.user.create({ data: { email: `os_${suffix}@example.invalid`, name: 'Element Osmium', passwordHash: 'x', role: 'EMPLOYEE', isActive: true } }),
      prisma.user.create({ data: { email: `ir_${suffix}@example.invalid`, name: 'Element Iridium', passwordHash: 'x', role: 'EMPLOYEE', isActive: true } }),
    ])
    createdUserIds.push(uInc.id, uInit.id, uRed.id)

    const [eInc, eInit, eRed] = await Promise.all([
      prisma.employee.create({ data: { userId: uInc.id, employeeCode: `RH_${suffix.slice(-5)}`, designation: 'Senior Chemist', status: 'ACTIVE' } }),
      prisma.employee.create({ data: { userId: uInit.id, employeeCode: `OS_${suffix.slice(-5)}`, designation: 'Lab Associate', status: 'ACTIVE' } }),
      prisma.employee.create({ data: { userId: uRed.id, employeeCode: `IR_${suffix.slice(-5)}`, designation: 'Operations Lead', status: 'ACTIVE' } }),
    ])
    empIncId = eInc.id
    empInitId = eInit.id
    empRedId = eRed.id

    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empIncId, companyId, isPrimary: true },
        { employeeId: empInitId, companyId, isPrimary: true },
        { employeeId: empRedId, companyId, isPrimary: true },
      ],
    })

    // Rhodium: Superseded (26,000) -> Active (30,000) + Pending increment (33,000, +10.00%)
    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: empIncId,
        effectiveFrom: new Date('2025-04-01T00:00:00.000Z'),
        effectiveTo: new Date('2025-12-31T23:59:59.999Z'),
        versionNumber: 1,
        approvedAt: new Date('2025-03-28T00:00:00.000Z'),
        changeReason: 'Joining package',
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('13000.00') },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('13000.00') },
          ],
        },
      },
    })

    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: empIncId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 2,
        approvedAt: new Date('2025-12-28T00:00:00.000Z'),
        changeReason: 'Annual revision',
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('40.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('6000.00') },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('9000.00') },
            { name: 'CANTEEN', code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('500.00') },
          ],
        },
      },
    })

    await prisma.salaryStructureProposal.create({
      data: {
        companyId,
        employeeId: empIncId,
        status: 'PENDING_APPROVAL',
        effectiveFrom: monthPlus1,
        isInitialSetup: false,
        isDraftComplete: true,
        changeReason: 'FY merit increment',
        createdById: caUserId,
        submittedById: caUserId,
        submittedAt: new Date(),
        version: 2,
        monthlyBasic: new Prisma.Decimal('17000.00'),
        monthlyGross: new Prisma.Decimal('33000.00'),
        monthlyFixedDeductions: new Prisma.Decimal('500.00'),
        annualizedGross: new Prisma.Decimal('396000.00'),
        preStatutoryBalance: new Prisma.Decimal('32500.00'),
        components: {
          create: [
            { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('17000.00'), resolvedAmount: new Prisma.Decimal('17000.00'), sortOrder: 0 },
            { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('40.0000'), percentageBasis: 'BASIC', resolvedAmount: new Prisma.Decimal('6800.00'), sortOrder: 1 },
            { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('9000.00'), resolvedAmount: new Prisma.Decimal('9000.00'), sortOrder: 2 },
            { code: 'CONVEYANCE', displayName: 'Conveyance Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('200.00'), resolvedAmount: new Prisma.Decimal('200.00'), sortOrder: 3 },
            { code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('500.00'), resolvedAmount: new Prisma.Decimal('500.00'), sortOrder: 4 },
          ],
        },
      },
    })

    // Osmium: Initial salary configuration pending approval
    await prisma.salaryStructureProposal.create({
      data: {
        companyId,
        employeeId: empInitId,
        status: 'PENDING_APPROVAL',
        effectiveFrom: monthPlus1,
        isInitialSetup: true,
        isDraftComplete: true,
        createdById: caUserId,
        submittedById: caUserId,
        submittedAt: new Date(),
        version: 2,
        monthlyBasic: new Prisma.Decimal('15000.00'),
        monthlyGross: new Prisma.Decimal('25000.00'),
        monthlyFixedDeductions: new Prisma.Decimal('0.00'),
        annualizedGross: new Prisma.Decimal('300000.00'),
        preStatutoryBalance: new Prisma.Decimal('25000.00'),
        components: {
          create: [
            { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('15000.00'), resolvedAmount: new Prisma.Decimal('15000.00'), sortOrder: 0 },
            { code: 'HRA', displayName: 'HRA', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('40.0000'), percentageBasis: 'BASIC', resolvedAmount: new Prisma.Decimal('6000.00'), sortOrder: 1 },
            { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('4000.00'), resolvedAmount: new Prisma.Decimal('4000.00'), sortOrder: 2 },
          ],
        },
      },
    })

    // Iridium: Active (30,000) + Pending salary reduction (27,000, -10.00%)
    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: empRedId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('15000.00') },
          ],
        },
      },
    })

    await prisma.salaryStructureProposal.create({
      data: {
        companyId,
        employeeId: empRedId,
        status: 'PENDING_APPROVAL',
        effectiveFrom: monthPlus1,
        isInitialSetup: false,
        isDraftComplete: true,
        changeReason: 'Role transition adjustment',
        createdById: caUserId,
        submittedById: caUserId,
        submittedAt: new Date(),
        version: 2,
        monthlyBasic: new Prisma.Decimal('15000.00'),
        monthlyGross: new Prisma.Decimal('27000.00'),
        monthlyFixedDeductions: new Prisma.Decimal('0.00'),
        annualizedGross: new Prisma.Decimal('324000.00'),
        preStatutoryBalance: new Prisma.Decimal('27000.00'),
        components: {
          create: [
            { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('15000.00'), resolvedAmount: new Prisma.Decimal('15000.00'), sortOrder: 0 },
            { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', fixedAmount: new Prisma.Decimal('12000.00'), resolvedAmount: new Prisma.Decimal('12000.00'), sortOrder: 1 },
          ],
        },
      },
    })
  })

  test.afterAll(async () => {
    const empIds = [empIncId, empInitId, empRedId].filter(Boolean)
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

  test('captures pending approval, comparison, initial setup, reduction confirmation, rejection, history, mobile & dark mode screenshots', async ({ browser }) => {
    test.setTimeout(180_000)
    const context = await createIsolatedRoleContext(browser, 'superadmin')
    const page = await context.newPage()

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/settings/payroll/salary-structures?company=${encodeURIComponent(companyCode)}&tab=pending&q=Element`)
      await expect(page.getByText('Element Rhodium').first()).toBeVisible()

      // Reveal amounts for comparison screenshots
      await page.getByRole('button', { name: 'Reveal salary amounts' }).click()
      await expect(page.getByText('+10.00%').first()).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-pending-approval-directory.png'), fullPage: true })

      // 02: Salary comparison drawer (Rhodium +10% increment with Added/Changed/Unchanged)
      await page.locator('tbody tr').filter({ hasText: 'Element Rhodium' }).getByRole('button', { name: 'Review' }).click()
      const drawer = page.getByRole('dialog')
      await expect(drawer.getByText('₹33,000.00').first()).toBeVisible()
      await expect(drawer.getByText('Added').first()).toBeVisible()
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-salary-comparison-drawer.png') })

      // 05: Rejection workflow confirmation
      await drawer.getByRole('button', { name: 'Reject' }).click()
      await expect(drawer.getByRole('heading', { name: 'Confirm Rejection' })).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-rejection-workflow.png') })
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()

      // 03: Initial salary configuration review (Osmium)
      await page.locator('tbody tr').filter({ hasText: 'Element Osmium' }).getByRole('button', { name: 'Review' }).click()
      await expect(drawer.getByText('Initial salary configuration').first()).toBeVisible()
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-initial-salary-review.png') })
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()

      // 04: Salary reduction confirmation (Iridium -10%)
      await page.locator('tbody tr').filter({ hasText: 'Element Iridium' }).getByRole('button', { name: 'Review' }).click()
      await expect(drawer.getByText('-10.00%').first()).toBeVisible()
      await drawer.getByRole('button', { name: 'Approve Salary' }).click()
      await expect(drawer.getByText(/reduces monthly gross salary/i)).toBeVisible()
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-salary-reduction-confirmation.png') })
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()

      // 06: Salary history drawer (Rhodium)
      await page.locator('tbody tr').filter({ hasText: 'Element Rhodium' }).getByRole('button', { name: 'History' }).click()
      await expect(drawer.getByRole('heading', { name: 'Salary History' })).toBeVisible()
      await expect(drawer.getByText('Active').first()).toBeVisible()
      await expect(drawer.getByText('Superseded').first()).toBeVisible()
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-salary-history-drawer.png') })
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()

      // 08: Dark theme review
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.locator('tbody tr').filter({ hasText: 'Element Rhodium' }).getByRole('button', { name: 'Review' }).click()
      await expect(drawer.getByText('₹33,000.00').first()).toBeVisible()
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-dark-theme-review.png') })
      await page.keyboard.press('Escape')
      await page.evaluate(() => document.documentElement.classList.remove('dark'))

      // 07: Mobile 375px comparison drawer
      await page.setViewportSize({ width: 375, height: 812 })
      const overflow375 = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      )
      expect(overflow375).toBe(false)
      await page.locator('div.md\\:hidden > div').filter({ hasText: 'Element Rhodium' }).getByRole('button', { name: 'Review' }).click()
      await expect(drawer.getByText('₹33,000.00').first()).toBeVisible()
      await page.waitForTimeout(250)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-mobile-comparison.png') })
    } finally {
      await context.close()
    }
  })
})
