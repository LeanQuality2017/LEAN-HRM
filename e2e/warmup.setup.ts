import { test as setup } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const AUTH_FILE = path.resolve(process.cwd(), '.playwright/auth/superadmin.json')

const ROUTES = [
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
  '/employees?tab=quick-profile',
] as const

const SURFACE_ROUTES = ['/payroll', '/companies'] as const

setup('warm up dev-server routes', async ({ browser }) => {
  setup.setTimeout(300_000)

  if (!fs.existsSync(AUTH_FILE)) {
    console.log(`[warmup] skipped: auth storageState not found at ${AUTH_FILE}`)
    return
  }

  const context = await browser.newContext({ storageState: AUTH_FILE })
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
        const expectedPathname = new URL(route, 'http://localhost').pathname
        const actualPathname = new URL(page.url()).pathname
        if (actualPathname !== expectedPathname) {
          console.log(`[warmup] ${route} -> REDIRECTED to ${actualPathname} (${status ?? 'ERR'})`)
        } else {
          console.log(`[warmup] ${route} -> ${status ?? 'ERR'}`)
        }
      } catch {
        console.log(`[warmup] ${route} -> ERR`)
      }
    }

    for (const surfaceRoute of SURFACE_ROUTES) {
      try {
        await page.goto(surfaceRoute, {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        })
        await page.waitForLoadState('domcontentloaded')
        await page.locator('main, [role="main"], body').first().waitFor({
          state: 'attached',
          timeout: 60_000,
        })
        console.log(`[warmup] surface ${surfaceRoute} -> attached`)
      } catch {
        console.log(`[warmup] surface ${surfaceRoute} -> ERR`)
      }
    }
  } finally {
    try {
      await context.close()
    } catch {
      // swallow: compile warm-up only
    }
  }
})
