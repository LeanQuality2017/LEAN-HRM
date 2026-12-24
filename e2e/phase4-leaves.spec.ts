// Phase 4 R-35 evidence: /leaves and /leaves/approvals ledger polish.
// Reuses authenticated storageState from auth.setup.ts (no login loops).

import { test, expect } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv } from './test-env'

test.describe.configure({ mode: 'serial' })

const E2E_LEAVE_REASON = 'E2E leave flow'

test.describe('Phase 4 /leaves and /leaves/approvals ledger', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  let employeeId = ''
  let targetDate = ''

  async function pickEligibleWorkingDate(empId: string): Promise<string> {
    const assignments = await prisma.employeeCompanyAssignment.findMany({
      where: { employeeId: empId, isActive: true },
      select: { companyId: true },
    })
    const companyIds = assignments.map((a) => a.companyId)

    const [holidays, existingLeaves] = await Promise.all([
      prisma.holiday.findMany({
        where: { companyId: { in: companyIds } },
        select: { date: true },
      }),
      prisma.leaveRequest.findMany({
        where: {
          employeeId: empId,
          status: { in: ['PENDING', 'APPROVED'] },
        },
        select: { startDate: true, endDate: true },
      }),
    ])

    const holidaySet = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)))

    const cursor = new Date()
    cursor.setUTCHours(0, 0, 0, 0)
    cursor.setUTCDate(cursor.getUTCDate() + 45)

    for (let i = 0; i < 60; i++) {
      const dow = cursor.getUTCDay()
      const iso = cursor.toISOString().slice(0, 10)
      const isWeekend = dow === 0 || dow === 6
      const isHoliday = holidaySet.has(iso)
      const overlapsLeave = existingLeaves.some((l) => {
        const start = l.startDate.toISOString().slice(0, 10)
        const end = l.endDate.toISOString().slice(0, 10)
        return iso >= start && iso <= end
      })
      if (!isWeekend && !isHoliday && !overlapsLeave) {
        return iso
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }

    throw new Error('Could not find an eligible working date within 45-105 days ahead')
  }

  test.beforeAll(async () => {
    const empUser = await prisma.user.findUnique({
      where: { email: 'employee@unihr.test' },
      select: { employee: { select: { id: true } } },
    })
    if (!empUser?.employee) {
      throw new Error('Missing seeded employee employee@unihr.test in unihr_test')
    }
    employeeId = empUser.employee.id

    // Start from a clean slate so reruns execute the full submit -> reject -> verify lifecycle
    await prisma.leaveRequest.deleteMany({
      where: { employeeId, reason: E2E_LEAVE_REASON },
    })

    targetDate = await pickEligibleWorkingDate(employeeId)
  })

  test.afterAll(async () => {
    if (employeeId) {
      await prisma.leaveRequest.deleteMany({
        where: { employeeId, reason: E2E_LEAVE_REASON },
      })
    }
    await prisma.$disconnect()
  })

  test('1. Employee sees Leave balance ledger table, labelled Apply dialog, submits eligible working-day leave, and has no 390px overflow', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.playwright/auth/employee.json' })
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'My Leaves' })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: 'Leave balance' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Leave type' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Credited' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Used' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Pending' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Available' })).toBeVisible()

      await page.getByRole('button', { name: /Apply Leave/i }).click()

      const dialog = page.getByRole('dialog', { name: 'Apply for Leave' })
      await expect(dialog).toBeVisible()

      // Every field has an accessible label
      await expect(dialog.getByLabel('Leave Type')).toBeVisible()
      await expect(dialog.getByLabel('From')).toBeVisible()
      await expect(dialog.getByLabel('To')).toBeVisible()
      await expect(dialog.getByLabel('Reason')).toBeVisible()

      await dialog.locator('#apply-leave-type').click()
      await page.getByRole('option').first().click()
      await dialog.locator('#apply-leave-from').fill(targetDate)
      await dialog.locator('#apply-leave-to').fill(targetDate)
      await dialog.locator('#apply-leave-reason').fill(E2E_LEAVE_REASON)

      const [submitRes] = await Promise.all([
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/leaves' && r.request().method() === 'POST'
        ),
        dialog.getByRole('button', { name: 'Submit Application' }).click(),
      ])
      expect(submitRes.status(), await submitRes.text()).toBe(201)

      await expect(dialog).toHaveCount(0, { timeout: 15_000 })
      await expect(page.locator('tbody tr', { hasText: E2E_LEAVE_REASON }).first()).toBeVisible()

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    } finally {
      await context.close()
    }
  })

  test('2. HR cannot access /leaves/approvals; COMPANY_ADMIN rejects E2E leave flow with comment (if pending), and has no 390px overflow', async ({ browser }) => {
    const hrCtx = await browser.newContext({ storageState: '.playwright/auth/hr-primary.json' })
    const hrPage = await hrCtx.newPage()
    try {
      await hrPage.goto('/leaves/approvals', { waitUntil: 'networkidle' })
      await expect(hrPage).not.toHaveURL(/\/leaves\/approvals$/)
    } finally {
      await hrCtx.close()
    }

    const context = await browser.newContext({ storageState: '.playwright/auth/cadmin.json' })
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves/approvals', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Leave Approvals' })).toBeVisible()

      const targetRow = page.locator('tbody tr', { hasText: 'E2E leave flow' }).first()
      if ((await targetRow.count()) > 0) {
        await expect(targetRow.getByRole('button', { name: 'Approve' })).toBeVisible()
        await expect(targetRow.getByRole('button', { name: 'Reject' })).toBeVisible()
        await targetRow.getByRole('button', { name: 'Reject' }).click()

        const dialog = page.getByRole('dialog', { name: 'Reject Leave' })
        await expect(dialog).toBeVisible()
        await dialog.getByLabel('Reason (sent to employee)').fill('E2E review')
        await dialog.getByRole('button', { name: 'Confirm Reject' }).click()
        await expect(dialog).toHaveCount(0, { timeout: 15_000 })
      }

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    } finally {
      await context.close()
    }
  })

  test('3. Employee sees E2E leave flow with REJECTED status text', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.playwright/auth/employee.json' })
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/leaves', { waitUntil: 'networkidle' })

      const targetRow = page.locator('tbody tr', { hasText: 'E2E leave flow' }).first()
      await expect(targetRow).toBeVisible()
      await expect(targetRow).toContainText('REJECTED')
    } finally {
      await context.close()
    }
  })
})
