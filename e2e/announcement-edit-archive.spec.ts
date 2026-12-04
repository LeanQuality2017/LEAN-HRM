import { test, expect } from '@playwright/test'

test.describe('Announcement Edit & Archive (Super Admin Only)', () => {
  test.describe('SUPER_ADMIN flow', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('creates, edits, archives an announcement, hides it from feeds, and fits 390px', async ({ page }) => {
      const unique = Date.now()
      const initialTitle = `E2E Ann ${unique}`
      const editedTitle = `E2E Ann Edited ${unique}`

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/announcements', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Announcements' })).toBeVisible()

      // Create a fresh announcement
      await page.getByRole('button', { name: 'New Announcement' }).click()
      const createDialog = page.getByRole('dialog', { name: 'New Announcement' })
      await createDialog.getByLabel('Title').fill(initialTitle)
      await createDialog.getByLabel('Content').fill('Initial E2E announcement body.')
      await createDialog.getByRole('button', { name: 'Publish' }).click()
      await expect(createDialog).toHaveCount(0)
      await expect(page.getByText(initialTitle)).toBeVisible()

      // Edit the announcement
      await page.getByRole('button', { name: `Edit ${initialTitle}` }).click()
      const editDialog = page.getByRole('dialog', { name: 'Edit Announcement' })
      await expect(editDialog).toBeVisible()
      await editDialog.getByLabel('Title').fill(editedTitle)
      await editDialog.getByLabel('Content').fill('Updated E2E announcement body.')
      await editDialog.getByRole('button', { name: 'Save Changes' }).click()
      await expect(editDialog).toHaveCount(0)
      await expect(page.getByText(editedTitle)).toBeVisible()
      await expect(page.getByText('Updated E2E announcement body.')).toBeVisible()

      // Mobile 390px check while announcements with actions are visible
      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth
      )
      expect(overflowOk).toBe(true)

      // Archive the announcement (must use confirmation dialog and hide from feeds)
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.getByRole('button', { name: `Archive ${editedTitle}` }).click()
      const archiveDialog = page.getByRole('dialog', { name: 'Archive Announcement' })
      await expect(archiveDialog).toBeVisible()
      await archiveDialog.getByRole('button', { name: 'Confirm Archive' }).click()
      await expect(archiveDialog).toHaveCount(0)
      await expect(page.getByText(editedTitle)).toHaveCount(0)

      // Also verify it does not appear on /dashboard Latest Announcements
      await page.goto('/dashboard', { waitUntil: 'networkidle' })
      await expect(page.getByText(editedTitle)).toHaveCount(0)
    })
  })

  test.describe('HR cannot see edit/archive controls or mutate via API', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('hides edit and archive buttons and blocks direct API edit/archive with 403', async ({ page }) => {
      await page.goto('/announcements', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Announcements' })).toBeVisible()

      await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Archive / })).toHaveCount(0)

      const patchRes = await page.request.patch('/api/announcements/nonexistent_id', {
        data: { title: 'Blocked', content: 'Blocked', companyId: null },
      })
      expect(patchRes.status()).toBe(403)

      const archiveRes = await page.request.post('/api/announcements/nonexistent_id/archive')
      expect(archiveRes.status()).toBe(403)
    })
  })

  test.describe('EMPLOYEE cannot see edit/archive controls or mutate via API', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('hides new/edit/archive buttons and blocks direct API edit/archive with 403', async ({ page }) => {
      await page.goto('/announcements', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Announcements' })).toBeVisible()

      await expect(page.getByRole('button', { name: 'New Announcement' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Archive / })).toHaveCount(0)

      const patchRes = await page.request.patch('/api/announcements/nonexistent_id', {
        data: { title: 'Blocked', content: 'Blocked', companyId: null },
      })
      expect(patchRes.status()).toBe(403)

      const archiveRes = await page.request.post('/api/announcements/nonexistent_id/archive')
      expect(archiveRes.status()).toBe(403)
    })
  })
})
