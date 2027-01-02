import { test, expect, type Page } from '@playwright/test'
import { Prisma, PrismaClient } from '@prisma/client'
import { createIsolatedRoleContext } from './role-auth'
import { resolveAndEnforceTestDbEnv } from './test-env'

function getTestRunnerDb(): PrismaClient {
  const testDb = resolveAndEnforceTestDbEnv()
  return new PrismaClient({ datasourceUrl: testDb.url })
}

async function assertNoHorizontalOverflow(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  const ok = await page.evaluate(
    () =>
      document.documentElement.scrollWidth <= window.innerWidth &&
      document.body.scrollWidth <= window.innerWidth
  )
  expect(ok).toBe(true)
}

test.describe('OPT-04B.2: Settlement New Case Dialog company-specific exit dates', () => {
  const unique = Date.now().toString().slice(-6)
  const sharedCode = `O4B2S${unique}`
  const sharedName = `OPT04B2 Shared ${unique}`
  const sharedEmail = `o4b2.shared.${unique}@unihr.test`

  const exitedCode = `O4B2X${unique}`
  const exitedName = `OPT04B2 Exited ${unique}`
  const exitedEmail = `o4b2.exited.${unique}@unihr.test`

  const mobileCode = `O4B2M${unique}`
  const mobileName = `OPT04B2 Mobile ${unique}`
  const mobileEmail = `o4b2.mobile.${unique}@unihr.test`

  const conflictCode = `O4B2C${unique}`
  const conflictName = `OPT04B2 Conflict ${unique}`
  const conflictEmail = `o4b2.conflict.${unique}@unihr.test`

  let lqsId = ''
  let lkeId = ''
  let ybwId = ''
  let saUserId = ''
  let sharedUserId = ''
  let sharedEmpId = ''
  let exitedUserId = ''
  let exitedEmpId = ''
  let mobileUserId = ''
  let mobileEmpId = ''
  let conflictUserId = ''
  let conflictEmpId = ''

  test.beforeAll(async () => {
    const prisma = getTestRunnerDb()
    try {
      const companies = await prisma.company.findMany({
        where: { code: { in: ['LQS', 'LKE', 'YBW'] } },
        select: { id: true, code: true },
      })
      lqsId = companies.find((c) => c.code === 'LQS')!.id
      lkeId = companies.find((c) => c.code === 'LKE')!.id
      ybwId = companies.find((c) => c.code === 'YBW')!.id

      const sa = await prisma.user.findFirstOrThrow({
        where: { role: 'SUPER_ADMIN', isActive: true },
        select: { id: true },
      })
      saUserId = sa.id

      const sharedUser = await prisma.user.create({
        data: {
          email: sharedEmail,
          name: sharedName,
          role: 'EMPLOYEE',
          passwordHash: '',
          isActive: true,
        },
      })
      sharedUserId = sharedUser.id
      const sharedEmp = await prisma.employee.create({
        data: {
          userId: sharedUserId,
          employeeCode: sharedCode,
          status: 'ACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          // Intentionally set global exitDate to verify YBW active un-ended stays editable
          exitDate: new Date('2026-10-25T00:00:00.000Z'),
          baseSalary: new Prisma.Decimal('40000.00'),
        },
      })
      sharedEmpId = sharedEmp.id
      await prisma.employeeCompanyAssignment.createMany({
        data: [
          {
            employeeId: sharedEmpId,
            companyId: lqsId,
            isPrimary: true,
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-09-15T00:00:00.000Z'),
          },
          {
            employeeId: sharedEmpId,
            companyId: lkeId,
            isPrimary: false,
            isActive: true,
            joinedAt: new Date('2025-03-01T00:00:00.000Z'),
            endedAt: new Date('2026-10-25T00:00:00.000Z'),
          },
          {
            employeeId: sharedEmpId,
            companyId: ybwId,
            isPrimary: false,
            isActive: true,
            joinedAt: new Date('2026-02-01T00:00:00.000Z'),
            endedAt: null,
          },
        ],
      })

      const exitedUser = await prisma.user.create({
        data: {
          email: exitedEmail,
          name: exitedName,
          role: 'EMPLOYEE',
          passwordHash: '',
          isActive: true,
        },
      })
      exitedUserId = exitedUser.id
      const exitedEmp = await prisma.employee.create({
        data: {
          userId: exitedUserId,
          employeeCode: exitedCode,
          status: 'INACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          exitDate: new Date('2026-10-25T00:00:00.000Z'),
          baseSalary: new Prisma.Decimal('45000.00'),
        },
      })
      exitedEmpId = exitedEmp.id
      await prisma.employeeCompanyAssignment.createMany({
        data: [
          {
            employeeId: exitedEmpId,
            companyId: lqsId,
            isPrimary: true,
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-09-15T00:00:00.000Z'),
          },
          {
            employeeId: exitedEmpId,
            companyId: lkeId,
            isPrimary: false,
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-10-25T00:00:00.000Z'),
          },
        ],
      })
      await prisma.employeeExitRecord.createMany({
        data: [
          {
            employeeId: exitedEmpId,
            exitType: 'RESIGNATION',
            status: 'COMPLETED',
            companyIds: [lqsId],
            effectiveDate: new Date('2026-09-15T00:00:00.000Z'),
            actualLastWorkingDate: new Date('2026-09-15T00:00:00.000Z'),
            createdById: saUserId,
            reason: 'Synthetic OPT-04B.2 LQS exit',
          },
          {
            employeeId: exitedEmpId,
            exitType: 'RESIGNATION',
            status: 'COMPLETED',
            companyIds: [lkeId],
            effectiveDate: new Date('2026-10-25T00:00:00.000Z'),
            actualLastWorkingDate: new Date('2026-10-25T00:00:00.000Z'),
            createdById: saUserId,
            reason: 'Synthetic OPT-04B.2 LKE exit',
          },
        ],
      })

      const mobileUser = await prisma.user.create({
        data: {
          email: mobileEmail,
          name: mobileName,
          role: 'EMPLOYEE',
          passwordHash: '',
          isActive: true,
        },
      })
      mobileUserId = mobileUser.id
      const mobileEmp = await prisma.employee.create({
        data: {
          userId: mobileUserId,
          employeeCode: mobileCode,
          status: 'ACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          exitDate: new Date('2026-10-25T00:00:00.000Z'),
          baseSalary: new Prisma.Decimal('40000.00'),
        },
      })
      mobileEmpId = mobileEmp.id
      await prisma.employeeCompanyAssignment.createMany({
        data: [
          {
            employeeId: mobileEmpId,
            companyId: lqsId,
            isPrimary: true,
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-09-15T00:00:00.000Z'),
          },
          {
            employeeId: mobileEmpId,
            companyId: lkeId,
            isPrimary: false,
            isActive: true,
            joinedAt: new Date('2025-03-01T00:00:00.000Z'),
            endedAt: new Date('2026-10-25T00:00:00.000Z'),
          },
          {
            employeeId: mobileEmpId,
            companyId: ybwId,
            isPrimary: false,
            isActive: true,
            joinedAt: new Date('2026-02-01T00:00:00.000Z'),
            endedAt: null,
          },
        ],
      })

      const conflictUser = await prisma.user.create({
        data: {
          email: conflictEmail,
          name: conflictName,
          role: 'EMPLOYEE',
          passwordHash: '',
          isActive: true,
        },
      })
      conflictUserId = conflictUser.id
      const conflictEmp = await prisma.employee.create({
        data: {
          userId: conflictUserId,
          employeeCode: conflictCode,
          status: 'ACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          // Unexplained global exitDate matching no ended assignment
          exitDate: new Date('2026-12-01T00:00:00.000Z'),
          baseSalary: new Prisma.Decimal('40000.00'),
        },
      })
      conflictEmpId = conflictEmp.id
      await prisma.employeeCompanyAssignment.createMany({
        data: [
          {
            employeeId: conflictEmpId,
            companyId: lqsId,
            isPrimary: true,
            isActive: false,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
            endedAt: new Date('2026-09-15T00:00:00.000Z'),
          },
          {
            employeeId: conflictEmpId,
            companyId: ybwId,
            isPrimary: false,
            isActive: true,
            joinedAt: new Date('2026-02-01T00:00:00.000Z'),
            endedAt: null,
          },
        ],
      })
    } finally {
      await prisma.$disconnect()
    }
  })

  test.afterAll(async () => {
    const prisma = getTestRunnerDb()
    try {
      const empIds = [sharedEmpId, exitedEmpId, mobileEmpId, conflictEmpId].filter(Boolean)
      const userIds = [sharedUserId, exitedUserId, mobileUserId, conflictUserId].filter(Boolean)
      if (empIds.length > 0) {
        await prisma.fullAndFinalLineItem.deleteMany({
          where: { case: { employeeId: { in: empIds } } },
        })
        await prisma.fullAndFinalCase.deleteMany({ where: { employeeId: { in: empIds } } })
        await prisma.employeeExitRecord.deleteMany({ where: { employeeId: { in: empIds } } })
        await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: empIds } } })
        await prisma.employee.deleteMany({ where: { id: { in: empIds } } })
      }
      if (userIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { entityId: { in: [...empIds, ...userIds] } } })
        await prisma.user.deleteMany({ where: { id: { in: userIds } } })
      }
    } finally {
      await prisma.$disconnect()
    }
  })

  test('switches cleanly across 3 companies, creates historical settlement after full exit, rejects duplicate, and fits 1440px & 390px', async ({ browser }) => {
    const context = await createIsolatedRoleContext(browser, 'superadmin')
    const page = await context.newPage()
    try {
      await assertNoHorizontalOverflow(page, 1440, 900)
      await page.goto('/payroll/settlement', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Full & Final Settlement' })).toBeVisible()

      await page.getByRole('button', { name: /New settlement case/i }).first().click()
      const dialog = page.getByRole('dialog', { name: 'Create full and final case' })
      await expect(dialog).toBeVisible()

      const companySelect = dialog.getByLabel('Company *')
      const employeeSelect = dialog.getByLabel('Employee *')
      const exitDateInput = dialog.getByLabel('Last working date *')

      // LQS: locked to 2026-09-15
      await companySelect.selectOption(lqsId)
      await employeeSelect.selectOption(sharedEmpId)
      await expect(exitDateInput).toHaveValue('2026-09-15')
      await expect(exitDateInput).toHaveAttribute('readonly', '')
      await expect(dialog).toContainText('2026-09-15 for LQS, locked.')

      // Switch to LKE: stale employee & date reset first, then LKE locks to 2026-10-25
      await companySelect.selectOption(lkeId)
      await expect(employeeSelect).toHaveValue('')
      await expect(exitDateInput).toHaveValue('')
      await employeeSelect.selectOption(sharedEmpId)
      await expect(exitDateInput).toHaveValue('2026-10-25')
      await expect(exitDateInput).toHaveAttribute('readonly', '')
      await expect(dialog).toContainText('2026-10-25 for LKE, locked.')

      // Switch to YBW: un-ended active assignment MUST remain editable despite global exitDate
      await companySelect.selectOption(ybwId)
      await expect(employeeSelect).toHaveValue('')
      await expect(exitDateInput).toHaveValue('')
      await employeeSelect.selectOption(sharedEmpId)
      await expect(exitDateInput).toHaveValue('')
      await expect(exitDateInput).not.toHaveAttribute('readonly', '')
      // Per-company joinedAt validation for YBW (joined 2026-02-01)
      await exitDateInput.fill('2026-01-15')
      await dialog.getByRole('button', { name: 'Create case' }).click()
      await expect(dialog.getByRole('alert')).toContainText('joining date for this company')

      // Mobile 390px viewport overflow check with dialog open
      await assertNoHorizontalOverflow(page, 390, 844)
      await expect(dialog).toBeVisible()

      // Switch back to 1440px and create historical LQS settlement for fully exited employee
      await page.setViewportSize({ width: 1440, height: 900 })
      await companySelect.selectOption(lqsId)
      await employeeSelect.selectOption(exitedEmpId)
      await expect(exitDateInput).toHaveValue('2026-09-15')
      await expect(exitDateInput).toHaveAttribute('readonly', '')
      await dialog.getByRole('button', { name: 'Create case' }).click()
      await page.waitForURL(/\/payroll\/settlement\/[^/]+$/, { timeout: 15_000 })

      // Duplicate historical LQS settlement returns 409 error cleanly in dialog
      await page.goto('/payroll/settlement', { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: /New settlement case/i }).first().click()
      const dialog2 = page.getByRole('dialog', { name: 'Create full and final case' })
      await dialog2.getByLabel('Company *').selectOption(lqsId)
      await dialog2.getByLabel('Employee *').selectOption(exitedEmpId)
      await dialog2.getByRole('button', { name: 'Create case' }).click()
      await expect(dialog2.getByRole('alert')).toContainText(/already exists/i)

      // Actual 1440px submission: YBW 2026-11-10 when LQS ended 09-15, LKE ended 10-25, global exitDate 10-25
      await dialog2.getByLabel('Company *').selectOption(ybwId)
      await dialog2.getByLabel('Employee *').selectOption(sharedEmpId)
      await dialog2.getByLabel('Last working date *').fill('2026-11-10')
      const [desktopResp] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/payroll/settlement') && res.request().method() === 'POST'),
        dialog2.getByRole('button', { name: 'Create case' }).click(),
      ])
      expect(desktopResp.status()).toBe(201)
      await page.waitForURL(/\/payroll\/settlement\/[^/]+$/, { timeout: 15_000 })

      // Actual 390px submission: mobile viewport creates YBW 2026-11-10 settlement and verifies contradictory date blocked
      await page.goto('/payroll/settlement', { waitUntil: 'networkidle' })
      await assertNoHorizontalOverflow(page, 390, 844)
      await page.getByRole('button', { name: /New settlement case/i }).first().click()
      const dialog3 = page.getByRole('dialog', { name: 'Create full and final case' })
      await dialog3.getByLabel('Company *').selectOption(ybwId)
      await dialog3.getByLabel('Employee *').selectOption(conflictEmpId)
      await expect(dialog3.getByLabel('Last working date *')).toBeDisabled()
      await expect(dialog3.getByRole('button', { name: 'Create case' })).toBeDisabled()
      await expect(dialog3.getByRole('alert')).toContainText('2026-12-01')

      await dialog3.getByLabel('Employee *').selectOption(mobileEmpId)
      await dialog3.getByLabel('Last working date *').fill('2026-11-10')
      const [mobileResp] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/payroll/settlement') && res.request().method() === 'POST'),
        dialog3.getByRole('button', { name: 'Create case' }).click(),
      ])
      expect(mobileResp.status()).toBe(201)
      await page.waitForURL(/\/payroll\/settlement\/[^/]+$/, { timeout: 15_000 })

      // Assert persisted database state for both 1440px and 390px submissions
      const prisma = getTestRunnerDb()
      try {
        for (const empId of [sharedEmpId, mobileEmpId]) {
          const emp = await prisma.employee.findUniqueOrThrow({
            where: { id: empId },
            include: { assignments: true, user: { select: { isActive: true } } },
          })
          expect(emp.assignments.find((a) => a.companyId === lqsId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-09-15')
          expect(emp.assignments.find((a) => a.companyId === lkeId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-10-25')
          expect(emp.assignments.find((a) => a.companyId === ybwId)?.endedAt?.toISOString().slice(0, 10)).toBe('2026-11-10')
          expect(emp.exitDate?.toISOString().slice(0, 10)).toBe('2026-10-25')
          expect(emp.status).toBe('ACTIVE')
          expect(emp.user.isActive).toBe(true)
        }
        expect(await prisma.fullAndFinalCase.count({ where: { employeeId: conflictEmpId } })).toBe(0)
      } finally {
        await prisma.$disconnect()
      }
    } finally {
      await context.close()
    }
  })

  test('scoped HR sees only authorized company and historical company exit date without cross-company access', async ({ browser }) => {
    const context = await createIsolatedRoleContext(browser, 'hr-primary')
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/payroll/settlement', { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: /New settlement case/i }).first().click()
      const dialog = page.getByRole('dialog', { name: 'Create full and final case' })
      await expect(dialog).toBeVisible()

      const options = await dialog.getByLabel('Company *').locator('option').allTextContents()
      expect(options.some((text) => text.startsWith('LQS'))).toBe(true)
      expect(options.some((text) => text.startsWith('LKE'))).toBe(false)
      expect(options.some((text) => text.startsWith('YBW'))).toBe(false)

      await dialog.getByLabel('Employee *').selectOption(exitedEmpId)
      await expect(dialog.getByLabel('Last working date *')).toHaveValue('2026-09-15')
      await assertNoHorizontalOverflow(page, 390, 844)

      const unauthApi = await page.request.post('/api/payroll/settlement', {
        data: { companyId: lkeId, employeeId: exitedEmpId, exitDate: '2026-10-25' },
      })
      expect(unauthApi.status()).toBe(403)
    } finally {
      await context.close()
    }
  })
})
