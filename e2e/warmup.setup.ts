import { test as setup } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const AUTH_FILE = path.resolve(process.cwd(), '.playwright/auth/superadmin.json')

const ROUTES = [
  '/dashboard',
  '/companies',
  '/employees',
  '/employees/lifecycle',
  '/profile',
  '/attendance',
  '/leaves',
  '/payroll',
  '/settings/payroll',
  '/settings/payroll/salary-structures',
  '/settings/leave-types',
  '/assets',
  '/training',
  '/audit',
  '/institute/students',
  '/announcements',
  '/employees?tab=quick-profile',
] as const

const SURFACE_ROUTES = ['/payroll', '/companies'] as const

const COMPILE_ERROR_SELECTOR =
  '#__next_error__, [data-nextjs-dialog-header], #nextjs__container_errors_label'

setup('warm up dev-server routes', async ({ browser }) => {
  setup.setTimeout(300_000)

  if (!fs.existsSync(AUTH_FILE)) {
    throw new Error(`[warmup] auth storageState not found at ${AUTH_FILE}`)
  }

  const context = await browser.newContext({ storageState: AUTH_FILE })
  const page = await context.newPage()
  const failures: string[] = []

  try {
    for (const route of ROUTES) {
      try {
        const response = await page.goto(route, {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        })
        const status = response?.status()
        const expectedPathname = new URL(route, 'http://localhost').pathname
        const actualPathname = new URL(page.url()).pathname

        if (actualPathname !== expectedPathname) {
          const msg = `${route} -> redirected to ${actualPathname} (status=${status ?? 'none'})`
          console.error(`[warmup] FAIL ${msg}`)
          failures.push(msg)
          continue
        }

        if (status === undefined || status < 200 || status >= 300) {
          const msg = `${route} -> unexpected HTTP status ${status ?? 'none'}`
          console.error(`[warmup] FAIL ${msg}`)
          failures.push(msg)
          continue
        }

        const errorOverlay = await page
          .locator(COMPILE_ERROR_SELECTOR)
          .first()
          .isVisible()
          .catch(() => false)
        if (errorOverlay) {
          const msg = `${route} -> Next.js compile/runtime error overlay visible (status=${status})`
          console.error(`[warmup] FAIL ${msg}`)
          failures.push(msg)
          continue
        }

        console.log(`[warmup] ${route} -> ${status}`)
      } catch (err) {
        const reason = err instanceof Error ? `${err.name}: ${err.message.split('\n')[0]}` : 'unknown error'
        const msg = `${route} -> navigation failed (${reason})`
        console.error(`[warmup] FAIL ${msg}`)
        failures.push(msg)
      }
    }

    for (const surfaceRoute of SURFACE_ROUTES) {
      try {
        const response = await page.goto(surfaceRoute, {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        })
        const status = response?.status()
        if (status === undefined || status < 200 || status >= 300) {
          const msg = `surface ${surfaceRoute} -> unexpected HTTP status ${status ?? 'none'}`
          console.error(`[warmup] FAIL ${msg}`)
          failures.push(msg)
          continue
        }
        await page.locator('main, [role="main"], body').first().waitFor({
          state: 'attached',
          timeout: 60_000,
        })
        const errorOverlay = await page
          .locator(COMPILE_ERROR_SELECTOR)
          .first()
          .isVisible()
          .catch(() => false)
        if (errorOverlay) {
          const msg = `surface ${surfaceRoute} -> Next.js compile/runtime error overlay visible`
          console.error(`[warmup] FAIL ${msg}`)
          failures.push(msg)
          continue
        }
        console.log(`[warmup] surface ${surfaceRoute} -> attached (${status})`)
      } catch (err) {
        const reason = err instanceof Error ? `${err.name}: ${err.message.split('\n')[0]}` : 'unknown error'
        const msg = `surface ${surfaceRoute} -> failed (${reason})`
        console.error(`[warmup] FAIL ${msg}`)
        failures.push(msg)
      }
    }
  } finally {
    await context.close()
  }

  if (failures.length > 0) {
    throw new Error(`[warmup] ${failures.length} route warmup failure(s):\n- ${failures.join('\n- ')}`)
  }
})
