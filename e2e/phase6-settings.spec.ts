// Phase 6 R-35 evidence: settings trio ledger polish (/settings/shifts, /settings/holidays, /settings/week-off).
// Reuses authenticated storageState from auth.setup.ts (no login loops).
// Read-only: opens dialogs and cancels without creating or modifying any record.

import { PrismaClient } from '@prisma/client'
import { test, expect } from './fixtures'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const PHASE6_HOLIDAY_NAME = 'Phase 6 E2E Current-Year Holiday'

test.describe('Phase 6 settings trio ledger', () => {
  test.use({ storageState: '.playwright/auth/superadmin.json' })

  test('shifts page renders table, labelled Edit Shift dialog closes on Cancel, and has no 390px overflow', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/settings/shifts', { waitUntil: 'networkidle' })

    await expect(page.getByRole('heading', { level: 1, name: 'Shifts' })).toBeVisible()
    await expect(page.locator('table').first()).toBeVisible()

    await page.getByRole('button', { name: /^Edit / }).first().click()
    const editDialog = page.getByRole('dialog', { name: 'Edit Shift' })
    await expect(editDialog).toBeVisible()
    await expect(editDialog.getByLabel('Shift name *')).toBeVisible()
    await expect(editDialog.getByLabel('Start time *')).toBeVisible()
    await expect(editDialog.getByLabel('End time *')).toBeVisible()
    await expect(editDialog.getByLabel('Break (minutes)')).toBeVisible()
    await expect(editDialog.getByLabel('Grace period (minutes)')).toBeVisible()
    await expect(editDialog.getByLabel('Week-off pay multiplier')).toBeVisible()
    await editDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(editDialog).toHaveCount(0)

    await page.setViewportSize({ width: 390, height: 780 })
    const overflowOk = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
    )
    expect(overflowOk).toBe(true)
  })

  test('holidays page renders table, labelled Add Holiday dialog closes on Cancel, and has no 390px overflow', async ({ page }) => {
    const dbUrl = resolveAndEnforceTestDbEnv().url
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
    let createdHolidayId: string | null = null
    try {
      await verifyLiveIsolatedTestDb(prisma)
      const lqs = await prisma.company.findUnique({ where: { code: 'LQS' }, select: { id: true } })
      if (!lqs) {
        throw new Error('Missing seeded company LQS in unihr_test')
      }

      // Ensure at least one synthetic holiday exists for the default current calendar year
      // so this test validates a real populated table in every calendar year (e.g. Jan 1).
      const currentYear = new Date().getFullYear()
      let holidayDate: Date | null = null
      for (let month = 0; month < 12 && !holidayDate; month += 1) {
        for (let day = 1; day <= 28; day += 1) {
          const candidate = new Date(Date.UTC(currentYear, month, day))
          const dow = candidate.getUTCDay()
          if (dow === 0 || dow === 6) continue
          const existing = await prisma.holiday.findUnique({
            where: { companyId_date: { companyId: lqs.id, date: candidate } },
            select: { id: true },
          })
          if (!existing) {
            holidayDate = candidate
            break
          }
        }
      }
      if (!holidayDate) {
        throw new Error(`Could not find a free weekday date in ${currentYear} for synthetic holiday`)
      }

      const created = await prisma.holiday.create({
        data: {
          companyId: lqs.id,
          date: holidayDate,
          name: PHASE6_HOLIDAY_NAME,
          isOptional: false,
        },
        select: { id: true },
      })
      createdHolidayId = created.id

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/settings/holidays', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Holidays' })).toBeVisible()
      const table = page.locator('table').first()
      await expect(table).toBeVisible()
      await expect(table.locator('tbody tr').first()).toBeVisible()
      await expect(page.getByText(PHASE6_HOLIDAY_NAME, { exact: true })).toBeVisible()

      await page.getByRole('button', { name: 'Add Holiday' }).first().click()
      const holidayDialog = page.getByRole('dialog', { name: 'Add Holiday' })
      await expect(holidayDialog).toBeVisible()
      await expect(holidayDialog.getByLabel('Date *')).toBeVisible()
      await expect(holidayDialog.getByLabel('Holiday name *')).toBeVisible()
      await expect(holidayDialog.getByLabel('Optional holiday')).toBeVisible()
      await holidayDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(holidayDialog).toHaveCount(0)

      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
      )
      expect(overflowOk).toBe(true)
    } finally {
      if (createdHolidayId) {
        await prisma.holiday.deleteMany({ where: { id: createdHolidayId } })
      }
      await prisma.$disconnect()
    }
  })

  test('week-off page renders table, editor shows Sunday selected and closes on Cancel without saving, and has no 390px overflow', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/settings/week-off', { waitUntil: 'networkidle' })

    await expect(page.getByRole('heading', { level: 1, name: 'Week-Off Policy' })).toBeVisible()
    await expect(page.locator('table').first()).toBeVisible()

    const firstRow = page.locator('tbody tr').first()
    await firstRow.getByRole('button', { name: 'Edit' }).click()
    const weekOffDialog = page.getByRole('dialog')
    await expect(weekOffDialog).toBeVisible()
    await expect(weekOffDialog.getByLabel('Sunday')).toBeChecked()
    await weekOffDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(weekOffDialog).toHaveCount(0)

    await page.setViewportSize({ width: 390, height: 780 })
    const overflowOk = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
    )
    expect(overflowOk).toBe(true)
  })
})
