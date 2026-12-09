import { test as setup } from '@playwright/test'

const ROUTES = [
  '/login',
  '/dashboard',
  '/companies',
  '/employees',
  '/attendance',
  '/leaves',
  '/payroll',
  '/settings',
  '/documents',
  '/assets',
  '/training',
  '/audit',
  '/institute',
  '/announcements',
] as const

setup('warm up dev-server routes', async ({ browser }) => {
  setup.setTimeout(300_000)

  const context = await browser.newContext()
  const page = await context.newPage()

  try {
    for (const route of ROUTES) {
      let status: number | undefined
      try {
        const response = await page.goto(route, {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        })
        status = response?.status()
      } catch {
        // swallow: compile warm-up only
      }
      console.log(`[warmup] ${route} -> ${status ?? 'ERR'}`)
    }
  } finally {
    try {
      await context.close()
    } catch {
      // swallow: compile warm-up only
    }
  }
})
