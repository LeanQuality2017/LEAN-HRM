import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'
import { hashPassword } from '../src/lib/password'

const VIEWPORTS = [
  { name: '1440px', width: 1440, height: 900 },
  { name: '390px', width: 390, height: 844 },
] as const

const TEST_PW = 'UniHR@2026'

async function login(page: Page, email: string, password: string) {
  await page.goto('/api/auth/clear-session', { waitUntil: 'networkidle' })
  await page.context().clearCookies()
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').waitFor({ state: 'visible', timeout: 30000 })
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

test.describe('L01.1 Leave & Holiday Corrections Browser E2E (1440px & 390px)', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `l011b_${Date.now().toString().slice(-6)}`
  const createdCompanyIds: string[] = []
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []

  let compId = ''
  let saEmail = ''
  let empEmail = ''
  let empId = ''
  let clId = ''
  let clName = ''

  test.beforeAll(async () => {
    const comp = await prisma.company.create({
      data: { name: `L011 Browser ${suffix}`, code: `LB_${suffix}`, weeklyOffDays: [0] },
    })
    compId = comp.id
    createdCompanyIds.push(compId)

    const pwHash = hashPassword(TEST_PW)
    saEmail = `sa_${suffix}@test.local`
    const sa = await prisma.user.create({
      data: {
        email: saEmail,
        name: 'SA L011 Browser',
        passwordHash: pwHash,
        role: 'SUPER_ADMIN',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(sa.id)

    empEmail = `emp_${suffix}@test.local`
    const empUser = await prisma.user.create({
      data: {
        email: empEmail,
        name: 'Emp L011 Browser',
        passwordHash: pwHash,
        role: 'EMPLOYEE',
        isActive: true,
        mustChangePassword: false,
      },
    })
    createdUserIds.push(empUser.id)

    const emp = await prisma.employee.create({
      data: {
        userId: empUser.id,
        employeeCode: `ELB-${suffix}`,
        designation: 'Analyst',
        status: 'ACTIVE',
        assignments: { create: { companyId: compId, isPrimary: true, isActive: true } },
      },
    })
    empId = emp.id
    createdEmployeeIds.push(empId)

    clName = `CL ${suffix}`
    const cl = await prisma.leaveType.create({
      data: { companyId: compId, name: clName, daysPerYear: 15, isUnpaid: false },
    })
    clId = cl.id

    await prisma.leaveBalance.create({
      data: { employeeId: empId, leaveTypeId: clId, year: 2027, credited: 15 },
    })

    // Configure Saturday 2027-04-03 as HOLIDAY for cross-request sandwich test
    await prisma.calendarOverride.create({
      data: { companyId: compId, date: new Date('2027-04-03T00:00:00Z'), type: 'HOLIDAY' },
    })
  })

  test.afterAll(async () => {
    await prisma.attendance.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.calendarOverride.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.holiday.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.leaveType.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.userCompanyScope.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    await prisma.$disconnect()
  })

  for (const vp of VIEWPORTS) {
    test(`verifies leave-type settings, sandwich preview, drift approval confirmation & permission denial at ${vp.name}`, async ({
      page,
    }) => {
      test.setTimeout(120_000)
      const consoleErrors: string[] = []
      const pageErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })
      page.on('pageerror', (err) => pageErrors.push(err.message))

      await page.setViewportSize({ width: vp.width, height: vp.height })

      // 1. SUPER_ADMIN configures Leave Types & Mixed Leave Sandwich Policy on /settings/leave-types
      await login(page, saEmail, TEST_PW)
      await page.goto('/settings/leave-types', { waitUntil: 'networkidle' })
      await checkNoOverflow(page)

      await page.locator('#lt-company-select').click()
      await page.getByRole('option', { name: new RegExp(`LB_${suffix}`) }).click()

      // Configure Mixed Leave Sandwich Policy -> LOP (1440px) or EXEMPT (390px)
      const targetPolicyLabel =
        vp.name === '1440px'
          ? 'Treat Sandwich Days as LOP'
          : 'Exempt Mixed Leave Types from Sandwich'
      await page.getByLabel('Mixed leave sandwich policy').click()
      await page.getByRole('option', { name: targetPolicyLabel }).click()
      await expect(page.getByText('Mixed leave sandwich policy updated').first()).toBeVisible({
        timeout: 10000,
      })

      // Create & deactivate a leave type
      const customLtName = `Study ${suffix}-${vp.name}`
      await page.getByRole('button', { name: 'Add Leave Type' }).click()
      await page.locator('#create-lt-name').fill(customLtName)
      await page.locator('#create-lt-days').fill('5')
      await page.getByRole('button', { name: 'Create' }).click()
      await expect(page.getByText(customLtName)).toBeVisible({ timeout: 10000 })

      const ltRow = page.locator('tr', { hasText: customLtName })
      await ltRow.getByRole('button', { name: 'Deactivate' }).click()
      await expect(ltRow.getByRole('button', { name: 'Activate' })).toBeVisible({ timeout: 10000 })

      // 2. Check /calendar loads cleanly at viewport
      await page.goto('/calendar', { waitUntil: 'networkidle' })
      await checkNoOverflow(page)

      // 3. Employee denied /settings/leave-types, submits Friday + Monday leaves for cross-request sandwich
      await login(page, empEmail, TEST_PW)
      await page.goto('/settings/leave-types', { waitUntil: 'networkidle' })
      expect(page.url()).not.toContain('/settings/leave-types')

      const friDate = vp.name === '1440px' ? '2027-04-02' : '2027-04-09'
      const monDate = vp.name === '1440px' ? '2027-04-05' : '2027-04-12'

      // Pre-configure Saturday for 390px run so both viewports have clean Saturday setup
      if (vp.name === '390px') {
        await prisma.calendarOverride.upsert({
          where: { companyId_date: { companyId: compId, date: new Date('2027-04-10T00:00:00Z') } },
          update: { type: 'HOLIDAY' },
          create: { companyId: compId, date: new Date('2027-04-10T00:00:00Z'), type: 'HOLIDAY' },
        })
      }

      // Apply Friday via UI
      await page.goto('/leaves', { waitUntil: 'networkidle' })
      await checkNoOverflow(page)
      await page.getByRole('button', { name: 'Apply Leave' }).click()
      await page.getByLabel('Leave Type').click()
      await page.getByRole('option', { name: new RegExp(clName) }).click()
      await page.locator('#apply-leave-from').fill(friDate)
      await page.locator('#apply-leave-to').fill(friDate)
      await expect(page.getByTestId('leave-preview-total')).toHaveText('1.00 day(s)', {
        timeout: 10000,
      })
      await page.locator('#apply-leave-reason').fill(`Fri ${vp.name}`)
      await page.getByRole('button', { name: 'Submit Application' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })

      // Apply Monday via UI -> sees Friday PENDING -> preview shows 3.00 day(s) cross-request sandwich!
      await page.getByRole('button', { name: 'Apply Leave' }).click()
      await page.getByLabel('Leave Type').click()
      await page.getByRole('option', { name: new RegExp(clName) }).click()
      await page.locator('#apply-leave-from').fill(monDate)
      await page.locator('#apply-leave-to').fill(monDate)
      await expect(page.getByTestId('leave-preview-total')).toHaveText('3.00 day(s)', {
        timeout: 10000,
      })
      await page.locator('#apply-leave-reason').fill(`Mon ${vp.name}`)
      await page.getByRole('button', { name: 'Submit Application' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })

      // 4. Super Admin approves Monday FIRST -> triggers Revised Deduction Confirmation Dialog (3.00 -> 1.00)
      await login(page, saEmail, TEST_PW)
      await page.goto('/leaves/approvals', { waitUntil: 'networkidle' })
      await checkNoOverflow(page)

      const monRow = page.locator('tr', { hasText: `Mon ${vp.name}` })
      await monRow.getByRole('button', { name: 'Approve' }).click()
      await expect(page.getByText('Confirm Revised Leave Deduction')).toBeVisible({
        timeout: 10000,
      })
      await expect(page.getByText('Original Submission')).toBeVisible()
      await expect(page.getByText('Revised (Approval-Time)')).toBeVisible()
      await page.getByRole('button', { name: 'Confirm & Approve' }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10000 })

      // Clean up this viewport's leaves so next viewport has clean state
      await prisma.leaveRequest.deleteMany({ where: { employeeId: empId } })
      await prisma.leaveBalance.updateMany({
        where: { employeeId: empId, leaveTypeId: clId, year: 2027 },
        data: { used: 0 },
      })

      expect(
        consoleErrors.filter((e) => !e.includes('409 (Conflict)'))
      ).toEqual([])
      expect(pageErrors).toEqual([])
    })
  }
})
