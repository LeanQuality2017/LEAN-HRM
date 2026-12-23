// L01 - Leave & Holiday Management (working calendar, Saturday configuration,
// public holidays, calendar-aware leave preview and approval).
//
// Reuses the authenticated storageState from auth.setup.ts (no login loops).
// Every flow is executed at 1440px and re-checked at 390px for overflow.

import { test, expect, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'
import { hashPassword } from '../src/lib/password'

const HOLIDAY_NAME = 'L01 E2E Holiday'
const LEAVE_REASON = 'L01 E2E calendar leave'

/** Picks a Friday -> Monday range in the current leave year (Apr 1 - Mar 31). */
function pickLeaveRange(): { start: string; end: string } {
  const now = new Date()
  const leaveYear = now.getUTCMonth() + 1 >= 4 ? now.getUTCFullYear() : now.getUTCFullYear() - 1
  const yearEnd = new Date(Date.UTC(leaveYear + 1, 2, 31))
  const d = new Date(now.getTime() + 21 * 86400000)
  if (d.getTime() > yearEnd.getTime()) {
    d.setTime(yearEnd.getTime() - 14 * 86400000)
  }
  while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() + 1)
  const start = d.toISOString().slice(0, 10)
  const end = new Date(d.getTime() + 3 * 86400000).toISOString().slice(0, 10)
  return { start, end }
}

/** Returns a date key inside the current month that is not used by a holiday yet. */
function pickFreeDateInCurrentMonth(): string {
  const now = new Date()
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth() + 1
  for (let day = 1; day <= 28; day += 1) {
    const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const weekday = new Date(`${key}T00:00:00.000Z`).getUTCDay()
    if (weekday !== 0 && weekday !== 6) return key
  }
  return `${year}-${String(month).padStart(2, '0')}-15`
}

async function selectCompany(page: Page, code: string) {
  await page.locator('#calendar-company').click()
  await page.getByRole('option', { name: new RegExp(code) }).click()
  await expect(page.getByTestId('calendar-month-label')).toBeVisible()
}

async function noHorizontalOverflow(page: Page) {
  const overflowOk = await page.evaluate(
    () =>
      document.documentElement.scrollWidth <= window.innerWidth &&
      document.body.scrollWidth <= window.innerWidth,
  )
  expect(overflowOk).toBe(true)
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => {
    errors.push(error.message)
  })
  return errors
}

test.describe.configure({ mode: 'serial' })

