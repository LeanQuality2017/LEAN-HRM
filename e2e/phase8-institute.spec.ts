// Phase 8 R-35 evidence: /institute/* ledger polish (students, courses, fees, placements, assessments).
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

test.describe('Phase 8 /institute/* ledger', () => {
  test.describe('Institute-scoped admin view (cadmin)', () => {
    test.use({ storageState: '.playwright/auth/cadmin.json' })

    test('opens all 5 institute screens, verifies tables, rupee amounts, dialogs + Cancel, and 390px no overflow', async ({ page }) => {
      // 1. Students
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/institute/students', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Students' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Student' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Mobile Number' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Course' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Batch' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Profile Completion' })).toBeVisible()

      await page.getByRole('link', { name: 'Register Student' }).click()
      await expect(page).toHaveURL(/\/institute\/students\/new$/)
      await expect(page.getByRole('heading', { level: 1, name: 'Register Student' })).toBeVisible()
      await expect(page.getByLabel(/Manual Student ID/)).toBeVisible()
      await expect(page.getByLabel(/Full Name/)).toBeVisible()
      await expect(page.getByLabel(/Primary Mobile Number/)).toBeVisible()
      await page.goto('/institute/students', { waitUntil: 'networkidle' })
      await assertNoHorizontalOverflow(page)

      // 2. Courses & Batches
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/institute/courses', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Courses & Batches' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Batch' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Course' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Dates' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()

      await page.getByRole('button', { name: 'New Course' }).click()
      const courseDialog = page.getByRole('dialog', { name: 'New Course' })
      await expect(courseDialog).toBeVisible()
      await expect(courseDialog.getByLabel('Name *')).toBeVisible()
      await expect(courseDialog.getByLabel('Code *')).toBeVisible()
      await expect(courseDialog.getByLabel('Course Fee (₹)')).toBeVisible()
      await courseDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(courseDialog).toHaveCount(0)

      await page.getByRole('button', { name: 'New Batch' }).click()
      const batchDialog = page.getByRole('dialog', { name: 'New Batch' })
      await expect(batchDialog).toBeVisible()
      await expect(batchDialog.getByLabel('Batch Name')).toBeVisible()
      await expect(batchDialog.getByLabel('Start Date')).toBeVisible()
      await batchDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(batchDialog).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      // 3. Fees
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/institute/fees', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Fee Collections' })).toBeVisible()
      const txTable = page.getByRole('region', { name: 'Fee transactions table' })
      await expect(txTable.getByRole('columnheader', { name: 'Receipt' })).toBeVisible()
      await expect(txTable.getByRole('columnheader', { name: 'Amount', exact: true })).toBeVisible()
      await expect(txTable.getByRole('columnheader', { name: 'Mode', exact: true })).toBeVisible()
      await expect(txTable.getByRole('columnheader', { name: 'Status' })).toBeVisible()
      await expect(page.locator('main', { hasText: /₹/ })).toBeVisible()

      await page.getByRole('button', { name: 'Record Payment' }).click()
      const feeDialog = page.getByRole('dialog', { name: 'Record Fee Payment' })
      await expect(feeDialog).toBeVisible()
      await expect(feeDialog.getByLabel('Amount (₹)')).toBeVisible()
      await feeDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(feeDialog).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      // 4. Placements
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/institute/placements', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Placements' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Student' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Company' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'CTC' })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
      const placementRows = await page.locator('tbody tr').count()
      if (placementRows > 0) {
        const hasPlacementData = (await page.locator('tbody td', { hasText: /^₹/ }).count()) > 0
        if (hasPlacementData) {
          await expect(page.locator('tbody td', { hasText: /^₹/ }).first()).toBeVisible()
        }
      }

      await page.getByRole('button', { name: 'Record Placement' }).click()
      const placementDialog = page.getByRole('dialog', { name: 'Record Placement' })
      await expect(placementDialog).toBeVisible()
      await expect(placementDialog.getByLabel('Company')).toBeVisible()
      await expect(placementDialog.getByLabel('Annual CTC (₹)')).toBeVisible()
      await placementDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(placementDialog).toHaveCount(0)
      await assertNoHorizontalOverflow(page)

      // 5. Assessments
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/institute/assessments', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { level: 1, name: 'Assessments' })).toBeVisible()

      await page.getByRole('button', { name: 'New Assessment' }).click()
      const assessmentDialog = page.getByRole('dialog', { name: 'New Assessment' })
      await expect(assessmentDialog).toBeVisible()
      await expect(assessmentDialog.getByLabel('Title')).toBeVisible()
      await expect(assessmentDialog.getByLabel('Max Score')).toBeVisible()
      await assessmentDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(assessmentDialog).toHaveCount(0)
      await assertNoHorizontalOverflow(page)
    })
  })

  test.describe('Institute HR scoped access (hr-ybw)', () => {
    test.use({ storageState: '.playwright/auth/hr-ybw.json' })

    test('assigned institute HR can open all 5 institute screens, sees Contact Email without password fields, and passes 390px layout', async ({ page }) => {
      for (const route of [
        { path: '/institute/students', heading: 'Students' },
        { path: '/institute/courses', heading: 'Courses & Batches' },
        { path: '/institute/fees', heading: 'Fee Collections' },
        { path: '/institute/placements', heading: 'Placements' },
        { path: '/institute/assessments', heading: 'Assessments' },
      ]) {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto(route.path, { waitUntil: 'networkidle' })
        await expect(page).toHaveURL(new RegExp(`${route.path}$`))
        await expect(page.getByRole('heading', { level: 1, name: route.heading })).toBeVisible()
        await assertNoHorizontalOverflow(page)
      }

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/institute/students', { waitUntil: 'networkidle' })
      await expect(page.getByRole('columnheader', { name: 'Mobile Number' })).toBeVisible()
      await page.getByRole('button', { name: 'Columns' }).click()
      await page.getByRole('menuitemcheckbox', { name: 'Email' }).click()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('columnheader', { name: 'Email' })).toBeVisible()
      await page.getByRole('link', { name: 'Register Student' }).click()
      await expect(page).toHaveURL(/\/institute\/students\/new$/)
      await expect(page.getByLabel(/Manual Student ID/)).toBeVisible()
      await expect(page.getByLabel(/Full Name/)).toBeVisible()
      await expect(page.getByLabel(/Primary Mobile Number/)).toBeVisible()
      await expect(page.locator('input[type="password"]')).toHaveCount(0)
    })
  })

  for (const deniedRole of [
    { label: 'Non-institute HR (hr-primary)', storageState: '.playwright/auth/hr-primary.json' },
    { label: 'Manager', storageState: '.playwright/auth/manager.json' },
    { label: 'Employee', storageState: '.playwright/auth/employee.json' },
  ]) {
    test.describe(`${deniedRole.label} denied Institute access`, () => {
      test.use({ storageState: deniedRole.storageState })

      test('redirects from /institute/students to /dashboard and returns 403 on direct Institute APIs', async ({ page }) => {
        await page.goto('/institute/students', { waitUntil: 'networkidle' })
        await expect(page).toHaveURL(/\/dashboard$/)

        for (const apiPath of ['/api/students', '/api/courses', '/api/fees', '/api/assessments', '/api/placements']) {
          const res = await page.request.get(apiPath)
          expect(res.status()).toBe(403)
        }
      })
    })
  }

  test.describe('STUDENT login blocked', () => {
    test('student account is rejected at /login with invalid credentials alert', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/login', { waitUntil: 'networkidle' })
      await page.locator('#email').fill('student@unihr.test')
      await page.locator('#password').fill('UniHR@2026')
      await page.getByRole('button', { name: 'Sign in' }).click()

      await expect(page.getByRole('alert').filter({ hasText: 'Invalid email or password' })).toBeVisible()
      await expect(page).toHaveURL(/\/login$/)
      await assertNoHorizontalOverflow(page)
    })
  })
})
