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
  await page.goto('/login', { waitUntil: 'networkidle' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 })
}

test.describe('E04 Education & Work History tabs (1440px & 390px)', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `e04pw_${Date.now().toString().slice(-6)}`
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []

  let companyId = ''
  let saEmail = ''
  let empEmail = ''
  let empId = ''

  test.beforeAll(async () => {
    const company = await prisma.company.findFirst({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    })
    if (!company) throw new Error('Need at least 1 active company in unihr_test')
    companyId = company.id

    const pwHash = hashPassword(TEST_PW)
    saEmail = `sa_${suffix}@test.local`
    const sa = await prisma.user.create({
      data: {
        email: saEmail,
        name: 'SA E04 Browser',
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
        name: 'Riya E04 Tester',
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
        employeeCode: `E04PW${suffix.slice(-5)}`.toUpperCase(),
        designation: 'Software Analyst',
        firstName: 'Riya',
        lastName: 'Tester',
        joinedAt: new Date('2024-06-01T00:00:00.000Z'),
        assignments: { create: { companyId, isPrimary: true, isActive: true } },
      },
    })
    empId = emp.id
    createdEmployeeIds.push(emp.id)
  })

  test.afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.employeeEducation.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeWorkExperience.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.$disconnect()
  })

  for (const vp of VIEWPORTS) {
    test(`add/edit Education and Work History with overlap calculation (${vp.name})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await login(page, saEmail, TEST_PW)

      await page.goto(`/employees/${empId}?tab=education`, { waitUntil: 'networkidle' })
      await expect(page.getByRole('tab', { name: 'Education' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Work History' })).toBeVisible()

      // Clear previous records between viewport runs
      await prisma.employeeEducation.deleteMany({ where: { employeeId: empId } })
      await prisma.employeeWorkExperience.deleteMany({ where: { employeeId: empId } })
      await prisma.employee.update({ where: { id: empId }, data: { experienceType: null } })
      await page.reload({ waitUntil: 'networkidle' })

      // Add first education record (marked highest)
      await page.getByRole('button', { name: 'Add Education' }).click()
      await page.locator('#edu-qualification').fill('B.Tech')
      await page.locator('#edu-specialization').fill('Computer Science')
      await page.locator('#edu-institution').fill('SPPU Pune')
      await page.locator('#edu-year').fill('2019')
      await page.locator('#edu-is-highest').check()
      await page.getByRole('dialog').getByRole('button', { name: 'Add Education' }).click()
      await expect(page.getByText('B.Tech')).toBeVisible()
      await expect(page.getByTestId('highest-qualification-badge')).toHaveCount(1)

      // Add second education record (marked highest -> clears first)
      await page.getByRole('button', { name: 'Add Education' }).click()
      await page.locator('#edu-qualification').fill('M.Tech')
      await page.locator('#edu-institution').fill('COEP Pune')
      await page.locator('#edu-year').fill('2021')
      await page.locator('#edu-is-highest').check()
      await page.getByRole('dialog').getByRole('button', { name: 'Add Education' }).click()
      await expect(page.getByText('M.Tech')).toBeVisible()
      await expect(page.getByTestId('highest-qualification-badge')).toHaveCount(1)

      // Edit first education record
      await page.getByRole('button', { name: 'Edit' }).nth(1).click()
      await page.locator('#edu-specialization').fill('Computer Engineering')
      await page.getByRole('dialog').getByRole('button', { name: 'Save Changes' }).click()
      await expect(page.getByText('Computer Engineering')).toBeVisible()

      // Switch to Work History tab & test overlap calculation
      await page.getByRole('tab', { name: 'Work History' }).click()
      const experiencedButton = page.getByRole('button', { name: 'Experienced', exact: true })
      await experiencedButton.click()
      await expect(experiencedButton).toHaveAttribute('aria-pressed', 'true')
      await page.getByRole('button', { name: 'Add Experience' }).click()
      await page.locator('#work-company').fill('Alpha Systems')
      await page.locator('#work-designation').fill('Software Engineer')
      await page.locator('#work-joining-date').fill('2020-01-01')
      await page.locator('#work-last-date').fill('2021-12-31')
      await page.getByRole('dialog').getByRole('button', { name: 'Add Experience' }).click()
      await expect(page.getByText('Alpha Systems')).toBeVisible()

      // Add overlapping second employer
      await page.getByRole('button', { name: 'Add Experience' }).click()
      await page.locator('#work-company').fill('Beta Tech')
      await page.locator('#work-designation').fill('Senior Engineer')
      await page.locator('#work-joining-date').fill('2021-01-01')
      await page.locator('#work-last-date').fill('2022-12-31')
      await page.getByRole('dialog').getByRole('button', { name: 'Add Experience' }).click()
      await expect(page.getByText('Beta Tech')).toBeVisible()

      // Total merged duration should be 3 years (not 4 years!)
      await expect(page.getByTestId('total-previous-experience')).toHaveText('3 years')

      // Reload verifies persistence
      await page.reload({ waitUntil: 'networkidle' })
      await page.getByRole('tab', { name: 'Work History' }).click()
      await expect(page.getByTestId('total-previous-experience')).toHaveText('3 years')

      // Check employee read-only view on /profile
      await page.context().clearCookies()
      await login(page, empEmail, TEST_PW)
      await page.goto('/profile?tab=education', { waitUntil: 'networkidle' })
      await expect(page.getByText('M.Tech')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Add Education' })).toHaveCount(0)
      await page.getByRole('tab', { name: 'Work History' }).click()
      await expect(page.getByTestId('total-previous-experience')).toHaveText('3 years')
      await expect(page.getByRole('button', { name: 'Add Experience' })).toHaveCount(0)
    })
  }
})
