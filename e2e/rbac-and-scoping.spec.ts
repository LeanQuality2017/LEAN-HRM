import { test, expect } from '@playwright/test'

test.describe('RBAC & company scoping', () => {
  test.describe('SUPER_ADMIN', () => {
    test.use({ storageState: '.playwright/auth/superadmin.json' })

    test('sees all 3 group companies with toggle buttons and all 3 on /settings/week-off with Edit', async ({ page }) => {
      await page.goto('/companies')
      await expect(page.getByText('LQS').first()).toBeVisible()
      await expect(page.getByText('LKE').first()).toBeVisible()
      await expect(page.getByText('YBW').first()).toBeVisible()
      await expect(page.getByRole('button', { name: /^(Disable|Enable)$/ }).first()).toBeVisible()

      await page.goto('/settings/week-off')
      await expect(page.getByRole('heading', { name: 'Week-Off Policy' })).toBeVisible()
      await expect(page.getByText(/LQS/).first()).toBeVisible()
      await expect(page.getByText(/LKE/).first()).toBeVisible()
      await expect(page.getByText(/YBW/).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(3)
    })
  })

  test.describe('HR', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('sees only single scoped company on settings screens, read-only week-off, and redirects from /companies', async ({ page }) => {
      await page.goto('/settings/shifts')
      await expect(page.getByRole('heading', { name: 'Shifts' })).toBeVisible()
      await expect(page.getByText(/across 1 companies/)).toBeVisible()

      await page.goto('/settings/holidays')
      await expect(page.getByRole('heading', { name: 'Holidays' })).toBeVisible()

      await page.goto('/settings/week-off')
      await expect(page.getByRole('heading', { name: 'Week-Off Policy' })).toBeVisible()
      await expect(page.getByText('Read-only view for your assigned companies.')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0)

      await page.goto('/companies')
      await expect(page).toHaveURL(/\/dashboard/)
    })
  })

  test.describe('EMPLOYEE', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('redirects from admin routes and hides web self-punch on /attendance', async ({ page }) => {
      await page.goto('/companies')
      await expect(page).toHaveURL(/\/dashboard/)

      await page.goto('/settings/week-off')
      await expect(page).toHaveURL(/\/dashboard/)

      await page.goto('/attendance')
      await expect(page.getByRole('heading', { name: /Attendance/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /Check In|Punch In|Clock In/i })).toHaveCount(0)
    })
  })

  test.describe('STUDENT', () => {
    test.use({ storageState: '.playwright/auth/student.json' })

    test('sees student portal cards on /dashboard and redirects from staff routes', async ({ page }) => {
      await page.goto('/dashboard')
      await expect(page.getByText('My Status')).toBeVisible()
      await expect(page.getByText('Fees Paid')).toBeVisible()

      await page.goto('/employees')
      await expect(page).toHaveURL(/\/dashboard/)

      await page.goto('/settings/shifts')
      await expect(page).toHaveURL(/\/dashboard/)
    })
  })
})
