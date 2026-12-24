// Phase 9 R-35 evidence: remaining modules ledger polish (work-reports, announcements, recruitment, performance, companies, audit, profile).
// Reuses authenticated storageState from auth.setup.ts (no login loops).
// Read-only: opens dialogs and clicks Cancel without submitting mutations.

import { test, expect } from '@playwright/test'

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page) {
  await page.setViewportSize({ width: 390, height: 780 })
  const ok = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth,
  )
  expect(ok).toBe(true)
}

test.describe('Phase 9 remaining modules ledger', () => {
  test.describe('SUPER_ADMIN view', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('opens all 7 module screens, verifies tables/lists, dialogs + Cancel, companies isActive-only, and 390px no overflow', async ({ page }) => {
      // 1. Work Reports
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/work-reports', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Work Reports' })).toBeVisible()
      const reviewBtn = page.getByRole('button', { name: 'Review' }).first()
      if ((await reviewBtn.count()) > 0) {
        await reviewBtn.click()
        const reviewDialog = page.getByRole('dialog', { name: 'Review Work Report' })
        await expect(reviewDialog).toBeVisible()
        await expect(reviewDialog.getByLabel('Feedback')).toBeVisible()
        await reviewDialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(reviewDialog).toHaveCount(0)
      }
      await assertNoHorizontalOverflow(page)

      // 2. Announcements
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/announcements', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Announcements' })).toBeVisible()
      const newAnnBtn = page.getByRole('button', { name: 'New Announcement' })
      if ((await newAnnBtn.count()) > 0) {
        await newAnnBtn.click()
        const annDialog = page.getByRole('dialog', { name: 'New Announcement' })
        await expect(annDialog).toBeVisible()
        await expect(annDialog.getByLabel('Title')).toBeVisible()
        await expect(annDialog.getByLabel('Content')).toBeVisible()
        await annDialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(annDialog).toHaveCount(0)
      }
      await assertNoHorizontalOverflow(page)

      // 3. Recruitment
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/recruitment', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Recruitment' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Candidate' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Applied For' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Stage' })).toBeVisible()

      await page.getByRole('button', { name: 'New Job' }).click()
      const jobDialog = page.getByRole('dialog', { name: 'New Job Opening' })
      await expect(jobDialog).toBeVisible()
      await expect(jobDialog.getByLabel('Job Title')).toBeVisible()
      await jobDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(jobDialog).toHaveCount(0)

      await page.getByRole('button', { name: 'Add Candidate' }).click()
      const candDialog = page.getByRole('dialog', { name: 'Add Candidate' })
      await expect(candDialog).toBeVisible()
      await expect(candDialog.getByLabel('Name')).toBeVisible()
      await expect(candDialog.getByLabel('Email')).toBeVisible()
      await candDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(candDialog).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      // 4. Performance
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/performance', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Performance' })).toBeVisible()
      const assignReviewBtn = page.getByRole('button', { name: 'Assign Review' })
      if ((await assignReviewBtn.count()) > 0) {
        await assignReviewBtn.click()
        const perfDialog = page.getByRole('dialog', { name: 'New Performance Review' })
        await expect(perfDialog).toBeVisible()
        await expect(perfDialog.getByLabel('Period')).toBeVisible()
        await perfDialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(perfDialog).toHaveCount(0)
      }
      const newKpiBtn = page.getByRole('button', { name: 'New KPI' })
      if ((await newKpiBtn.count()) > 0) {
        await newKpiBtn.click()
        const kpiDialog = page.getByRole('dialog', { name: 'New KPI' })
        await expect(kpiDialog).toBeVisible()
        await expect(kpiDialog.getByLabel('Title')).toBeVisible()
        await kpiDialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(kpiDialog).toHaveCount(0)
      }
      await assertNoHorizontalOverflow(page)

      // 5. Companies (isActive toggle only, no create/delete controls)
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/companies', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Group Companies' })).toBeVisible()
      await expect(page.getByRole('button', { name: /^(Disable|Enable)$/ }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: /New Company|Add Company|Create Company|Delete/i })).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      // 6. Audit
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/audit', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Audit Log' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Time' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Action' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Entity ID' })).toBeVisible()
      await assertNoHorizontalOverflow(page)

      // 7. Profile (SA-03 approved Owner Account & Security experience — no employee profile tabs/docs)
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/profile', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'My Profile' })).toBeVisible()
      await expect(page.getByText('Account', { exact: true })).toBeVisible()
      await expect(page.getByText('Role', { exact: true })).toBeVisible()
      await expect(page.getByText('Super Admin', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('Member Since', { exact: true })).toBeVisible()
      await expect(page.getByText('Personal Info', { exact: true })).toBeVisible()
      await expect(page.getByText('Password', { exact: true })).toBeVisible()
      await expect(
        page.getByText('Use another active Super Admin account or the authorized recovery procedure if you lose access.')
      ).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Overview' })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Employment Summary' })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Documents' })).toHaveCount(0)
      await assertNoHorizontalOverflow(page)
    })

    test('opens Resources from its sidebar icon and exposes Assets and Training links', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/dashboard', { waitUntil: 'networkidle' })
      const nav = page.getByRole('navigation', { name: 'Main navigation' })
      const resources = nav.getByRole('button', { name: 'Resources', exact: true })
      await expect(resources.locator(':scope > svg')).toBeVisible()
      await resources.hover()
      await resources.click()
      await expect(resources).toHaveAttribute('aria-expanded', 'true')
      for (const [name, href] of [['Assets', '/assets'], ['Training', '/training']] as const) {
        const link = nav.getByRole('link', { name, exact: true })
        await expect(link).toBeVisible()
        await expect(link).toHaveAttribute('href', href)
      }
    })
  })

  test.describe('EMPLOYEE view', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('opens work-reports and profile and sees only own data', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/work-reports', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Work Reports' })).toBeVisible()
      await expect(page.getByText(/Your daily EOD submissions/)).toBeVisible()
      await expect(page.getByRole('link', { name: 'Team Reports' })).toHaveCount(0)

      const submitBtn = page.getByRole('button', { name: 'Submit EOD Report' })
      if ((await submitBtn.count()) > 0) {
        await submitBtn.click()
        const submitDialog = page.getByRole('dialog', { name: 'Daily Work Report' })
        await expect(submitDialog).toBeVisible()
        await expect(submitDialog.getByLabel('Date')).toBeVisible()
        await submitDialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(submitDialog).toHaveCount(0)
      }
      await assertNoHorizontalOverflow(page)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/profile', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'My Profile' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { name: 'Employment Summary' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible()
      await page.getByRole('tab', { name: 'Personal' }).click()
      await expect(page.getByRole('heading', { name: 'Personal Details' })).toBeVisible()
      await assertNoHorizontalOverflow(page)
    })
  })
})
