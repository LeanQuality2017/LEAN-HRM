import { test, expect } from '@playwright/test'

test.use({ storageState: '.playwright/auth/superadmin.json' })

test('SUPER_ADMIN updates company week-off policy and restores Sunday-only cleanly', async ({ page }) => {
  await page.goto('/settings/shifts')
  await page.getByRole('link', { name: 'Week-off policy', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/week-off/)
  await expect(page.getByRole('heading', { name: 'Week-Off Policy' })).toBeVisible()

  const targetRow = page.locator('tbody tr', { hasText: 'LQS' }).first()
  await targetRow.getByRole('button', { name: 'Edit' }).click()

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const saturdayCheckbox = dialog.getByLabel('Saturday')
  await saturdayCheckbox.check()
  await expect(saturdayCheckbox).toBeChecked()

  const saveResPromise = page.waitForResponse(
    (res) => res.url().includes('/api/calendar/week-off') && res.request().method() === 'PATCH'
  )
  await dialog.getByRole('button', { name: 'Save Policy' }).click()
  const saveRes = await saveResPromise
  expect(saveRes.status()).toBe(200)
  await expect(dialog).toBeHidden()

  await expect(targetRow.getByText('Sunday, Saturday')).toBeVisible({ timeout: 15_000 })
  await expect(targetRow.getByText('5 days / week')).toBeVisible({ timeout: 15_000 })

  // Restore Sunday-only idempotently
  await targetRow.getByRole('button', { name: 'Edit' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Saturday').uncheck()
  await expect(dialog.getByLabel('Saturday')).not.toBeChecked()

  const restoreResPromise = page.waitForResponse(
    (res) => res.url().includes('/api/calendar/week-off') && res.request().method() === 'PATCH'
  )
  await dialog.getByRole('button', { name: 'Save Policy' }).click()
  const restoreRes = await restoreResPromise
  expect(restoreRes.status()).toBe(200)
  await expect(dialog).toBeHidden()

  await expect(targetRow.getByText('Sunday', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(targetRow.getByText('6 days / week')).toBeVisible({ timeout: 15_000 })
})
