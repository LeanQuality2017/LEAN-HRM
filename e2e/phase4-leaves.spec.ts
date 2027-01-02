// Phase 4 R-35 evidence: /leaves and /leaves/approvals ledger polish.
// Reuses authenticated storageState from auth.setup.ts (no login loops).

import { test, expect } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { createIsolatedRoleContext } from './role-auth'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'
import { pickEligibleLeaveDate } from './helpers/leave-date'

test.describe.configure({ mode: 'serial' })

const E2E_LEAVE_REASON = 'E2E leave flow'

test.describe('Phase 4 /leaves and /leaves/approvals ledger', () => {
  const dbUrl = resolveAndEnforceTestDbEnv().url
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  let employeeId = ''
  let targetDate = ''
  let nextYearPaidTypeName: string | null = null
  let createdNextYearBalanceId: string | null = null

  async function pickEligibleWorkingDate(empId: string) {
    const assignments = await prisma.employeeCompanyAssignment.findMany({
      where: { employeeId: empId, isActive: true },
      select: {
        companyId: true,
        isPrimary: true,
        company: { select: { timezone: true, weeklyOffDays: true } },
      },
      orderBy: [{ isPrimary: 'desc' }],
    })
    const companyIds = assignments.map((a) => a.companyId)
    const primaryCompany = assignments[0]?.company

    const [holidays, overrides, existingLeaves] = await Promise.all([
      prisma.holiday.findMany({
        where: { companyId: { in: companyIds } },
        select: { date: true },
      }),
      prisma.calendarOverride.findMany({
        where: { companyId: { in: companyIds } },
        select: { date: true, type: true },
      }),
      prisma.leaveRequest.findMany({
        where: {
          employeeId: empId,
          status: { in: ['PENDING', 'APPROVED'] },
        },
        select: { startDate: true, endDate: true },
      }),
    ])

    return pickEligibleLeaveDate({
      referenceNow: new Date(),
      timeZone: primaryCompany?.timezone,
      weeklyOffDays: primaryCompany?.weeklyOffDays,
      holidays: holidays.map((h) => h.date),
      overrides,
      existingLeaves,
    })
  }

  test.beforeAll(async () => {
    await verifyLiveIsolatedTestDb(prisma)
    const empUser = await prisma.user.findUnique({
      where: { email: 'employee@unihr.test' },
      select: {
        employee: {
          select: {
            id: true,
            assignments: {
              where: { isActive: true },
              orderBy: [{ isPrimary: 'desc' }],
              select: { companyId: true },
              take: 1,
            },
          },
        },
      },
    })
    if (!empUser?.employee) {
      throw new Error('Missing seeded employee employee@unihr.test in unihr_test')
    }
    employeeId = empUser.employee.id

    // Start from a clean slate so reruns execute the full submit -> reject -> verify lifecycle
    await prisma.leaveRequest.deleteMany({
      where: { employeeId, reason: E2E_LEAVE_REASON },
    })

    const picked = await pickEligibleWorkingDate(employeeId)
    targetDate = picked.dateKey

    if (picked.usedNextLeaveYear && empUser.employee.assignments[0]) {
      const primaryCompanyId = empUser.employee.assignments[0].companyId
      const paidType = await prisma.leaveType.findFirst({
        where: { companyId: primaryCompanyId, isActive: true, isUnpaid: false },
        select: { id: true, name: true },
      })
      if (paidType) {
        nextYearPaidTypeName = paidType.name
        const existing = await prisma.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId,
              leaveTypeId: paidType.id,
              year: picked.leaveYear,
            },
          },
          select: { id: true },
        })
        if (!existing) {
          const created = await prisma.leaveBalance.create({
            data: {
              employeeId,
              leaveTypeId: paidType.id,
              year: picked.leaveYear,
              credited: 12,
              carriedForward: 0,
              used: 0,
              lapsed: 0,
            },
            select: { id: true },
          })
          createdNextYearBalanceId = created.id
        }
      }
    }
  })

  test.afterAll(async () => {
    if (employeeId) {
      await prisma.leaveRequest.deleteMany({
        where: { employeeId, reason: E2E_LEAVE_REASON },
      })
    }
    if (createdNextYearBalanceId) {
      await prisma.leaveBalance.deleteMany({
        where: { id: createdNextYearBalanceId },
      })
    }
    await prisma.$disconnect()
  })

  test('1. Employee sees Leave balance ledger table, labelled Apply dialog, submits eligible working-day leave, and has no 390px overflow', async ({ browser }) => {
    const context = await createIsolatedRoleContext(browser, 'employee')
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
      if (nextYearPaidTypeName) {
        const escaped = nextYearPaidTypeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        await page.getByRole('option', { name: new RegExp(escaped, 'i') }).first().click()
      } else {
        await page.getByRole('option', { name: /available/i }).first().click()
      }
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
    const hrCtx = await createIsolatedRoleContext(browser, 'hr-primary')
    const hrPage = await hrCtx.newPage()
    try {
      await hrPage.goto('/leaves/approvals', { waitUntil: 'networkidle' })
      await expect(hrPage).not.toHaveURL(/\/leaves\/approvals$/)
    } finally {
      await hrCtx.close()
    }

    const context = await createIsolatedRoleContext(browser, 'cadmin')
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
    const context = await createIsolatedRoleContext(browser, 'employee')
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
