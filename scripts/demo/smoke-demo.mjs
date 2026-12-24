/**
 * Dedicated non-destructive smoke checks for the isolated LEAN CUBE local demo
 * environment. It only talks to http://127.0.0.1:3001 and reads the Git-ignored
 * local-backup/demo-credentials.md file. It never touches dev/test databases and
 * never runs destructive test fixtures.
 *
 * Usage:
 *   node scripts/demo/smoke-demo.mjs
 *   node scripts/demo/smoke-demo.mjs --skip-pages   (faster API/login-only rerun)
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const BASE = process.env.DEMO_SMOKE_BASE_URL || 'http://127.0.0.1:3001'
const CREDENTIALS_PATH = path.resolve(process.cwd(), 'local-backup', 'demo-credentials.md')
const SKIP_PAGES = process.argv.includes('--skip-pages')

const results = []
let currentGroup = 'general'

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function check(name, fn) {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log(`PASS ${name}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    results.push({ name, ok: false, error: message })
    console.log(`FAIL ${name}: ${message}`)
  }
}

function section(title) {
  currentGroup = title
  console.log(`\n== ${title} ==`)
}

function parseCredentials() {
  const raw = fs.readFileSync(CREDENTIALS_PATH, 'utf8')
  const accounts = []
  let sectionName = ''
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      sectionName = line
      continue
    }
    if (!line.startsWith('|') || line.includes('---')) continue
    const cells = line.split('|').slice(1, -1).map((c) => c.trim())
    const emailIdx = cells.findIndex((c) => /^`[^`]+@demo\.unihr\.local`$/.test(c))
    if (emailIdx < 0) continue
    const email = cells[emailIdx].slice(1, -1)
    const pwdCell = cells.slice(emailIdx + 1).find((c) => /^`[^`]+`$/.test(c))
    if (!pwdCell) continue
    const password = pwdCell.slice(1, -1)
    const role = cells.find((c) =>
      ['SUPER_ADMIN', 'COMPANY_ADMIN', 'HR', 'EMPLOYEE'].includes(c)
    )
    const isInactiveSection = sectionName.toLowerCase().includes('inactive')
    const label = cells[0].startsWith('`') ? '' : cells[0]
    accounts.push({
      email,
      password,
      role: role || '',
      label,
      active: !isInactiveSection,
    })
  }
  return accounts
}

class DemoSession {
  constructor() {
    this.cookies = new Map()
  }

  async request(pathname, options = {}) {
    const { timeoutMs = 60000, headers: extraHeaders, ...rest } = options
    const headers = new Headers(extraHeaders || {})
    if (this.cookies.size > 0) {
      headers.set(
        'cookie',
        [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      )
    }
    const res = await fetch(`${BASE}${pathname}`, {
      ...rest,
      headers,
      redirect: rest.redirect ?? 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    for (const cookie of setCookies) {
      const [pair] = cookie.split(';')
      const idx = pair.indexOf('=')
      if (idx <= 0) continue
      const name = pair.slice(0, idx).trim()
      const value = pair.slice(idx + 1).trim()
      if (!value) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    return res
  }

  async login(email, password) {
    const csrfRes = await this.request('/api/auth/csrf', { timeoutMs: 30000 })
    const csrf = await csrfRes.json()
    const body = new URLSearchParams({
      csrfToken: csrf.csrfToken,
      email,
      password,
      callbackUrl: `${BASE}/dashboard`,
      json: 'true',
    })
    const loginRes = await this.request('/api/auth/callback/credentials', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      timeoutMs: 60000,
    })
    const sessionRes = await this.request('/api/auth/session', { timeoutMs: 30000 })
    const session = await sessionRes.json()
    return { status: loginRes.status, session }
  }

  async json(pathname, expectedStatus = 200) {
    const res = await this.request(pathname, { timeoutMs: 60000 })
    const text = await res.text()
    let body = null
    try {
      body = JSON.parse(text)
    } catch {}
    if (res.status !== expectedStatus) {
      throw new Error(`${pathname} returned HTTP ${res.status} (expected ${expectedStatus}): ${text.slice(0, 240)}`)
    }
    if (expectedStatus === 200 && body && body.ok !== true) {
      throw new Error(`${pathname} returned ok=${String(body.ok)}: ${text.slice(0, 240)}`)
    }
    return body
  }

  async page(pathname) {
    const res = await this.request(pathname, { timeoutMs: 120000 })
    const text = await res.text()
    return { status: res.status, location: res.headers.get('location') || '', text }
  }
}

const expectedScopes = {
  'superadmin@demo.unihr.local': ['LKE', 'LQS', 'YBW'],
  'admin.lqs@demo.unihr.local': ['LQS'],
  'hr.lqs@demo.unihr.local': ['LQS'],
  'manager.lqs@demo.unihr.local': ['LQS'],
  'employee.lqs@demo.unihr.local': ['LQS'],
  'shared.employee@demo.unihr.local': ['LKE', 'LQS'],
  'admin.lke@demo.unihr.local': ['LKE'],
  'hr.lke@demo.unihr.local': ['LKE'],
  'employee.lke@demo.unihr.local': ['LKE'],
  'admin.ybw@demo.unihr.local': ['YBW'],
  'hr.ybw@demo.unihr.local': ['YBW'],
  'employee.ybw@demo.unihr.local': ['YBW'],
}

const employeeNames = {
  'employee.lqs@demo.unihr.local': 'Krypton Patil',
  'shared.employee@demo.unihr.local': 'Nickel Shinde',
  'employee.lke@demo.unihr.local': 'Zinc Chavan',
  'employee.ybw@demo.unihr.local': 'Copper Kadam',
}

async function main() {
  console.log(`LEAN CUBE demo smoke checks against ${BASE}`)
  const accounts = parseCredentials()
  const activeAccounts = accounts.filter((a) => a.active)
  const inactiveAccounts = accounts.filter((a) => !a.active)
  assert(activeAccounts.length >= 35, `Expected at least 35 active demo logins, found ${activeAccounts.length}`)

  const sessions = new Map()

  section('Health')
  await check('GET /api/health returns {ok:true, db:"up"}', async () => {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(10000) })
    const body = await res.json()
    assert(res.status === 200, `HTTP ${res.status}`)
    assert(body.ok === true && body.db === 'up', `Unexpected body ${JSON.stringify(body)}`)
  })

  section('Authentication (all active roles and additional synthetic logins)')
  await check(`All ${activeAccounts.length} active synthetic accounts can log in`, async () => {
    for (const acc of activeAccounts) {
      const session = new DemoSession()
      const { session: sessionData } = await session.login(acc.email, acc.password)
      const user = sessionData?.user
      assert(user && user.role === acc.role, `${acc.email}: session role mismatch (${JSON.stringify(sessionData)})`)
      sessions.set(acc.email, session)
    }
  })
  await check('Inactive/exited synthetic account is rejected', async () => {
    for (const acc of inactiveAccounts) {
      const session = new DemoSession()
      const { session: sessionData } = await session.login(acc.email, acc.password)
      assert(!sessionData?.user, `Inactive account ${acc.email} unexpectedly logged in`)
    }
  })

  section('Company scope isolation')
  let companyIds = {}
  await check('Superadmin sees all 3 companies; every primary role sees exact scoped companies', async () => {
    const superSession = sessions.get('superadmin@demo.unihr.local')
    const companiesBody = await superSession.json('/api/companies')
    const codes = companiesBody.data.map((c) => c.code).sort()
    assert(JSON.stringify(codes) === JSON.stringify(['LKE', 'LQS', 'YBW']), `Superadmin companies: ${codes.join(',')}`)
    companyIds = Object.fromEntries(companiesBody.data.map((c) => [c.code, c.id]))
    for (const [email, expected] of Object.entries(expectedScopes)) {
      const session = sessions.get(email)
      const body = await session.json('/api/companies')
      const got = body.data.map((c) => c.code).sort()
      assert(JSON.stringify(got) === JSON.stringify(expected), `${email}: expected ${expected.join(',')} got ${got.join(',')}`)
    }
  })

  await check('Employee list is tenant-scoped and cross-company employee queries return 403', async () => {
    const lqs = sessions.get('admin.lqs@demo.unihr.local')
    const lke = sessions.get('admin.lke@demo.unihr.local')
    const ybw = sessions.get('admin.ybw@demo.unihr.local')

    const lqsEmps = await lqs.json('/api/employees')
    const lqsEmails = lqsEmps.data.map((e) => e.user.email)
    assert(lqsEmails.includes('employee.lqs@demo.unihr.local'), 'LQS admin missing LQS employee')
    assert(lqsEmails.includes('shared.employee@demo.unihr.local'), 'LQS admin missing shared employee LQS assignment')
    assert(!lqsEmails.includes('employee.lke@demo.unihr.local'), 'LQS admin saw LKE employee')
    assert(!lqsEmails.includes('employee.ybw@demo.unihr.local'), 'LQS admin saw YBW employee')
    for (const emp of lqsEmps.data) {
      for (const a of emp.assignments) {
        assert(a.company.code === 'LQS', `LQS admin employee ${emp.user.email} leaked ${a.company.code}`)
      }
    }

    const lkeEmps = await lke.json('/api/employees')
    const lkeEmails = lkeEmps.data.map((e) => e.user.email)
    assert(lkeEmails.includes('employee.lke@demo.unihr.local'), 'LKE admin missing LKE employee')
    assert(lkeEmails.includes('shared.employee@demo.unihr.local'), 'LKE admin missing shared employee LKE assignment')
    assert(!lkeEmails.includes('employee.lqs@demo.unihr.local'), 'LKE admin saw LQS employee')
    assert(!lkeEmails.includes('employee.ybw@demo.unihr.local'), 'LKE admin saw YBW employee')

    const ybwEmps = await ybw.json('/api/employees')
    const ybwEmails = ybwEmps.data.map((e) => e.user.email)
    assert(ybwEmails.includes('employee.ybw@demo.unihr.local'), 'YBW admin missing YBW employee')
    assert(!ybwEmails.includes('employee.lqs@demo.unihr.local'), 'YBW admin saw LQS employee')
    assert(!ybwEmails.includes('employee.lke@demo.unihr.local'), 'YBW admin saw LKE employee')

    for (const [session, otherCompany] of [
      [lqs, companyIds.LKE],
      [lke, companyIds.LQS],
      [ybw, companyIds.LQS],
      [sessions.get('hr.lqs@demo.unihr.local'), companyIds.YBW],
    ]) {
      const res = await session.request(`/api/employees?companyId=${otherCompany}`, { timeoutMs: 30000 })
      assert(res.status === 403, `Cross-company /api/employees?companyId expected 403 got ${res.status}`)
    }
  })

  section('Operational module read workflows and tenant isolation')
  await check('Attendance is scoped by company/employee and cross-company query denied', async () => {
    for (const [email, code] of [
      ['admin.lqs@demo.unihr.local', 'LQS'],
      ['admin.lke@demo.unihr.local', 'LKE'],
      ['admin.ybw@demo.unihr.local', 'YBW'],
    ]) {
      const session = sessions.get(email)
      const body = await session.json(`/api/attendance?companyId=${companyIds[code]}&pageSize=100`)
      assert(body.total > 0 && body.data.length > 0, `${email} attendance empty`)
      assert(body.data.every((row) => row.company.code === code), `${email} saw other company attendance`)
    }
    for (const [email, name] of Object.entries(employeeNames)) {
      const body = await sessions.get(email).json('/api/attendance?pageSize=100')
      assert(body.total > 0 && body.data.length > 0, `${email} own attendance empty`)
      assert(body.data.every((row) => row.employee.user.name === name), `${email} saw another employee's attendance`)
    }
    const cross = await sessions.get('admin.lqs@demo.unihr.local').request(`/api/attendance?companyId=${companyIds.LKE}`)
    assert(cross.status === 403, `Cross-company attendance expected 403 got ${cross.status}`)
  })

  await check('Daily work reports are scoped; employees cannot read all reports', async () => {
    for (const [email, code] of [
      ['admin.lqs@demo.unihr.local', 'LQS'],
      ['admin.lke@demo.unihr.local', 'LKE'],
      ['admin.ybw@demo.unihr.local', 'YBW'],
    ]) {
      const session = sessions.get(email)
      const body = await session.json('/api/work-reports?scope=all&pageSize=100')
      assert(body.total > 0 && body.data.length > 0, `${email} work reports empty`)
      assert(body.data.every((row) => row.company.code === code), `${email} saw other company work reports`)
    }
    const emp = sessions.get('employee.lqs@demo.unihr.local')
    const mine = await emp.json('/api/work-reports?pageSize=100')
    assert(mine.total > 0 && mine.data.every((row) => row.employee.user.name === 'Krypton Patil'), 'Employee work report scope leak')
    const forbidden = await emp.request('/api/work-reports?scope=all')
    assert(forbidden.status === 403, `Employee scope=all expected 403 got ${forbidden.status}`)
    const cross = await sessions.get('admin.lqs@demo.unihr.local').request(`/api/work-reports?scope=all&companyId=${companyIds.LKE}`)
    assert(cross.status === 403, `Cross-company work reports expected 403 got ${cross.status}`)
  })

  await check('Leave requests are scoped; own requests visible to employees', async () => {
    for (const [email, code] of [
      ['admin.lqs@demo.unihr.local', 'LQS'],
      ['admin.lke@demo.unihr.local', 'LKE'],
      ['admin.ybw@demo.unihr.local', 'YBW'],
    ]) {
      const session = sessions.get(email)
      const body = await session.json('/api/leaves?scope=all&pageSize=100')
      assert(body.total > 0 && body.data.length > 0, `${email} leave requests empty`)
      assert(body.data.every((row) => row.leaveType.companyId === companyIds[code]), `${email} saw other company leaves`)
    }
    for (const [email, name] of Object.entries(employeeNames)) {
      const body = await sessions.get(email).json('/api/leaves?pageSize=100')
      const expectedMinimum = email === 'shared.employee@demo.unihr.local' ? 1 : 2
      assert(body.total >= expectedMinimum, `${email} own leave requests expected >=${expectedMinimum} got ${body.total}`)
      assert(body.data.every((row) => row.employee.user.name === name), `${email} saw another employee's leave request`)
    }
    const cross = await sessions.get('admin.lqs@demo.unihr.local').request(`/api/leaves?scope=all&companyId=${companyIds.LKE}`)
    assert(cross.status === 403, `Cross-company leaves expected 403 got ${cross.status}`)
  })

  await check('Payroll runs/lines are demo-enabled, scoped and money fields serialize as strings', async () => {
    const admin = sessions.get('admin.lqs@demo.unihr.local')
    const body = await admin.json(`/api/payroll?companyId=${companyIds.LQS}&pageSize=100`)
    assert(body.total > 0 && body.data.length > 0, 'LQS payroll lines empty')
    assert(!body.data.some((row) => row.employee.user.email === 'employee.lke@demo.unihr.local' || row.employee.user.email === 'employee.ybw@demo.unihr.local'), 'Payroll leaked other-company employees')
    assert(body.data.every((row) => typeof row.net === 'string' && typeof row.gross === 'string'), 'Payroll money fields are not strings')
    const emp = sessions.get('employee.lqs@demo.unihr.local')
    const own = await emp.json('/api/payroll?pageSize=100')
    assert(own.total >= 1, 'Employee own paid payslip missing')
    assert(own.data.every((row) => row.employee.user.email === 'employee.lqs@demo.unihr.local' && row.status === 'PAID'), 'Employee payroll visibility leak')
    const cross = await admin.request(`/api/payroll?companyId=${companyIds.LKE}`)
    assert(cross.status === 403, `Cross-company payroll expected 403 got ${cross.status}`)
  })

  await check('Recruitment, performance, assets, training, announcements and notifications return data', async () => {
    const admin = sessions.get('admin.lqs@demo.unihr.local')
    const jobs = await admin.json('/api/jobs')
    assert(Array.isArray(jobs.data) && jobs.data.length > 0, 'LQS jobs empty')
    const assets = await admin.json('/api/assets')
    assert(assets.total > 0 && assets.data.length > 0, 'LQS assets empty')
    const training = await admin.json('/api/training')
    assert(training.total > 0 && training.data.length > 0, 'LQS training empty')
    const announcements = await admin.json('/api/announcements')
    assert(Array.isArray(announcements.data) && announcements.data.length > 0, 'Announcements empty')
    for (const email of Object.keys(expectedScopes)) {
      const session = sessions.get(email)
      const notif = await session.json('/api/notifications')
      assert(notif.total >= 1, `${email} notifications empty`)
    }
    const ybwAdmin = sessions.get('admin.ybw@demo.unihr.local')
    const international = await ybwAdmin.json('/api/announcements')
    assert(
      international.data.every((a) => a.companyId === null || a.companyId === companyIds.YBW),
      'YBW admin saw another company announcement'
    )
    const hr = sessions.get('hr.lqs@demo.unihr.local')
    const reviews = await hr.json('/api/reviews')
    assert(Array.isArray(reviews.data), 'Reviews response invalid')
    const kpis = await hr.json('/api/kpis')
    assert(Array.isArray(kpis.data), 'KPI response invalid')
    const empForbidden = await sessions.get('employee.lqs@demo.unihr.local').request('/api/assets')
    assert(empForbidden.status === 403, `Employee /api/assets expected 403 got ${empForbidden.status}`)
  })

  section('Institute (YBW) data and scope isolation')
  await check('YBW admin sees 24 synthetic students, 5 courses, 6 batches, assessments, fees and placements', async () => {
    const ybw = sessions.get('admin.ybw@demo.unihr.local')
    const students = await ybw.json('/api/students?view=all')
    assert(students.data.length === 24, `Expected 24 students got ${students.data.length}`)
    assert(students.data.every((s) => s.code.startsWith('YBW-DEMO-STU-')), 'Unexpected student code')
    const statuses = new Set(students.data.map((s) => s.status))
    for (const expected of ['PLACED', 'TRAINED', 'IN_TRAINING', 'ENROLLED', 'ENQUIRY', 'DROPPED']) {
      assert(statuses.has(expected), `Missing student status ${expected}`)
    }
    const first = students.data.find((s) => s.code === 'YBW-DEMO-STU-001')
    assert(first && first.status === 'PLACED', 'Expected student YBW-DEMO-STU-001 PLACED')
    assert(first.hasResume === true, 'Expected student resume flag on PLACED student')
    const detail = await ybw.json(`/api/students?id=${first.id}`)
    assert(detail.data.name === 'Aarav Kulkarni', 'Student detail name mismatch')
    assert(Array.isArray(detail.data.enrollments) && detail.data.enrollments.length >= 1, 'Student enrollment missing in detail')
    const resumeReadiness = await ybw.json(`/api/students/${first.id}/resume-readiness`)
    assert(resumeReadiness.ok === true, 'Resume readiness check failed')

    const courses = await ybw.json('/api/courses')
    assert(courses.data.length === 5, `Expected 5 courses got ${courses.data.length}`)
    const batches = await ybw.json('/api/batches')
    assert(batches.data.length === 6, `Expected 6 batches got ${batches.data.length}`)
    const assessments = await ybw.json('/api/assessments')
    assert(assessments.data.length > 0, 'Assessments empty')

    const fees = await ybw.json('/api/fees')
    assert(fees.data.length >= 20, `Expected fee payments got ${fees.data.length}`)
    assert(fees.data.every((p) => p.student.code.startsWith('YBW-DEMO-STU-')), 'Fee payment linked to unexpected student')
    const feeStatuses = new Set(fees.data.map((p) => p.status))
    for (const expected of ['CONFIRMED', 'PENDING', 'BOUNCED']) {
      assert(feeStatuses.has(expected), `Missing fee payment status ${expected}`)
    }
    assert(fees.data.some((p) => p.kind === 'REFUND'), 'Refund payment missing')
    const feeDash = await ybw.json('/api/fees/dashboard')
    assert(feeDash.ok === true, 'Fee dashboard failed')

    const placements = await ybw.json('/api/placements')
    assert(placements.data.length >= 7, `Expected placements got ${placements.data.length}`)
    assert(placements.data.every((p) => p.student.code.startsWith('YBW-DEMO-STU-')), 'Placement linked to unexpected student')
    const referrals = await ybw.json('/api/placements/referrals')
    assert(referrals.total >= 14, `Expected referrals got ${referrals.total}`)
    const placementDash = await ybw.json('/api/placements/dashboard')
    assert(placementDash.ok === true, 'Placement dashboard failed')
    const offers = await ybw.json('/api/placements/offers')
    assert(Array.isArray(offers.data) && offers.data.length >= 8, 'Placement offers missing')
    const followups = await ybw.json('/api/placements/followups')
    assert(Array.isArray(followups.data), 'Placement followups invalid')
  })

  await check('Non-YBW admins and employees are denied institute APIs', async () => {
    for (const email of [
      'admin.lqs@demo.unihr.local',
      'hr.lqs@demo.unihr.local',
      'admin.lke@demo.unihr.local',
      'employee.ybw@demo.unihr.local',
    ]) {
      const session = sessions.get(email)
      for (const pathname of ['/api/students?view=all', '/api/courses', '/api/fees', '/api/placements', '/api/placements/dashboard']) {
        const res = await session.request(pathname, { timeoutMs: 30000 })
        assert(res.status === 403, `${email} ${pathname} expected 403 got ${res.status}`)
      }
    }
  })

  if (!SKIP_PAGES) {
    section('Role-scoped pages (desktop-size server render)')
    await check('Primary accounts load expected pages with HTTP 200 and no server errors', async () => {
      const pagesFor = (email) => {
        const common = ['/dashboard', '/profile', '/announcements', '/salary-zone']
        if (email === 'superadmin@demo.unihr.local') {
          return [
            ...common,
            '/companies', '/accounts', '/employees', '/recruitment', '/payroll', '/attendance',
            '/leaves', '/leaves/approvals', '/work-reports', '/performance', '/assets', '/training',
            '/audit', '/settings/payroll', '/institute/students', '/institute/courses',
            '/institute/assessments', '/institute/fees', '/institute/placements',
          ]
        }
        if (email === 'admin.ybw@demo.unihr.local' || email === 'hr.ybw@demo.unihr.local') {
          const base = [
            ...common,
            '/companies', '/employees', '/recruitment', '/payroll', '/attendance',
            '/work-reports', '/performance', '/assets', '/training', '/audit',
            '/institute/students', '/institute/courses', '/institute/assessments',
            '/institute/fees', '/institute/placements',
          ]
          if (email.startsWith('admin.')) base.push('/leaves', '/leaves/approvals', '/settings/payroll')
          return base
        }
        if (email.startsWith('admin.') || email === 'manager.lqs@demo.unihr.local') {
          return [
            ...common,
            '/companies', '/employees', '/recruitment', '/payroll', '/attendance',
            '/leaves', '/leaves/approvals', '/work-reports', '/performance', '/assets',
            '/training', '/audit', '/settings/payroll',
          ]
        }
        if (email.startsWith('hr.')) {
          return [
            ...common,
            '/companies', '/employees', '/recruitment', '/payroll', '/attendance',
            '/leaves', '/work-reports', '/performance', '/assets', '/training', '/audit',
          ]
        }
        return [...common, '/attendance', '/leaves', '/work-reports', '/performance', '/payroll']
      }

      for (const email of Object.keys(expectedScopes)) {
        const session = sessions.get(email)
        for (const pathname of pagesFor(email)) {
          const { status, text } = await session.page(pathname)
          assert(status === 200, `${email} ${pathname} returned HTTP ${status}`)
          assert(!/Application error|Internal Server Error/i.test(text), `${email} ${pathname} returned an error page`)
        }
      }
    })

    await check('Restricted routes redirect to /dashboard (company mail disabled, institute isolated, employee admin pages)', async () => {
      const redirectCases = [
        ['admin.lqs@demo.unihr.local', '/institute/students', '/dashboard'],
        ['hr.lqs@demo.unihr.local', '/institute/students', '/dashboard'],
        ['admin.lqs@demo.unihr.local', '/company-mail', '/dashboard'],
        ['employee.lqs@demo.unihr.local', '/employees', '/dashboard'],
        ['employee.lqs@demo.unihr.local', '/institute/students', '/dashboard'],
        ['hr.lqs@demo.unihr.local', '/leaves/approvals', '/dashboard'],
        ['hr.lqs@demo.unihr.local', '/settings/payroll', '/dashboard'],
      ]
      for (const [email, pathname, target] of redirectCases) {
        const session = sessions.get(email)
        const { status, location } = await session.page(pathname)
        assert(status >= 300 && status < 400, `${email} ${pathname} expected redirect got HTTP ${status}`)
        assert(location.includes(target), `${email} ${pathname} redirected to ${location} instead of ${target}`)
      }
    })
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\nSummary [${currentGroup}]: ${results.length - failed.length}/${results.length} checks passed.`)
  if (failed.length > 0) {
    console.error('Failures:')
    for (const f of failed) {
      console.error(`- ${f.name}: ${f.error}`)
    }
    process.exit(1)
  }
  process.exit(0)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err))
  process.exit(1)
})
