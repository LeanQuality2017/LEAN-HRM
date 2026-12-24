import { test, expect } from '@playwright/test'

const SAMPLE_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n')

test.describe('Employee Documents UI & Scope', () => {
  test.describe('HR view on /employees', () => {
    test.use({ storageState: '.playwright/auth/hr-primary.json' })

    test('lists and uploads documents for an in-scope employee, blocks out-of-scope API access, and fits 390px', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/employees', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible()

      const docsBtn = page.locator('tr').getByRole('button', { name: /^Documents for / }).first()
      await expect(docsBtn).toBeVisible()
      await docsBtn.click()

      const dialog = page.getByRole('dialog', { name: 'Employee Documents' })
      await expect(dialog).toBeVisible()

      // Wait for initial load to finish
      await expect(dialog.getByText(/Showing \d+ to \d+ of \d+ records/)).toBeVisible()

      // Empty file validation shows inline role="alert"
      await dialog.getByRole('button', { name: /Upload Document/i }).click()
      await expect(dialog.getByRole('alert')).toContainText('Select a file to upload.')

      // Upload a synthetic PDF
      const fileName = `e2e-hr-doc-${Date.now()}.pdf`
      const fileInput = dialog.getByLabel('File (max 15 MB)')
      await fileInput.setInputFiles({
        name: fileName,
        mimeType: 'application/pdf',
        buffer: SAMPLE_PDF,
      })

      await dialog.getByRole('button', { name: /Upload Document/i }).click()

      await expect(dialog.getByRole('status')).toContainText(`Uploaded ${fileName}`)
      await expect(dialog.getByRole('cell', { name: new RegExp(fileName) }).first()).toBeVisible()

      // The row exposes a labelled retrieval action that calls the secure
      // document-ID based endpoint (never a storage key or bucket URL).
      const viewButton = dialog.getByRole('button', { name: `View ${fileName}` })
      await expect(viewButton).toBeVisible()

      const downloadResponsePromise = page.waitForResponse(
        (res) =>
          res.request().method() === 'GET' &&
          /\/api\/documents\/[^/]+\/download$/.test(new URL(res.url()).pathname)
      )
      await viewButton.click()
      const downloadResponse = await downloadResponsePromise
      expect(downloadResponse.status()).toBe(200)
      expect(downloadResponse.headers()['content-type']).toContain('application/pdf')
      expect(downloadResponse.headers()['x-content-type-options']).toBe('nosniff')
      expect(downloadResponse.headers()['cache-control']).toContain('no-store')
      expect(downloadResponse.headers()['content-disposition']).toContain('inline')
      const downloadedBytes = await downloadResponse.body()
      expect(downloadedBytes.equals(SAMPLE_PDF)).toBe(true)

      // The retrieval happens through the document-ID endpoint only.
      const downloadPath = new URL(downloadResponse.url()).pathname
      expect(downloadPath).toMatch(/^\/api\/documents\/[^/]+\/download$/)
      expect(downloadPath).not.toContain('employees/')

      // Ensure no storage keys or unsupported edit/delete actions are exposed
      await expect(dialog.getByText(/employees\//)).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: /Delete/i })).toHaveCount(0)

      // The rendered markup must not contain storage keys or signed/bucket URLs.
      const dialogMarkup = await dialog.innerHTML()
      expect(dialogMarkup).not.toContain('employees/')
      expect(dialogMarkup).not.toContain('X-Amz-Signature')
      expect(dialogMarkup).not.toContain('amazonaws')
      expect(dialogMarkup).not.toContain('fileKey')

      // Out-of-scope employee document API request must return 403
      const forbiddenRes = await page.request.get('/api/documents?ownerType=EMPLOYEE&ownerId=nonexistent_out_of_scope_id')
      expect(forbiddenRes.status()).toBe(403)

      // Direct download attempts must fail closed without disclosing anything.
      const missingDocRes = await page.request.get('/api/documents/not_a_real_document_id/download')
      expect(missingDocRes.status()).toBe(404)
      const tamperedDocRes = await page.request.get('/api/documents/..%2F..%2Fetc%2Fpasswd/download')
      expect([400, 404]).toContain(tamperedDocRes.status())

      // Close dialog via Escape (focus inside dialog) or Close button
      await dialog.getByRole('button', { name: 'Close' }).click()
      await expect(dialog).toHaveCount(0)

      // Mobile 390px overflow check
      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth
      )
      expect(overflowOk).toBe(true)
    })

    test('document panel fits 390px without horizontal overflow while open', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 780 })
      await page.goto('/employees', { waitUntil: 'networkidle' })

      const docsBtn = page.locator('article').first().getByRole('button', { name: /^Documents for / })
      await expect(docsBtn).toBeVisible()
      await docsBtn.click()

      const dialog = page.getByRole('dialog', { name: 'Employee Documents' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText(/Showing \d+ to \d+ of \d+ records/)).toBeVisible()

      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth
      )
      expect(overflowOk).toBe(true)
    })
  })

  test.describe('Employee self-service view on /profile', () => {
    test.use({ storageState: '.playwright/auth/employee.json' })

    test('redirects away from /employees, allows own document upload on /profile, blocks other employees, and fits 390px', async ({ page }) => {
      // Employee cannot access /employees
      await page.goto('/employees', { waitUntil: 'networkidle' })
      await expect(page).toHaveURL(/\/dashboard$/)

      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/profile', { waitUntil: 'networkidle' })

      await expect(page.getByRole('heading', { level: 1, name: 'My Profile' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible()
      await expect(page.getByText(/Showing \d+ to \d+ of \d+ records/)).toBeVisible()

      const fileName = `e2e-self-doc-${Date.now()}.pdf`
      await page.getByLabel('File (max 15 MB)').setInputFiles({
        name: fileName,
        mimeType: 'application/pdf',
        buffer: SAMPLE_PDF,
      })

      await page.getByRole('button', { name: /Upload Document/i }).click()
      await expect(page.getByRole('status').filter({ hasText: `Uploaded ${fileName}` })).toBeVisible()
      await expect(page.getByRole('cell', { name: new RegExp(fileName) }).first()).toBeVisible()

      // The employee can retrieve their own document through the secure endpoint.
      const selfDownloadPromise = page.waitForResponse(
        (res) =>
          res.request().method() === 'GET' &&
          /\/api\/documents\/[^/]+\/download$/.test(new URL(res.url()).pathname)
      )
      await page.getByRole('button', { name: `View ${fileName}` }).click()
      const selfDownload = await selfDownloadPromise
      expect(selfDownload.status()).toBe(200)
      expect((await selfDownload.body()).equals(SAMPLE_PDF)).toBe(true)

      // Direct API attempt for another employee must return 403
      const otherListRes = await page.request.get('/api/documents?ownerType=EMPLOYEE&ownerId=other_employee_id')
      expect(otherListRes.status()).toBe(403)

      // Another employee's document cannot be fetched, not even by direct URL.
      const otherDownloadRes = await page.request.get('/api/documents/other_employee_id/download')
      expect([403, 404]).toContain(otherDownloadRes.status())

      const otherUploadRes = await page.request.post('/api/documents/presign', {
        data: {
          ownerType: 'EMPLOYEE',
          ownerId: 'other_employee_id',
          type: 'ID_PROOF',
          mime: 'application/pdf',
          size: 1024,
          fileName: 'forbidden.pdf',
        },
      })
      expect([403, 404]).toContain(otherUploadRes.status())

      // Mobile 390px overflow check
      await page.setViewportSize({ width: 390, height: 780 })
      const overflowOk = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth
      )
      expect(overflowOk).toBe(true)
    })
  })
})
