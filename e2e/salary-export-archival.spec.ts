import { test, expect } from '@playwright/test'
import { createIsolatedRoleContext } from './role-auth'
import { PrismaClient, Prisma } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'

const SCREENSHOT_DIR = path.resolve(process.cwd(), '.playwright/screenshots/phase08b4d4b')
const SAMPLE_EXPORT_DIR = path.resolve(process.cwd(), '.playwright/exports/phase08b4d4b')
const TEST_DB_URL = process.env.TEST_DATABASE_URL

test.describe('Phase 08B.4D.4B Salary Export, Template Archival & Mobile Touch Targets', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } })
  const suffix = `exp_e2e_${Date.now()}`
  let companyId = ''
  let companyCode = ''
  const createdUserIds: string[] = []
  const createdEmpIds: string[] = []
  let createdTemplateId = ''

  test.beforeAll(async () => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
    fs.mkdirSync(SAMPLE_EXPORT_DIR, { recursive: true })

    const company = await prisma.company.findFirstOrThrow({
      select: { id: true, code: true },
      orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
    })
    companyId = company.id
    companyCode = company.code

    const [u1, u2] = await Promise.all([
      prisma.user.create({
        data: {
          email: `xe_${suffix}@example.invalid`,
          name: 'Element Xenon Export',
          passwordHash: 'x',
          role: 'EMPLOYEE',
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `kr_${suffix}@example.invalid`,
          name: 'கார்பன் எக்ஸ்போர்ட்',
          passwordHash: 'x',
          role: 'EMPLOYEE',
          isActive: true,
        },
      }),
    ])
    createdUserIds.push(u1.id, u2.id)

    const [e1, e2] = await Promise.all([
      prisma.employee.create({
        data: {
          userId: u1.id,
          employeeCode: `00${String(Date.now()).slice(-4)}A`,
          designation: 'Senior Chemist',
          status: 'ACTIVE',
        },
      }),
      prisma.employee.create({
        data: {
          userId: u2.id,
          employeeCode: `00${String(Date.now()).slice(-4)}B`,
          designation: 'Process Analyst',
          status: 'ACTIVE',
        },
      }),
    ])
    createdEmpIds.push(e1.id, e2.id)

    await prisma.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: e1.id, companyId, isPrimary: true },
        { employeeId: e2.id, companyId, isPrimary: true },
      ],
    })

    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: e1.id,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 1,
        approvedAt: new Date('2026-01-01T00:00:00.000Z'),
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('20000.00') },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', percentageValue: new Prisma.Decimal('50.0000'), percentageBasis: 'BASIC', amount: new Prisma.Decimal('10000.00') },
            { name: 'CANTEEN', code: 'CANTEEN', displayName: 'Canteen Deduction', type: 'DEDUCTION', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('500.00') },
          ],
        },
      },
    })

    await prisma.salaryStructure.create({
      data: {
        companyId,
        employeeId: e2.id,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
        versionNumber: 1,
        approvedAt: new Date('2026-01-01T00:00:00.000Z'),
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('25000.50') },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: new Prisma.Decimal('12000.00') },
          ],
        },
      },
    })

    const tpl = await prisma.salaryTemplate.create({
      data: {
        companyId,
        name: `Archival E2E ${suffix.slice(-5)}`,
        description: 'Synthetic archival verification template',
        componentsJson: JSON.stringify([
          { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', isTaxable: true },
          { code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'PERCENTAGE', isTaxable: true },
        ]),
      },
    })
    createdTemplateId = tpl.id
  })

  test.afterAll(async () => {
    if (createdTemplateId) {
      await prisma.salaryTemplate.deleteMany({ where: { id: createdTemplateId } })
    }
    if (createdEmpIds.length > 0) {
      await prisma.salaryStructureProposal.deleteMany({ where: { employeeId: { in: createdEmpIds } } })
      await prisma.salaryStructure.deleteMany({ where: { employeeId: { in: createdEmpIds } } })
      await prisma.employee.deleteMany({ where: { id: { in: createdEmpIds } } })
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    }
    await prisma.$disconnect()
  })

  test('captures all 8 required screenshots, validates 44px mobile touch targets, downloads genuine XLSX & CSV samples', async ({ browser }) => {
    test.setTimeout(180_000)
    const context = await createIsolatedRoleContext(browser, 'superadmin', {
      acceptDownloads: true,
    })
    const page = await context.newPage()

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/settings/payroll/salary-structures?company=${encodeURIComponent(companyCode)}`)
      await expect(page.getByText('Element Xenon Export').first()).toBeVisible()

      // 1. Salary Directory with row selection
      await page.getByLabel('Select Element Xenon Export').first().click()
      await expect(page.getByRole('button', { name: 'Export Selected' })).toBeVisible()
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-directory-row-selection.png') })

      // 2. Export drawer
      await page.getByRole('button', { name: 'Export Selected' }).click()
      const exportDrawer = page.getByRole('dialog')
      await expect(exportDrawer.getByRole('heading', { name: 'Export Salary Structures' })).toBeVisible()
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-export-drawer.png') })

      // 3. Column customization (scroll down to columns section)
      await exportDrawer.getByRole('button', { name: 'Select All' }).scrollIntoViewIfNeeded()
      await exportDrawer.getByLabel('Annualized Gross').check()
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-column-customization.png') })

      // 8. Dark theme export drawer
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-dark-theme-export-drawer.png') })
      await page.evaluate(() => document.documentElement.classList.remove('dark'))

      // 7. Mobile export drawer
      await page.setViewportSize({ width: 375, height: 812 })
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-mobile-export-drawer.png') })

      // Back to desktop for confirmation + real XLSX & CSV sample downloads
      await page.setViewportSize({ width: 1440, height: 900 })
      await exportDrawer.getByLabel('Export Reason (Optional)').fill('Synthetic Phase 08B.4D.4B verification')
      await exportDrawer.getByRole('button', { name: 'Review Export' }).click()
      await expect(exportDrawer.getByRole('heading', { name: 'Confirm Salary Export' })).toBeVisible()
      await expect(exportDrawer.getByText(/Confidential financial information/i)).toBeVisible()
      await page.waitForTimeout(150)
      // 4. Export confirmation
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-export-confirmation.png') })

      // Download genuine XLSX sample
      const [xlsxDownload] = await Promise.all([
        page.waitForEvent('download'),
        exportDrawer.getByRole('button', { name: 'Confirm Export' }).click(),
      ])
      const xlsxPath = path.join(SAMPLE_EXPORT_DIR, xlsxDownload.suggestedFilename())
      await xlsxDownload.saveAs(xlsxPath)
      expect(fs.statSync(xlsxPath).size).toBeGreaterThan(1000)

      // Go back, switch to CSV, confirm, and download genuine CSV sample
      await exportDrawer.getByRole('button', { name: 'Back' }).click()
      await exportDrawer.getByLabel('Export Format').selectOption('csv')
      await exportDrawer.getByRole('button', { name: 'Review Export' }).click()
      await expect(exportDrawer.getByRole('heading', { name: 'Confirm Salary Export' })).toBeVisible()
      const [csvDownload] = await Promise.all([
        page.waitForEvent('download'),
        exportDrawer.getByRole('button', { name: 'Confirm Export' }).click(),
      ])
      const csvPath = path.join(SAMPLE_EXPORT_DIR, csvDownload.suggestedFilename())
      await csvDownload.saveAs(csvPath)
      expect(fs.statSync(csvPath).size).toBeGreaterThan(50)

      await page.keyboard.press('Escape')
      await expect(exportDrawer).toBeHidden()

      // Open Templates Drawer & verify mobile >= 44px touch targets
      await page.setViewportSize({ width: 375, height: 812 })
      await page.getByRole('button', { name: 'Templates' }).click()
      const tplDrawer = page.getByRole('dialog')
      await expect(tplDrawer.getByRole('heading', { name: 'Salary Templates' })).toBeVisible()

      const tplName = `Archival E2E ${suffix.slice(-5)}`
      for (const label of [
        `Edit ${tplName}`,
        `Duplicate ${tplName}`,
        `Archive ${tplName}`,
        'Create Template',
        'Close',
      ]) {
        const box = await tplDrawer.getByRole('button', { name: label }).first().boundingBox()
        expect(box, `Button "${label}" must exist`).not.toBeNull()
        expect(box!.height, `Button "${label}" height >= 44px`).toBeGreaterThanOrEqual(43.5)
      }

      // Archive with confirmation
      await tplDrawer.getByRole('button', { name: `Archive ${tplName}` }).click()
      await expect(tplDrawer.getByRole('button', { name: 'Confirm Archive' })).toBeVisible()
      await tplDrawer.getByRole('button', { name: 'Confirm Archive' }).click()
      await expect(tplDrawer.getByText(/Archived "/i)).toBeVisible()

      // 5. Template Archived tab
      await page.setViewportSize({ width: 1440, height: 900 })
      await tplDrawer.getByRole('tab', { name: /Archived/i }).click()
      await expect(tplDrawer.getByText(tplName, { exact: true })).toBeVisible()
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-template-archived-tab.png') })

      // 6. Template Restore confirmation
      await tplDrawer.getByRole('button', { name: `Restore ${tplName}` }).click()
      await expect(tplDrawer.getByRole('button', { name: 'Confirm Restore' })).toBeVisible()
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-template-restore-confirm.png') })
    } finally {
      await context.close()
    }
  })
})
