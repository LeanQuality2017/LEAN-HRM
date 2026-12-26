import { expect, test, type Page } from '@playwright/test'

const VIEWPORTS = [
  { name: '360px', width: 360, height: 800 },
  { name: '390px', width: 390, height: 844 },
  { name: '768px', width: 768, height: 1024 },
  { name: '1440px', width: 1440, height: 900 },
] as const

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(metrics.scrollWidth, `${label} scrollWidth <= clientWidth`).toBeLessThanOrEqual(
    metrics.clientWidth
  )
}

for (const vp of VIEWPORTS) {
  test.describe(`OPT-01F Settings Mobile & Responsive (${vp.name})`, () => {
    test.use({
      storageState: '.playwright/auth/superadmin.json',
      viewport: { width: vp.width, height: vp.height },
    })

    test(`/settings/leave-accrual has no horizontal overflow and accessible controls at ${vp.name}`, async ({
      page,
    }) => {
      await page.goto('/settings/leave-accrual', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: 'Leave Accrual' })).toBeVisible()
      await assertNoHorizontalOverflow(page, `leave-accrual ${vp.name}`)

      const accrualBtn = page.getByRole('button', { name: 'Run monthly accrual' }).first()
      const cfBtn = page.getByRole('button', { name: 'Run Carry Forward' }).first()
      const previewCfBtn = page.getByRole('button', { name: 'Preview CF (1/mo)' }).first()

      await expect(accrualBtn).toBeVisible()
      await expect(cfBtn).toBeVisible()
      await expect(previewCfBtn).toBeVisible()

      for (const [name, locator] of [
        ['Run monthly accrual', accrualBtn],
        ['Run Carry Forward', cfBtn],
        ['Preview CF (1/mo)', previewCfBtn],
      ] as const) {
        const box = await locator.boundingBox()
        expect(box, `${name} boundingBox at ${vp.name}`).not.toBeNull()
        if (box) {
          expect(box.x, `${name} left >= 0 at ${vp.name}`).toBeGreaterThanOrEqual(0)
          expect(
            box.x + box.width,
            `${name} right <= ${vp.width} at ${vp.name}`
          ).toBeLessThanOrEqual(vp.width + 1)
        }
      }
    })

    test(`/settings/employment tabs and controls fit without overflow at ${vp.name}`, async ({
      page,
    }) => {
      await page.goto('/settings/employment', { waitUntil: 'networkidle' })
      await expect(page.getByRole('heading', { name: 'Employment Masters' })).toBeVisible()
      await assertNoHorizontalOverflow(page, `employment ${vp.name}`)

      const tablist = page.getByRole('tablist', { name: 'Employment masters' })
      await expect(tablist).toBeVisible()
      const tablistMetrics = await tablist.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }))
      expect(
        tablistMetrics.scrollWidth,
        `tablist scrollWidth <= clientWidth at ${vp.name}`
      ).toBeLessThanOrEqual(tablistMetrics.clientWidth + 1)

      for (const label of ['Departments', 'Designations', 'Office Locations']) {
        const tab = page.getByRole('tab', { name: label })
        await expect(tab).toBeVisible()
        await tab.click()
        await expect(tab).toHaveAttribute('aria-selected', 'true')
        await assertNoHorizontalOverflow(page, `employment ${label} ${vp.name}`)
      }
    })
  })
}