test.describe('L01 working calendar, Saturday configuration and calendar-aware leave', () => {
  test('1. SUPER_ADMIN configures a Saturday, saves it and restores the unconfigured state', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.playwright/auth/superadmin.json' })
    const page = await context.newPage()
    const consoleErrors = collectConsoleErrors(page)
    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/calendar', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Working Calendar' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Saturday configuration' })).toBeVisible()

      await selectCompany(page, 'LQS')

      // Configure the first Saturday of the displayed month as a holiday Saturday.
      const firstSaturday = page.getByRole('button', { name: /^Holiday on \d+$/ }).first()
      await expect(firstSaturday).toBeVisible()
      const holidayLabel = await firstSaturday.getAttribute('aria-label')
      await firstSaturday.click()

      const savePromise = page.waitForResponse(
        (res) => res.url().includes('/api/calendar/saturdays') && res.request().method() === 'PATCH',
      )
      await page.getByRole('button', { name: 'Save Saturday setup' }).click()
      const saveRes = await savePromise
      if (saveRes.status() === 409) {
        const retryPromise = page.waitForResponse(
          (res) => res.url().includes('/api/calendar/saturdays') && res.request().method() === 'PATCH',
        )
        await page.getByRole('button', { name: 'Apply anyway' }).click()
        const retryRes = await retryPromise
        expect(retryRes.status()).toBe(200)
      } else {
        expect(saveRes.status()).toBe(200)
      }

      // The panel now reports the saved decision.
      await expect(page.getByRole('button', { name: holidayLabel ?? 'Holiday on 1' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )

      // Restore the Saturday to "not configured" so the shared fixture stays neutral.
      const clearButton = page.getByRole('button', { name: /^Clear decision for \d+$/ }).first()
      await clearButton.click()
      const restorePromise = page.waitForResponse(
        (res) => res.url().includes('/api/calendar/saturdays') && res.request().method() === 'PATCH',
      )
      await page.getByRole('button', { name: 'Save Saturday setup' }).click()
      const restoreRes = await restorePromise
      expect(restoreRes.status()).toBe(200)

      await page.setViewportSize({ width: 390, height: 780 })
      await expect(page.getByRole('heading', { name: 'Saturday configuration' })).toBeVisible()
      await noHorizontalOverflow(page)

      expect(consoleErrors).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('2. SUPER_ADMIN creates, edits and removes a public holiday', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.playwright/auth/superadmin.json' })
    const page = await context.newPage()
    const consoleErrors = collectConsoleErrors(page)
    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/calendar', { waitUntil: 'networkidle' })
      await selectCompany(page, 'LQS')

      await page.getByRole('button', { name: 'Public holidays' }).click()
      await expect(page.getByRole('heading', { name: 'Public holidays' })).toBeVisible()

      const existing = page.getByRole('button', { name: `Edit ${HOLIDAY_NAME}` })
      if ((await existing.count()) > 0) {
        await existing.click()
      } else {
        const dateKey = pickFreeDateInCurrentMonth()
        await page.locator('#holiday-drawer-date').fill(dateKey)
        await page.locator('#holiday-drawer-name').fill(HOLIDAY_NAME)
        const createPromise = page.waitForResponse(
          (res) => res.url().includes('/api/holidays') && res.request().method() === 'POST',
        )
        await page.getByRole('button', { name: 'Add holiday' }).click()
        const createRes = await createPromise
        if (createRes.status() === 409) {
          const retryPromise = page.waitForResponse(
            (res) => res.url().includes('/api/holidays') && res.request().method() === 'POST',
          )
          await page.getByRole('button', { name: 'Apply anyway' }).click()
          const retryRes = await retryPromise
          expect(retryRes.status()).toBe(201)
        } else {
          expect(createRes.status()).toBe(201)
        }
      }

      await expect(page.getByText(HOLIDAY_NAME, { exact: true })).toBeVisible({ timeout: 15_000 })

      // Edit the holiday name through the drawer.
      await page.getByRole('button', { name: `Edit ${HOLIDAY_NAME}` }).click()
      await page.locator('#holiday-drawer-name').fill(`${HOLIDAY_NAME} v2`)
      const editPromise = page.waitForResponse(
        (res) => res.url().includes('/api/holidays/') && res.request().method() === 'PATCH',
      )
      await page.getByRole('button', { name: 'Save changes' }).click()
      const editRes = await editPromise
      expect(editRes.status()).toBe(200)
      await expect(page.getByText(`${HOLIDAY_NAME} v2`, { exact: true })).toBeVisible({ timeout: 15_000 })

      // Remove it again so the fixture returns to its original state.
      const deletePromise = page.waitForResponse(
        (res) => res.url().includes('/api/holidays/') && res.request().method() === 'DELETE',
      )
      await page.getByRole('button', { name: `Delete ${HOLIDAY_NAME} v2` }).click()
      const deleteRes = await deletePromise
      if (deleteRes.status() === 409) {
        const retryPromise = page.waitForResponse(
          (res) => res.url().includes('/api/holidays/') && res.request().method() === 'DELETE',
        )
        await page.getByRole('button', { name: 'Apply anyway' }).click()
        const retryRes = await retryPromise
        expect(retryRes.status()).toBe(200)
      } else {
        expect(deleteRes.status()).toBe(200)
      }
      await expect(page.getByText(`${HOLIDAY_NAME} v2`, { exact: true })).toHaveCount(0, { timeout: 15_000 })

      await page.setViewportSize({ width: 390, height: 780 })
      await noHorizontalOverflow(page)

      expect(consoleErrors).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('3. EMPLOYEE sees the calendar of their own company only and cannot edit it', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.playwright/auth/employee.json' })
    const page = await context.newPage()
    const consoleErrors = collectConsoleErrors(page)
    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/calendar', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Working Calendar' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Saturday configuration' })).toBeVisible()

      // Read-only: the Super Admin controls are not rendered for an employee.
      await expect(page.getByRole('button', { name: 'Save Saturday setup' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Working day on \d+$/ })).toHaveCount(0)

      // The employee only sees the companies they are assigned to.
      await page.locator('#calendar-company').click()
      const options = await page.getByRole('option').allTextContents()
      expect(options.length).toBeGreaterThan(0)
      expect(options.every((option) => option.includes('LQS'))).toBe(true)
      await page.keyboard.press('Escape')

      // The server refuses a Saturday change from an employee session.
      const denied = await page.request.patch('/api/calendar/saturdays', {
        data: {
          companyId: 'ignored',
          month: 1,
          year: 2030,
          entries: [{ date: '2030-01-05', type: 'HOLIDAY' }],
        },
      })
      expect(denied.status()).toBe(403)

      await page.setViewportSize({ width: 390, height: 780 })
      await expect(page.getByRole('heading', { name: 'Saturday configuration' })).toBeVisible()
      await noHorizontalOverflow(page)

      expect(consoleErrors).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('4. HR sees the calendar read-only and the API refuses a Saturday change', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.playwright/auth/hr-primary.json' })
    const page = await context.newPage()
    const consoleErrors = collectConsoleErrors(page)
    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/calendar', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Working Calendar' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Save Saturday setup' })).toHaveCount(0)

      const denied = await page.request.patch('/api/calendar/saturdays', {
        data: {
          companyId: 'ignored',
          month: 1,
          year: 2030,
          entries: [{ date: '2030-01-05', type: 'HOLIDAY' }],
        },
      })
      expect(denied.status()).toBe(403)

      await page.setViewportSize({ width: 390, height: 780 })
      await noHorizontalOverflow(page)

      expect(consoleErrors).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('5. EMPLOYEE previews the leave deduction, submits it and the approver persists it', async ({ browser }) => {
    const dbUrl = resolveAndEnforceTestDbEnv().url
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
    const tag = `l01_t5_${Date.now().toString().slice(-6)}`
    const pw = 'UniHR@2026'
    const { start, end } = pickLeaveRange()
    const startDt = new Date(`${start}T00:00:00.000Z`)
    const satKey = new Date(startDt.getTime() + 86400000).toISOString().slice(0, 10)
    const leaveYear = startDt.getUTCMonth() + 1 >= 4 ? startDt.getUTCFullYear() : startDt.getUTCFullYear() - 1
    const uniqueReason = `${LEAVE_REASON} ${tag}`

    const comp = await prisma.company.create({
      data: { name: `L01 T5 ${tag}`, code: `L5_${tag}`, weeklyOffDays: [0] },
    })
    const user = await prisma.user.create({
      data: {
        email: `emp_${tag}@test.local`,
        name: `Emp ${tag}`,
        passwordHash: hashPassword(pw),
        role: 'EMPLOYEE',
        isActive: true,
        mustChangePassword: false,
      },
    })
    const emp = await prisma.employee.create({
      data: {
        userId: user.id,
        employeeCode: `E5-${tag}`,
        designation: 'Analyst',
        status: 'ACTIVE',
        assignments: { create: { companyId: comp.id, isPrimary: true, isActive: true } },
      },
    })
    const lt = await prisma.leaveType.create({
      data: { companyId: comp.id, name: `Casual Leave ${tag}`, daysPerYear: 12, isUnpaid: false },
    })
    await prisma.leaveBalance.create({
      data: { employeeId: emp.id, leaveTypeId: lt.id, year: leaveYear, credited: 12 },
    })
    await prisma.calendarOverride.create({
      data: { companyId: comp.id, date: new Date(`${satKey}T00:00:00.000Z`), type: 'HOLIDAY' },
    })

    const empContext = await browser.newContext()
    const empPage = await empContext.newPage()
    const empConsoleErrors = collectConsoleErrors(empPage)
    let submitted = false
    try {
      await empPage.setViewportSize({ width: 1440, height: 900 })
      await empPage.goto('/login', { waitUntil: 'networkidle' })
      await empPage.locator('#email').fill(user.email)
      await empPage.locator('#password').fill(pw)
      await empPage.getByRole('button', { name: 'Sign in' }).click()
      await empPage.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 })

      await empPage.goto('/leaves', { waitUntil: 'networkidle' })

      await empPage.getByRole('button', { name: /Apply Leave/i }).click()
      const dialog = empPage.getByRole('dialog', { name: 'Apply for Leave' })
      await expect(dialog).toBeVisible()

      await dialog.locator('#apply-leave-type').click()
      await empPage.getByRole('option', { name: new RegExp(`Casual Leave ${tag}`) }).click()
      await dialog.locator('#apply-leave-from').fill(start)
      await dialog.locator('#apply-leave-to').fill(end)

      const summary = dialog.getByTestId('leave-preview-summary')
      await expect(summary).toBeVisible({ timeout: 20_000 })
      await expect(summary.getByText('Working days')).toBeVisible()
      await expect(summary.getByText('Weekly offs')).toBeVisible()
      await expect(summary.getByText('Public holidays')).toBeVisible()
      await expect(summary.getByText('Sandwich days')).toBeVisible()
      // Friday, Saturday, Sunday and Monday are all inside the range: 4 deductible days.
      await expect(dialog.getByTestId('leave-preview-total')).toHaveText('4.00 day(s)')

      await dialog.locator('#apply-leave-reason').fill(uniqueReason)
      const submitPromise = empPage.waitForResponse(
        (res) => res.url().includes('/api/leaves') && res.request().method() === 'POST',
      )
      await dialog.getByRole('button', { name: 'Submit Application' }).click()
      const submitRes = await submitPromise
      expect(submitRes.status()).toBe(201)
      submitted = true

      await expect(dialog).toHaveCount(0, { timeout: 15_000 })
      await expect(empPage.locator('tbody tr', { hasText: uniqueReason }).first()).toBeVisible({ timeout: 20_000 })

      await empPage.setViewportSize({ width: 390, height: 780 })
      await noHorizontalOverflow(empPage)
      expect(empConsoleErrors).toEqual([])

      if (submitted) {
        const adminContext = await browser.newContext({ storageState: '.playwright/auth/superadmin.json' })
        const adminPage = await adminContext.newPage()
        const adminConsoleErrors = collectConsoleErrors(adminPage)
        try {
          await adminPage.setViewportSize({ width: 1440, height: 900 })
          await adminPage.goto('/leaves/approvals', { waitUntil: 'networkidle' })
          await expect(adminPage.getByRole('heading', { level: 1, name: 'Leave Approvals' })).toBeVisible()

          const row = adminPage.locator('tbody tr', { hasText: uniqueReason }).first()
          await expect(row).toBeVisible({ timeout: 20_000 })
          await expect(row).toContainText('4.00')

          const approvePromise = adminPage.waitForResponse(
            (res) => res.url().includes('/api/leaves/') && res.request().method() === 'PATCH',
          )
          await row.getByRole('button', { name: 'Approve' }).click()
          const approveRes = await approvePromise
          expect(approveRes.status()).toBe(200)

          await expect(adminPage.locator('tbody tr', { hasText: uniqueReason })).toHaveCount(0, {
            timeout: 20_000,
          })

          await adminPage.setViewportSize({ width: 390, height: 780 })
          await noHorizontalOverflow(adminPage)
          expect(adminConsoleErrors).toEqual([])
        } finally {
          await adminContext.close()
        }

        // The employee sees the persisted deduction.
        await empPage.setViewportSize({ width: 1440, height: 900 })
        await empPage.goto('/leaves', { waitUntil: 'networkidle' })
        const verifiedRow = empPage.locator('tbody tr', { hasText: uniqueReason }).first()
        await expect(verifiedRow).toBeVisible({ timeout: 20_000 })
        await expect(verifiedRow).toContainText('4.00')
        await expect(verifiedRow).toContainText('APPROVED')
      }
    } finally {
      await empContext.close()
      await prisma.attendance.deleteMany({ where: { companyId: comp.id } })
      await prisma.notification.deleteMany({ where: { userId: user.id } })
      await prisma.leaveRequest.deleteMany({ where: { employeeId: emp.id } })
      await prisma.leaveBalance.deleteMany({ where: { employeeId: emp.id } })
      await prisma.calendarOverride.deleteMany({ where: { companyId: comp.id } })
      await prisma.leaveType.deleteMany({ where: { companyId: comp.id } })
      await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: emp.id } })
      await prisma.employee.deleteMany({ where: { id: emp.id } })
      await prisma.user.deleteMany({ where: { id: user.id } })
      await prisma.company.deleteMany({ where: { id: comp.id } })
      await prisma.$disconnect()
    }
  })
})
