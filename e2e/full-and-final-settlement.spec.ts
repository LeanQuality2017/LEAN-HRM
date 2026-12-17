import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'

const ROLE_PASSWORD = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'

function getTestRunnerDb(): PrismaClient {
  if (!process.env.DATABASE_URL) {
    const envPath = path.resolve(process.cwd(), '.env')
    if (fs.existsSync(envPath)) {
      const line = fs
        .readFileSync(envPath, 'utf8')
        .split(/\r?\n/)
        .find((l) => l.startsWith('DATABASE_URL='))
      if (line) {
        process.env.DATABASE_URL = line.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '')
      }
    }
  }
  return new PrismaClient()
}

async function assertNoHorizontalOverflow(page: Page) {
  await page.setViewportSize({ width: 390, height: 780 })
  const ok = await page.evaluate(
    () =>
      document.documentElement.scrollWidth <= window.innerWidth &&
      document.body.scrollWidth <= window.innerWidth
  )
  expect(ok).toBe(true)
}

test.describe('Full and Final Settlement (E2E)', () => {
  test.describe('Access denial for non-HR/non-Super-Admin roles', () => {
    for (const [label, storageState] of [
      ['COMPANY_ADMIN', '.playwright/auth/cadmin.json'],
      ['MANAGER', '.playwright/auth/manager.json'],
      ['EMPLOYEE', '.playwright/auth/employee.json'],
    ] as const) {
      test(`${label} cannot access /payroll/settlement UI or API`, async ({ browser }) => {
        const context = await browser.newContext({ storageState })
        const page = await context.newPage()
        try {
          await page.goto('/payroll/settlement', { waitUntil: 'networkidle' })
          await expect(page).not.toHaveURL(/\/payroll\/settlement/)

          const apiRes = await page.request.get('/api/payroll/settlement')
          expect(apiRes.status()).toBe(403)
        } finally {
          await context.close()
        }
      })
    }
  })

  test.describe.serial('HR preparation, hidden amounts, Super Admin review, approval, payment & 390px layout', () => {
    const unique = Date.now()
    const employeeCode = `E2EFF${unique.toString().slice(-6)}`
    const employeeName = `E2E Settlement ${unique}`
    const employeeEmail = `e2e.ff.${unique}@unihr.test`
    const exitDate = '2027-01-15'
    let caseId = ''
    let createdEmployeeId = ''

    test.afterAll(async () => {
      const prisma = getTestRunnerDb()
      try {
        if (caseId) {
          await prisma.fullAndFinalLineItem.deleteMany({ where: { caseId } })
          await prisma.fullAndFinalCase.deleteMany({ where: { id: caseId } })
        }
        if (createdEmployeeId) {
          await prisma.statutoryProfile.deleteMany({ where: { employeeId: createdEmployeeId } })
          await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: createdEmployeeId } })
          const emp = await prisma.employee.findUnique({
            where: { id: createdEmployeeId },
            select: { userId: true },
          })
          await prisma.employee.deleteMany({ where: { id: createdEmployeeId } })
          if (emp?.userId) {
            await prisma.auditLog.deleteMany({ where: { userId: emp.userId } })
            await prisma.user.deleteMany({ where: { id: emp.userId } })
          }
        }
      } finally {
        await prisma.$disconnect()
      }
    })

    test('1. SUPER_ADMIN creates a fresh LQS employee for settlement', async ({ browser }) => {
      const context = await browser.newContext({ storageState: '.playwright/auth/superadmin.json' })
      const page = await context.newPage()
      try {
        const compRes = await page.request.get('/api/companies')
        expect(compRes.status()).toBe(200)
        const compJson = (await compRes.json()) as {
          data: Array<{ id: string; code: string }>
        }
        const lqs = compJson.data.find((c) => c.code === 'LQS')
        expect(lqs).toBeTruthy()

        const empRes = await page.request.post('/api/employees', {
          data: {
            name: employeeName,
            email: employeeEmail,
            companyId: lqs!.id,
            employeeCode,
            designation: 'Analyst',
            baseSalary: '45000.00',
            joinedAt: '2025-01-01',
          },
        })
        expect(empRes.status()).toBe(201)
        const empJson = (await empRes.json()) as { data: { employeeId: string } }
        createdEmployeeId = empJson.data.employeeId
        expect(createdEmployeeId).toBeTruthy()

        const prisma = getTestRunnerDb()
        try {
          await prisma.statutoryProfile.create({
            data: { employeeId: createdEmployeeId, tdsRegime: 'NEW' },
          })
        } finally {
          await prisma.$disconnect()
        }
      } finally {
        await context.close()
      }
    })

    test('2. HR creates case in scope, sees no amounts in UI or API, and passes 390px layout', async ({ browser }) => {
      const context = await browser.newContext({ storageState: '.playwright/auth/hr-primary.json' })
      const page = await context.newPage()
      try {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/payroll/settlement', { waitUntil: 'networkidle' })
        await expect(page.getByRole('heading', { level: 1, name: 'Full & Final Settlement' })).toBeVisible()
        await expect(page.getByRole('columnheader', { name: 'Net payable' })).toHaveCount(0)
        await expect(page.locator('main')).not.toContainText('₹')

        await assertNoHorizontalOverflow(page)
        await page.setViewportSize({ width: 1280, height: 800 })

        await page.getByRole('button', { name: /New settlement case/i }).click()
        const dialog = page.getByRole('dialog', { name: 'Create full and final case' })
        await expect(dialog).toBeVisible()

        await dialog.getByLabel('Employee *').selectOption({ label: `${employeeCode} · ${employeeName}` })
        await dialog.getByLabel('Last working date *').fill(exitDate)
        await dialog.getByRole('button', { name: 'Create case' }).click()

        await page.waitForURL(/\/payroll\/settlement\/[^/]+$/, { timeout: 15_000 })
        caseId = page.url().split('/').pop() || ''
        expect(caseId).toBeTruthy()

        await expect(page.getByRole('heading', { level: 1 })).toContainText(employeeName)
        await expect(page.locator('main')).not.toContainText('₹')
        await expect(page.locator('main')).not.toContainText('45,000')
        await expect(page.locator('main')).not.toContainText('45000')

        // Direct API check for HR: no monetary fields, 403 on financial actions
        const detailRes = await page.request.get(`/api/payroll/settlement/${caseId}`)
        expect(detailRes.status()).toBe(200)
        const detailJson = (await detailRes.json()) as { data: Record<string, unknown> }
        expect(detailJson.data).not.toHaveProperty('finalNet')
        expect(detailJson.data).not.toHaveProperty('netPayable')
        expect(detailJson.data).not.toHaveProperty('lineItems')

        const computeRes = await page.request.post(`/api/payroll/settlement/${caseId}/compute-salary`)
        expect(computeRes.status()).toBe(403)

        await assertNoHorizontalOverflow(page)
      } finally {
        await context.close()
      }
    })

    test('3. SUPER_ADMIN computes salary and adds manual component', async ({ browser }) => {
      const context = await browser.newContext({ storageState: '.playwright/auth/superadmin.json' })
      const page = await context.newPage()
      try {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto(`/payroll/settlement/${caseId}`, { waitUntil: 'networkidle' })

        await page.getByRole('button', { name: 'Compute final salary' }).click()
        await expect(page.getByText('Final salary computed').first()).toBeVisible({ timeout: 15_000 })
        await expect(page.locator('main')).toContainText('₹')

        await page.getByRole('button', { name: 'Add component' }).click()
        const addDialog = page.getByRole('dialog', { name: 'Add manual settlement component' })
        await expect(addDialog).toBeVisible()
        await addDialog.getByLabel('Component category *').selectOption('LEAVE_ENCASHMENT')
        await addDialog.getByLabel('Component label *').fill('Unused earned leave')
        await addDialog.getByLabel('Amount (₹) *').fill('1500.50')
        await addDialog.getByLabel(/Reason \*/).fill('Approved unused leave encashment')
        await addDialog.getByRole('button', { name: 'Add component' }).click()
        await expect(addDialog).toHaveCount(0, { timeout: 15_000 })

        await expect(page.locator('main')).toContainText('1,500.50')
        await assertNoHorizontalOverflow(page)
      } finally {
        await context.close()
      }
    })

    test('4. HR still sees zero amounts after computation/manual entry and marks case prepared', async ({ browser }) => {
      const context = await browser.newContext({ storageState: '.playwright/auth/hr-primary.json' })
      const page = await context.newPage()
      try {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto(`/payroll/settlement/${caseId}`, { waitUntil: 'networkidle' })

        await expect(page.locator('main')).not.toContainText('₹')
        await expect(page.locator('main')).not.toContainText('1,500.50')
        await expect(page.locator('main')).not.toContainText('1500.50')

        const detailRes = await page.request.get(`/api/payroll/settlement/${caseId}`)
        expect(detailRes.status()).toBe(200)
        const text = await detailRes.text()
        expect(text).not.toContain('1500.50')
        expect(text).not.toContain('finalNet')
        expect(text).not.toContain('netPayable')

        await page.getByRole('button', { name: 'Mark as prepared' }).click()
        await expect(page.getByText('Case prepared').first()).toBeVisible({ timeout: 15_000 })
      } finally {
        await context.close()
      }
    })

    test('5. SUPER_ADMIN approves, records payment with step-up, opens statement, and passes 390px', async ({ browser }) => {
      test.setTimeout(60_000)
      const context = await browser.newContext({ storageState: '.playwright/auth/superadmin.json' })
      const page = await context.newPage()
      try {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto(`/payroll/settlement/${caseId}`, { waitUntil: 'networkidle' })

        await page.getByRole('button', { name: 'Approve settlement' }).click()
        const approveDialog = page.getByRole('dialog', { name: 'Approve settlement' })
        await expect(approveDialog).toBeVisible()
        await approveDialog.getByRole('button', { name: 'Confirm approval' }).click()
        await expect(approveDialog).toHaveCount(0, { timeout: 15_000 })
        await expect(page.getByText('Settlement approved').first()).toBeVisible({ timeout: 15_000 })

        await page.getByRole('button', { name: 'Record external payment' }).click()
        const paidDialog = page.getByRole('dialog', { name: 'Record external payment' })
        await expect(paidDialog).toBeVisible()
        await paidDialog.getByLabel('Password *').fill(ROLE_PASSWORD)
        await paidDialog.getByLabel(/Payment reference or note/).fill('NEFT E2E 001')
        await paidDialog.getByRole('button', { name: 'Confirm paid' }).click()
        await expect(paidDialog).toHaveCount(0, { timeout: 15_000 })
        await expect(page.getByText('Settlement marked paid').first()).toBeVisible({ timeout: 15_000 })

        await page.getByRole('button', { name: 'View statement' }).click()
        const stmtDialog = page.getByRole('dialog', { name: 'Full and final statement' })
        await expect(stmtDialog).toBeVisible()
        await expect(stmtDialog).toContainText('Net payable')
        await expect(stmtDialog).toContainText('₹')
        await stmtDialog.getByRole('button', { name: 'Close' }).first().click()

        // Verify statement API loads cleanly (HTTP 200) for inline and download
        const stmtRes = await page.request.get(`/api/payroll/settlement/${caseId}/statement`)
        expect(stmtRes.status()).toBe(200)
        expect(stmtRes.headers()['content-disposition']).toContain('inline')

        const downloadRes = await page.request.get(`/api/payroll/settlement/${caseId}/statement?download=1`)
        expect(downloadRes.status()).toBe(200)
        expect(downloadRes.headers()['content-disposition']).toContain('attachment')

        // Statements are manually delivered; employee role has no self-service statement access
        const empContext = await browser.newContext({ storageState: '.playwright/auth/employee.json' })
        try {
          const empPage = await empContext.newPage()
          const empStmtRes = await empPage.request.get(`/api/payroll/settlement/${caseId}/statement`)
          expect(empStmtRes.status()).toBe(403)
        } finally {
          await empContext.close()
        }

        await assertNoHorizontalOverflow(page)
      } finally {
        await context.close()
      }
    })
  })
})
