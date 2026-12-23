/**
 * Visible Google Chrome non-destructive walkthrough for the permanent
 * LEAN CUBE local demo environment (http://127.0.0.1:3001 / unihr_demo:5434).
 *
 * Reads credentials from Git-ignored local-backup/demo-credentials.md without
 * printing passwords. Captures screenshots & JSON summary under
 * local-backup/demo-runtime/visual-walkthrough/.
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright'

const BASE = process.env.DEMO_SMOKE_BASE_URL || 'http://127.0.0.1:3001'
const ROOT = process.cwd()
const CREDENTIALS_PATH = path.resolve(ROOT, 'local-backup', 'demo-credentials.md')
const OUT_DIR = path.resolve(ROOT, 'local-backup', 'demo-runtime', 'visual-walkthrough')
const SHOT_DIR = path.join(OUT_DIR, 'screenshots')
fs.mkdirSync(SHOT_DIR, { recursive: true })

function readCredentials() {
  const raw = fs.readFileSync(CREDENTIALS_PATH, 'utf8')
  const rows = []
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
    if (!inactive) {
      rows.push({ label: cells[0] || '', email, password: pwdCell.slice(1, -1) })
    }
  }
  return rows
}

const allCreds = readCredentials()
const byEmail = new Map(allCreds.map((r) => [r.email, r.password]))
const findByLabel = (re) => allCreds.find((r) => re.test(r.label))?.email || allCreds.find((r) => re.test(r.email))?.email

const summary = []
const errorsFound = []

function logHeader(role, desc) {
  console.log(`\n================================================================`)
  console.log(`[DEMO WALKTHROUGH | ${role}] ${desc}`)
  console.log(`================================================================`)
}

function record(role, route, ok, detail = '') {
  summary.push({ role, route, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} [${role}] ${route}${detail ? ` — ${detail}` : ''}`)
}

async function login(page, email) {
  const password = byEmail.get(email)
  if (!password) throw new Error(`Missing demo credential for ${email}`)
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle', timeout: 120_000 })
  await page.fill('#email', email)
  await page.fill('#password', password)
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60_000 }),
    page.locator('button[type="submit"]').click(),
  ])
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {})
}

async function checkPage(page, role, route, shotName, options = {}) {
  const { expectRedirectTo, mobile = false } = options
  const res = await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 90_000 })
  await page.waitForLoadState('networkidle', { timeout: 25_000 }).catch(() => {})
  await page.waitForTimeout(800)

  if (expectRedirectTo) {
    const redirected = page.url().includes(expectRedirectTo)
    record(role, route, redirected, `url=${new URL(page.url()).pathname}`)
    if (shotName) await page.screenshot({ path: path.join(SHOT_DIR, `${shotName}.png`) })
    return
  }

  const status = res ? res.status() : 0
  const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth))
  const ok = status === 200 && overflow <= 2
  record(role, route, ok, `HTTP ${status}${mobile ? ' (390px)' : ' (1440px)'}, overflow=${overflow}px`)
  if (shotName) {
    await page.screenshot({ path: path.join(SHOT_DIR, `${shotName}.png`) })
  }
}

async function main() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: false,
    slowMo: 650,
    args: ['--window-size=1440,900', '--window-position=40,20'],
  })

  try {
    const sharedEmail = findByLabel(/shared/i) || findByLabel(/nickel/i)
    const lqsEmpEmail = findByLabel(/lqs.*regular|lqs.*employee/i) || allCreds.find((c) => /employee.*lqs|emp\.lqs/i.test(c.email))?.email

    const roles = [
      {
        role: 'SUPER_ADMIN',
        email: 'superadmin@demo.unihr.local',
        routes: [
          ['/companies', '01-sa-companies'],
          ['/dashboard', '02-sa-dashboard'],
          ['/employees', '03-sa-employees'],
          ['/attendance', '04-sa-attendance'],
          ['/leaves', '05-sa-leaves'],
          ['/leaves/approvals', '06-sa-leave-approvals'],
          ['/work-reports', '07-sa-work-reports'],
          ['/payroll', '08-sa-payroll'],
          ['/settings/payroll?company=LQS', '09-sa-settings-payroll-lqs'],
          ['/settings/payroll/salary-structures?company=LQS', '10-sa-salary-structures'],
          ['/payroll/settlement', '11-sa-settlement'],
          ['/recruitment', '12-sa-recruitment'],
          ['/performance', '13-sa-performance'],
          ['/training', '14-sa-training'],
          ['/assets', '15-sa-assets'],
          ['/announcements', '16-sa-announcements'],
          ['/audit', '17-sa-audit'],
        ],
      },
      {
        role: 'COMPANY_ADMIN_LQS',
        email: 'admin.lqs@demo.unihr.local',
        routes: [
          ['/dashboard', '18-lqs-admin-dashboard'],
          ['/employees', '19-lqs-admin-employees'],
          ['/payroll', '20-lqs-admin-payroll'],
          ['/settings/payroll?company=LQS', '21-lqs-admin-settings-payroll'],
          ['/institute/students', '22-lqs-admin-institute-denied', { expectRedirectTo: '/dashboard' }],
        ],
      },
      {
        role: 'COMPANY_ADMIN_LKE',
        email: 'admin.lke@demo.unihr.local',
        routes: [
          ['/dashboard', '23-lke-admin-dashboard'],
          ['/employees', '24-lke-admin-employees'],
          ['/settings/payroll?company=LKE', '25-lke-admin-settings-payroll'],
        ],
      },
      {
        role: 'COMPANY_ADMIN_YBW',
        email: 'admin.ybw@demo.unihr.local',
        routes: [
          ['/dashboard', '26-ybw-admin-dashboard'],
          ['/institute/students', '27-ybw-students'],
          ['/institute/courses', '28-ybw-courses'],
          ['/institute/assessments', '29-ybw-assessments'],
          ['/institute/fees', '30-ybw-fees'],
          ['/institute/placements', '31-ybw-placements'],
        ],
      },
      {
        role: 'HR_LQS',
        email: 'hr.lqs@demo.unihr.local',
        routes: [
          ['/dashboard', '32-hr-dashboard'],
          ['/employees', '33-hr-employees'],
          ['/recruitment', '34-hr-recruitment'],
          ['/settings/payroll/salary-structures', '35-hr-salary-structures-denied', { expectRedirectTo: '/dashboard' }],
        ],
      },
    ]

    if (lqsEmpEmail) {
      roles.push({
        role: 'EMPLOYEE_LQS',
        email: lqsEmpEmail,
        routes: [
          ['/dashboard', '36-emp-dashboard'],
          ['/attendance', '37-emp-attendance'],
          ['/leaves', '38-emp-leaves'],
          ['/salary-zone', '39-emp-salary-zone'],
          ['/profile', '40-emp-profile'],
        ],
      })
    }

    if (sharedEmail) {
      roles.push({
        role: 'SHARED_EMPLOYEE',
        email: sharedEmail,
        routes: [
          ['/dashboard', '41-shared-dashboard'],
          ['/profile', '42-shared-profile'],
          ['/salary-zone', '43-shared-salary-zone'],
        ],
      })
    }

    for (const group of roles) {
      logHeader(group.role, group.email)
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const page = await context.newPage()
      const pageErrors = []
      page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`))
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text()
          if (!/favicon|Failed to load resource: the server responded with a status of 404/i.test(text)) {
            pageErrors.push(`console.error: ${text}`)
          }
        }
      })
      page.on('response', (res) => {
        if (res.status() >= 500) pageErrors.push(`HTTP ${res.status()} ${res.url()}`)
      })

      try {
        await login(page, group.email)
        for (const [route, shot, opts] of group.routes) {
          await checkPage(page, group.role, route, shot, opts || {})
        }

        // Quick 390px mobile responsive check on /dashboard
        await page.setViewportSize({ width: 390, height: 844 })
        await checkPage(page, group.role, '/dashboard', `${group.role.toLowerCase()}-mobile-390`, { mobile: true })

        if (pageErrors.length > 0) {
          errorsFound.push({ role: group.role, errors: pageErrors })
          console.log(`WARN [${group.role}] ${pageErrors.length} browser/network error(s)`)
        }
      } finally {
        await context.close()
      }
    }

    const passed = summary.filter((s) => s.ok).length
    const failed = summary.filter((s) => !s.ok).length
    fs.writeFileSync(
      path.join(OUT_DIR, 'summary.json'),
      JSON.stringify({ passed, failed, total: summary.length, errorsFound, summary }, null, 2),
      'utf8'
    )
    console.log(`\n=== DEMO VISUAL WALKTHROUGH COMPLETE: ${passed}/${summary.length} PASSED, ${failed} FAILED, ${errorsFound.length} roles with browser errors ===`)
    if (failed > 0) process.exitCode = 1
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
