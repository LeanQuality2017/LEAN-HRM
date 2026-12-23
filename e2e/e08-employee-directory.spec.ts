import { test, expect, type Page } from '@playwright/test'
import { inflateRawSync } from 'node:zlib'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'
import { hashPassword } from '../src/lib/password'

const VIEWPORTS = [
  { name: '1440px', width: 1440, height: 900 },
  { name: '390px', width: 390, height: 844 },
] as const

const TEST_PW = 'UniHR@2026'

async function login(page: Page, email: string, password: string) {
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 })
}

async function checkNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  )
  expect(overflow).toBe(false)
}

function extractSheetXmlFromXlsx(buf: Buffer): string {
  let offset = 0
  while (offset + 30 <= buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break
    const compressedSize = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    const compressed = buf.subarray(dataStart, dataStart + compressedSize)
    if (name.endsWith('xl/worksheets/sheet1.xml')) {
      return inflateRawSync(compressed).toString('utf8')
    }
    offset = dataStart + compressedSize
  }
  throw new Error('sheet1.xml missing in downloaded XLSX')
}

test.describe('E08 Employee Directory & Server Pagination (1440px & 390px)', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e08b_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []

  let companyAId = ''
  let saEmail = ''
  let hrEmail = ''
  let mgrCode = ''
  let mgrName = ''
  let firstEmpCode = ''

  test.beforeAll(async () => {
    const companies = await prisma.company.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      take: 1,
    })
    if (companies.length < 1) throw new Error('Need 1 active company in unihr_test')
    companyAId = companies[0].id

    const pwHash = hashPassword(TEST_PW)
    saEmail = `sa_${suffix}@test.local`
    const sa = await prisma.user.create({
      data: {
        email: saEmail,
        name: 'SA E08 Browser',
        passwordHash: pwHash,
        role: 'SUPER_ADMIN',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(sa.id)

    hrEmail = `hr_${suffix}@test.local`
    const hr = await prisma.user.create({
      data: {
        email: hrEmail,
        name: 'HR E08 Browser',
        passwordHash: pwHash,
        role: 'HR',
        isActive: true,
        mustChangePassword: false,
        companyScopes: { create: [{ companyId: companyAId }] },
      },
    })
    createdUserIds.push(hr.id)

    // Off-page manager (alphabetically Z99)
    mgrCode = `Z99-${suffix}`
    mgrName = `Zeta Manager ${suffix}`
    const mgrUser = await prisma.user.create({
      data: {
        email: `mgr_${suffix}@test.local`,
        name: mgrName,
        phone: '+919876500099',
        passwordHash: pwHash,
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    createdUserIds.push(mgrUser.id)
    const mgrEmp = await prisma.employee.create({
      data: {
        userId: mgrUser.id,
        employeeCode: mgrCode,
        designation: 'Director',
        status: 'ACTIVE',
        assignments: {
          create: { companyId: companyAId, isPrimary: true, isActive: true },
        },
      },
    })
    createdEmployeeIds.push(mgrEmp.id)

    // 14 synthetic employees to span multiple pages at pageSize=10
    for (let i = 1; i <= 14; i++) {
      const idx = String(i).padStart(2, '0')
      const code = `B${idx}-${suffix}`
      if (i === 1) firstEmpCode = code
      const u = await prisma.user.create({
        data: {
          email: `b${idx}_${suffix}@test.local`,
          name: `Browser Staff ${idx} ${suffix}`,
          phone: `+9198765000${idx}`,
          passwordHash: '',
          role: 'EMPLOYEE',
          isActive: false,
        },
      })
      createdUserIds.push(u.id)
      const e = await prisma.employee.create({
        data: {
          userId: u.id,
          employeeCode: code,
          designation: i === 1 ? 'Lead Analyst' : 'Staff Engineer',
          status: 'ACTIVE',
          managerId: mgrEmp.id,
          assignments: {
            create: {
              companyId: companyAId,
              isPrimary: true,
              isActive: true,
              managerId: mgrEmp.id,
              workMode: i === 1 ? 'HYBRID' : 'WORK_FROM_OFFICE',
            },
          },
        },
      })
      createdEmployeeIds.push(e.id)
    }
  })

  test.afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.userCompanyScope.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.$disconnect()
  })

  for (const vp of VIEWPORTS) {
    test(`verifies directory search, pagination, filters, back state, and export at ${vp.name}`, async ({
      page,
    }) => {
      const consoleErrors: string[] = []
      const pageErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })
      page.on('pageerror', (err) => pageErrors.push(err.message))

      await page.setViewportSize({ width: vp.width, height: vp.height })
      await login(page, saEmail, TEST_PW)

      // 1. Navigate to /employees with search scoped to synthetic suffix
      await page.goto('/employees', { waitUntil: 'networkidle' })
      await checkNoOverflow(page)

      const searchInput = page.getByLabel('Search employees')
      await searchInput.fill(suffix)
      await expect(page.getByText(/Showing 1–15 of 15 employees/)).toBeVisible({ timeout: 15000 })

      // 2. Change page size to 10 -> 2 pages, navigate to page 2
      await page.getByLabel('Rows per page').click()
      await page.getByRole('option', { name: '10', exact: true }).click()
      await expect(page.getByText(/Showing 1–10 of 15 employees/)).toBeVisible({ timeout: 15000 })

      await page.getByRole('button', { name: 'Next page' }).click()
      await expect(page.getByText(/Showing 11–15 of 15 employees/)).toBeVisible({ timeout: 15000 })
      expect(page.url()).toContain('page=2')
      expect(page.url()).toContain('pageSize=10')

      // 3. Navigate into employee details on page 2 and click Back to Employees -> restores page=2 & pageSize=10
      await page.getByRole('link', { name: /Browser Staff 11/ }).click()
      await page.waitForURL(/\/employees\/[^/]+/, { timeout: 15000 })
      await page.getByRole('link', { name: 'Back to Employees' }).click()
      await page.waitForURL(/\/employees\?.*page=2/, { timeout: 15000 })
      await expect(page.getByText(/Showing 11–15 of 15 employees/)).toBeVisible({ timeout: 15000 })
      await checkNoOverflow(page)

      // 4. Desktop-only checks: column visibility & sorting
      if (vp.width >= 1024) {
        await page.getByRole('button', { name: 'Columns' }).click()
        const managerCheckbox = page.getByLabel('Reporting Manager')
        await managerCheckbox.check()
        await expect(page.getByRole('columnheader', { name: 'Reporting Manager' })).toBeVisible()
        await page.keyboard.press('Escape')

        await page.getByRole('button', { name: 'Employee ID' }).click()
        await expect(page.url()).toContain('sortDir=desc')
      } else {
        // Mobile cards visible
        await expect(page.locator('article').first()).toBeVisible()
      }

      // 5. Open Advanced Filters + Independent Manager Search
      await page.getByRole('button', { name: /^Filters/ }).click()
      await page.locator('#dir-filter-manager').click()
      await page.getByLabel('Search reporting managers').fill(mgrCode)
      await page.getByRole('option', { name: new RegExp(mgrCode) }).click()
      await expect(page.getByText(/Showing 1–10 of 14 employees|Showing 1–14 of 14 employees/)).toBeVisible({
        timeout: 15000,
      })

      // 6. Excel Export for SUPER_ADMIN
      const downloadPromise = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export Excel' }).click()
      const download = await downloadPromise
      expect(download.suggestedFilename()).toMatch(/^employees-directory-\d{4}-\d{2}-\d{2}\.xlsx$/)
      const stream = await download.createReadStream()
      const chunks: Buffer[] = []
      if (stream) {
        for await (const chunk of stream) chunks.push(Buffer.from(chunk))
      }
      const xlsxBuf = Buffer.concat(chunks)
      const sheetXml = extractSheetXmlFromXlsx(xlsxBuf)
      expect(sheetXml).toContain(firstEmpCode)

      // 7. Clear All Filters
      await page.getByRole('button', { name: 'Clear All Filters' }).click()
      await expect(searchInput).toHaveValue('')

      // 8. HR user: Export button absent and /api/employees/export returns 403
      await page.context().clearCookies()
      await login(page, hrEmail, TEST_PW)
      await page.goto('/employees', { waitUntil: 'networkidle' })
      await expect(page.getByRole('button', { name: 'Export Excel' })).toHaveCount(0)
      const hrExportRes = await page.request.get('/api/employees/export')
      expect(hrExportRes.status()).toBe(403)
      await checkNoOverflow(page)

      expect(consoleErrors).toEqual([])
      expect(pageErrors).toEqual([])
    })
  }
})
