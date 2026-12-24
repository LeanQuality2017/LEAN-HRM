/**
 * Desktop and mobile browser verification for the isolated LEAN CUBE demo app.
 * Uses Playwright Chromium against http://127.0.0.1:3001 only, reads credentials
 * from the Git-ignored local-backup/demo-credentials.md without printing them,
 * and writes screenshots + a summary under local-backup/demo-runtime/.
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright'

const BASE = process.env.DEMO_SMOKE_BASE_URL || 'http://127.0.0.1:3001'
const ROOT = process.cwd()
const CREDENTIALS_PATH = path.resolve(ROOT, 'local-backup', 'demo-credentials.md')
const RUNTIME_DIR = path.resolve(ROOT, 'local-backup', 'demo-runtime')
const SHOT_DIR = path.join(RUNTIME_DIR, 'screenshots')
fs.mkdirSync(SHOT_DIR, { recursive: true })

function readCredentials() {
  const raw = fs.readFileSync(CREDENTIALS_PATH, 'utf8')
  const map = new Map()
  let inactive = false
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      inactive = line.toLowerCase().includes('inactive')
      continue
    }
    if (!line.startsWith('|') || line.includes('---')) continue
    const cells = line.split('|').slice(1, -1).map((c) => c.trim())
    const emailIdx = cells.findIndex((c) => /^`[^`]+@demo\.unihr\.local`$/.test(c))
    if (emailIdx < 0) continue
    const email = cells[emailIdx].slice(1, -1)
    const pwdCell = cells.slice(emailIdx + 1).find((c) => /^`[^`]+`$/.test(c))
    if (!pwdCell) continue
    if (!inactive) map.set(email, pwdCell.slice(1, -1))
  }
  return map
}

const credentials = readCredentials()
const checks = []
const browserErrors = []

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function record(name, ok, detail = '') {
  checks.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function createContext(browser, options = {}) {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text()
      if (!/favicon|Failed to load resource: the server responded with a status of 404/i.test(text)) {
        errors.push(`console.error: ${text}`)
      }
    }
  })
  page.on('response', (res) => {
    if (res.status() >= 500) errors.push(`HTTP ${res.status()} ${res.url()}`)
  })
  return { context, page, errors }
}

async function login(page, email) {
  const password = credentials.get(email)
  assert(password, `No synthetic demo password available for ${email}`)
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 120000 })
  await page.locator('#email').waitFor({ state: 'visible', timeout: 60000 })
  // Wait until the client bundle has hydrated the controlled login form.
  await page.waitForFunction(() => document.readyState === 'complete', null, { timeout: 60000 })
  await page.waitForTimeout(300)
  await page.fill('#email', email)
  await page.fill('#password', password)
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 90000 }),
    page.locator('button[type="submit"]').click(),
  ])
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
}

async function waitForBodyText(page, text, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const bodyText = (await page.locator('body').innerText()).toLowerCase()
    if (bodyText.includes(text.toLowerCase())) return
    await page.waitForTimeout(300)
  }
  throw new Error(`Timed out waiting for page text "${text}"`)
}

async function gotoAndWait(page, pathname, expectedTexts = []) {
  const res = await page.goto(`${BASE}${pathname}`, { waitUntil: 'domcontentloaded', timeout: 120000 })
  assert(res && res.status() === 200, `${pathname} returned HTTP ${res ? res.status() : 'no-response'}`)
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
  for (const text of expectedTexts) {
    await waitForBodyText(page, text)
  }
}

async function overflowAmount(page) {
  return page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth))
}

async function screenshot(page, name) {
  const target = path.join(SHOT_DIR, name)
  await page.screenshot({ path: target, fullPage: false })
  return target
}

async function runRoleFlow(browser, { label, email, landing, steps, viewport, mobile = false, screenshots = [] }) {
  const contextOptions = mobile
    ? { viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    : { viewport }
  const { context, page, errors } = await createContext(browser, contextOptions)
  try {
    await login(page, email)
    const landedPath = new URL(page.url()).pathname
    assert(
      landedPath === landing || landedPath.startsWith(`${landing}/`),
      `${label}: expected landing ${landing}, got ${landedPath}`
    )
    await page.getByText(label.split(' ')[0], { exact: false }).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {})
    await screenshot(page, `${screenshots[0] || label.toLowerCase().replace(/\s+/g, '-')}-landing.png`)
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]
      await gotoAndWait(page, step.path, step.texts || [])
      if (step.assertText) {
        const bodyText = await page.locator('body').innerText()
        assert(
          bodyText.toLowerCase().includes(step.assertText.toLowerCase()),
          `${label} ${step.path}: expected page to contain "${step.assertText}"`
        )
      }
      if (mobile) {
        const overflow = await overflowAmount(page)
        assert(overflow <= 2, `${label} mobile ${step.path}: horizontal overflow ${overflow}px`)
      }
      if (step.screenshot) await screenshot(page, step.screenshot)
    }
    assert(errors.length === 0, `${label}: ${errors.join(' | ')}`)
    record(`${label} browser flow`, true, `${steps.length + 1} pages, 0 console/page errors`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    browserErrors.push({ label, message, errors })
    record(`${label} browser flow`, false, message)
  } finally {
    await context.close()
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true })
  try {
    const desktop = { width: 1440, height: 900 }
    const mobile = { width: 390, height: 844 }

    await runRoleFlow(browser, {
      label: 'LQS Company Admin',
      email: 'admin.lqs@demo.unihr.local',
      landing: '/dashboard',
      viewport: desktop,
      screenshots: ['desktop-admin-dashboard'],
      steps: [
        { path: '/employees', texts: ['Krypton Patil'], screenshot: 'desktop-employees.png' },
        { path: '/payroll', texts: ['Payroll'], screenshot: 'desktop-payroll.png' },
        { path: '/attendance', texts: ['Attendance'] },
        { path: '/leaves', texts: ['Leaves'] },
        { path: '/work-reports', texts: ['Work Report'] },
        { path: '/announcements', texts: ['Announcement'] },
      ],
    })

    await runRoleFlow(browser, {
      label: 'YBW Company Admin',
      email: 'admin.ybw@demo.unihr.local',
      landing: '/dashboard',
      viewport: desktop,
      screenshots: ['desktop-ybw-dashboard'],
      steps: [
        { path: '/institute/students?q=Aarav', texts: ['Aarav Kulkarni'], screenshot: 'desktop-students.png' },
        { path: '/institute/fees', texts: ['Fee'], screenshot: 'desktop-fees.png' },
        { path: '/institute/placements', texts: ['Placement'], screenshot: 'desktop-placements.png' },
        { path: '/institute/courses', texts: ['Full Stack Web Development'] },
      ],
    })

    await runRoleFlow(browser, {
      label: 'Group Super Admin',
      email: 'superadmin@demo.unihr.local',
      landing: '/companies',
      viewport: desktop,
      screenshots: ['desktop-superadmin-companies'],
      steps: [
        { path: '/institute/students?q=Aarav', texts: ['Aarav Kulkarni'], screenshot: 'desktop-superadmin-students.png' },
        { path: '/employees', texts: ['Krypton Patil'] },
        { path: '/payroll', texts: ['Payroll'] },
      ],
    })

    await runRoleFlow(browser, {
      label: 'LQS Regular Employee',
      email: 'employee.lqs@demo.unihr.local',
      landing: '/dashboard',
      viewport: desktop,
      screenshots: ['desktop-employee-dashboard'],
      steps: [
        { path: '/attendance', texts: ['Attendance'], screenshot: 'desktop-employee-attendance.png' },
        { path: '/leaves', texts: ['Leave'], screenshot: 'desktop-employee-leaves.png' },
        { path: '/work-reports', texts: ['Work Report'] },
        { path: '/profile', texts: ['Krypton Patil'] },
      ],
    })

    await runRoleFlow(browser, {
      label: 'Shared Employee',
      email: 'shared.employee@demo.unihr.local',
      landing: '/dashboard',
      viewport: desktop,
      screenshots: ['desktop-shared-employee-dashboard'],
      steps: [
        { path: '/attendance', texts: ['Attendance'] },
        { path: '/profile', texts: ['Nickel Shinde'] },
      ],
    })

    await runRoleFlow(browser, {
      label: 'Mobile YBW Admin',
      email: 'admin.ybw@demo.unihr.local',
      landing: '/dashboard',
      viewport: mobile,
      mobile: true,
      screenshots: ['mobile-ybw-dashboard'],
      steps: [
        { path: '/institute/students?q=Aarav', texts: ['Aarav Kulkarni'], screenshot: 'mobile-ybw-students.png' },
        { path: '/institute/fees', texts: ['Fee'] },
      ],
    })

    await runRoleFlow(browser, {
      label: 'Mobile Employee',
      email: 'employee.lqs@demo.unihr.local',
      landing: '/dashboard',
      viewport: mobile,
      mobile: true,
      screenshots: ['mobile-employee-dashboard'],
      steps: [
        { path: '/attendance', texts: ['Attendance'], screenshot: 'mobile-employee-attendance.png' },
        { path: '/leaves', texts: ['Leave'] },
      ],
    })
  } finally {
    await browser.close()
  }

  const failed = checks.filter((c) => !c.ok)
  const summary = {
    checkedAt: new Date().toISOString(),
    baseUrl: BASE,
    checks,
    browserErrors,
    screenshots: fs.readdirSync(SHOT_DIR).filter((n) => n.endsWith('.png')),
  }
  fs.writeFileSync(path.join(RUNTIME_DIR, 'browser-check.json'), JSON.stringify(summary, null, 2))
  console.log(`\nBrowser checks: ${checks.length - failed.length}/${checks.length} passed. Screenshots: ${SHOT_DIR}`)
  if (failed.length > 0) process.exit(1)
  process.exit(0)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err))
  process.exit(1)
})
