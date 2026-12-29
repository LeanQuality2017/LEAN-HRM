import { test, expect } from '@playwright/test'
import { createIsolatedRoleContext } from './role-auth'
import { PrismaClient, Prisma } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve(process.cwd(), '.playwright/screenshots/phase08b4d4a')
const TEST_DB_URL = process.env.TEST_DATABASE_URL

test.describe('Phase 08B.4D.4A Salary Templates & Structure Copy', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `tpl_e2e_${Date.now()}`
  let companyId = ''
  let companyCode = ''
  const createdUserIds: string[] = []
  let sourceEmpId = ''
  let targetEmpId = ''

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    const company = await prisma.company.findFirstOrThrow({
      select: { id: true, code: true },
      orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
    })
    companyId = company.id
    companyCode = company.code

    const [uSrc, uTgt] = await Promise.all([
      prisma.user.create({ data: { email: `ru_${suffix}@example.invalid`, name: 'Element Ruthenium', passwordHash: 'x', role: 'EMPLOYEE', isActive: true } }),
      prisma.user.create({ data: { email: `zr_${suffix}@example.invalid`, name: 'Element Zirconium', passwordHash: 'x', role: 'EMPLOYEE', isActive: true } }),
    ])
    createdUserIds.push(uSrc.id, uTgt.id)

    const [eSrc, eTgt] = await Promise.all([
      prisma.employee.create({ data: { userId: uSrc.id, employeeCode: `RU_${suffix.slice(-5)}`, designation: 'Lead Analyst', status: 'ACTIVE' } }),
      prisma.employee.create({ data: { userId: uTgt.id, employeeCode: `ZR_${suffix.slice(-5)}`, designation: 'Junior Analyst', status: 'ACTIVE' } }),
    ])
    sourceEmpId = eSrc.id
    targetEmpId = eTgt.id

    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: sourceEmpId, companyId, isPrimary: true },
        { employeeId: targetEmpId, companyId, isPrimary: true },
      ],
    })

    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: sourceEmpId,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('20000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('40.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('8000.00') },
            { name: 'CONVEYANCE', code: 'CONVEYANCE', displayName: 'Conveyance Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('3000.00') },
            { name: 'CANTEEN', code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('500.00') },
          ],
        },
      },
    })
  })

  test.afterAll(async () => {
    const empIds = [sourceEmpId, targetEmpId].filter(Boolean)
    if (empIds.length > 0) {
      await prisma.salaryStructureProposal.deleteMany({ where: { employeeId: { in: empIds } } })
      await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: empIds } } })
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } })
    }
    if (companyId) {
      await prisma.salaryTemplate.deleteMany({ where: { companyId, name: { startsWith: 'E2E Lab Template' } } })
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    await prisma.$disconnect()
  })

  test('manages templates, applies template with blank amounts, copies structure without financial values, mobile & dark theme screenshots', async ({ browser }) => {
    test.setTimeout(180_000)
    const context = await createIsolatedRoleContext(browser, 'superadmin')
    const page = await context.newPage()

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/settings/payroll/salary-structures?company=${encodeURIComponent(companyCode)}&q=Element`)
      await expect(page.getByText('Element Zirconium').first()).toBeVisible()

      // Open Templates drawer & Create Template
      await page.getByRole('button', { name: 'Templates' }).click()
      const tplDrawer = page.getByRole('dialog')
      await expect(tplDrawer.getByRole('heading', { name: 'Salary Templates' })).toBeVisible()

      await tplDrawer.getByRole('button', { name: 'Create Template' }).click()
      await expect(tplDrawer.getByRole('heading', { name: 'Create Salary Template' })).toBeVisible()
      await tplDrawer.getByLabel('Template Name').fill('E2E Lab Template')
      await tplDrawer.getByRole('button', { name: 'Add Deduction' }).click()
      await tplDrawer.getByPlaceholder('Deduction name').fill('Canteen Deduction')
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-create-template-drawer.png') })

      await tplDrawer.getByRole('button', { name: 'Save Template' }).click()
      await expect(tplDrawer.getByText('E2E Lab Template')).toBeVisible()
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-template-directory.png') })

      // 06: Dark theme templates
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-dark-theme-templates.png') })
      await page.evaluate(() => document.documentElement.classList.remove('dark'))

      // 05: Mobile template UI
      await page.setViewportSize({ width: 375, height: 812 })
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-mobile-template-ui.png') })

      await page.keyboard.press('Escape')
      await expect(tplDrawer).toBeHidden()

      // Return to desktop & open Configure Salary for Zirconium
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.locator('tbody tr').filter({ hasText: 'Element Zirconium' }).getByRole('button', { name: 'Configure' }).click()
      const cfgDrawer = page.getByRole('dialog')
      await expect(cfgDrawer.getByRole('heading', { name: 'Configure Salary' })).toBeVisible()

      // Apply template -> names populated, amounts EMPTY
      await cfgDrawer.getByLabel('Template (optional)').selectOption({ label: 'E2E Lab Template' })
      await expect(cfgDrawer.locator('input[value="House Rent Allowance"]')).toBeVisible()
      await expect(cfgDrawer.getByPlaceholder('e.g. 15000').first()).toHaveValue('')
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-apply-template.png') })

      // Copy Component Structure from Element Ruthenium -> overwrite confirmation -> zero financial values copied
      await cfgDrawer.getByLabel(/Copy Component Structure/i).selectOption(sourceEmpId)
      await expect(cfgDrawer.getByText(/Replace current components/i)).toBeVisible()
      await cfgDrawer.getByRole('button', { name: 'Replace' }).click()
      await expect(cfgDrawer.locator('input[value="Conveyance Allowance"]')).toBeVisible()
      await expect(cfgDrawer.getByText('20000')).toHaveCount(0)
      await expect(cfgDrawer.getByText('8000')).toHaveCount(0)
      await page.waitForTimeout(200)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-copy-structure.png') })
    } finally {
      await context.close()
    }
  })
})
