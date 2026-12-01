/**
 * READ-ONLY login diagnostic for the seeded UniHR accounts.
 *
 * For every expected account it reports, row by row:
 *   - does the User row exist
 *   - is it active (User.isActive)
 *   - does the stored scrypt hash match the seed password
 *   - does it have the expected administrative scope / employment / student link
 *
 * This script only runs SELECTs. It never writes, updates, deletes or hashes
 * anything back into the database.
 *
 * USAGE (PowerShell, from X:\LEAN-HRM)
 *   $env:DATABASE_URL = "postgresql://unihr:unihr@localhost:5432/unihr?schema=public&sslmode=disable"
 *   npx tsx scripts/check-role-logins.ts
 *
 * Optional password overrides if the seeds were run with different values:
 *   $env:CHECK_SEED_PASSWORD = "..."
 *   $env:CHECK_ROLE_PASSWORD = "..."
 */

import { PrismaClient, Prisma } from '@prisma/client'
import { verifyPassword } from '../src/lib/password'

const prisma = new PrismaClient()

const SEED_PASSWORD = process.env.CHECK_SEED_PASSWORD ?? 'Password@123'
const ROLE_PASSWORD = process.env.CHECK_ROLE_PASSWORD ?? 'UniHR@2026'

type LinkExpectation =
  | { kind: 'global' }
  | { kind: 'admin'; codes: string[] }
  | { kind: 'employee'; codes: string[] }
  | { kind: 'student'; codes: string[] }

type ExpectedAccount = {
  email: string
  role: string
  links: LinkExpectation[]
}

type AccountGroup = {
  title: string
  password: string
  accounts: ExpectedAccount[]
}

// Must stay in sync with prisma/seed.ts
const SEED_ACCOUNTS: ExpectedAccount[] = [
  { email: 'superadmin1@unihr.com', role: 'SUPER_ADMIN', links: [{ kind: 'global' }] },
  { email: 'admin1@unihr.com', role: 'COMPANY_ADMIN', links: [{ kind: 'admin', codes: ['ALPHA'] }] },
  { email: 'hr1@unihr.com', role: 'HR', links: [{ kind: 'admin', codes: ['ALPHA'] }] },
  { email: 'manager1@unihr.com', role: 'MANAGER', links: [{ kind: 'employee', codes: ['ALPHA'] }] },
  { email: 'employee1@unihr.com', role: 'EMPLOYEE', links: [{ kind: 'employee', codes: ['ALPHA'] }] },
  { email: 'employee2@unihr.com', role: 'EMPLOYEE', links: [{ kind: 'employee', codes: ['ALPHA'] }] },
  { email: 'admin2@unihr.com', role: 'COMPANY_ADMIN', links: [{ kind: 'admin', codes: ['BETA'] }] },
  { email: 'hr2@unihr.com', role: 'HR', links: [{ kind: 'admin', codes: ['BETA'] }] },
  { email: 'manager2@unihr.com', role: 'MANAGER', links: [{ kind: 'employee', codes: ['BETA'] }] },
  { email: 'employee3@unihr.com', role: 'EMPLOYEE', links: [{ kind: 'employee', codes: ['BETA'] }] },
  { email: 'employee4@unihr.com', role: 'EMPLOYEE', links: [{ kind: 'employee', codes: ['ALPHA', 'BETA'] }] },
  { email: 'student1@unihr.com', role: 'STUDENT', links: [{ kind: 'student', codes: ['YBW'] }] },
  { email: 'student2@unihr.com', role: 'STUDENT', links: [{ kind: 'student', codes: ['YBW'] }] },
]

// Must stay in sync with scripts/seed-role-accounts.ts (v2 is adaptive:
// primary = oldest NORMAL company, secondary = next NORMAL, institute = oldest INSTITUTE).
// HR is one account per company (admin scope + employee assignment on that same company);
// cadmin gets an admin scope on every company.
function buildRoleAccounts(companies: Array<{ code: string; type: string }>): ExpectedAccount[] {
  const normals = companies.filter((c) => c.type === 'NORMAL').map((c) => c.code)
  const institute = companies.find((c) => c.type === 'INSTITUTE')?.code
  const primary = normals[0] ?? 'LQS'
  const secondary = normals[1] ?? primary
  const instituteCodes = institute ? [institute] : []
  return [
    { email: 'superadmin@unihr.test', role: 'SUPER_ADMIN', links: [{ kind: 'global' }] },
    {
      email: 'cadmin@unihr.test',
      role: 'COMPANY_ADMIN',
      links: [
        { kind: 'admin', codes: uniqueSorted(companies.map((c) => c.code)) },
        { kind: 'employee', codes: [primary] },
      ],
    },
    {
      email: 'hr.alpha@unihr.test',
      role: 'HR',
      links: [
        { kind: 'admin', codes: [primary] },
        { kind: 'employee', codes: [primary] },
      ],
    },
    {
      email: 'hr.beta@unihr.test',
      role: 'HR',
      links: [
        { kind: 'admin', codes: [secondary] },
        { kind: 'employee', codes: [secondary] },
      ],
    },
    {
      email: 'hr.ybw@unihr.test',
      role: 'HR',
      links: [
        { kind: 'admin', codes: instituteCodes },
        { kind: 'employee', codes: instituteCodes },
      ],
    },
    { email: 'manager@unihr.test', role: 'MANAGER', links: [{ kind: 'employee', codes: [primary] }] },
    { email: 'employee@unihr.test', role: 'EMPLOYEE', links: [{ kind: 'employee', codes: [primary] }] },
    { email: 'employee2@unihr.test', role: 'EMPLOYEE', links: [{ kind: 'employee', codes: [primary] }] },
    { email: 'student@unihr.test', role: 'STUDENT', links: [{ kind: 'student', codes: instituteCodes }] },
  ]
}

const userInclude = {
  employee: {
    include: {
      assignments: { include: { company: { select: { code: true } } } },
    },
  },
  student: { include: { company: { select: { code: true } } } },
  companyScopes: { include: { company: { select: { code: true } } } },
} satisfies Prisma.UserInclude

type CheckedUser = Prisma.UserGetPayload<{ include: typeof userInclude }>

type LinkResult = {
  ok: boolean
  display: string
  reason?: string
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values)).sort()
}

function compareCodes(expected: string[], actual: string[]): { ok: boolean; reason?: string } {
  const want = uniqueSorted(expected)
  const got = uniqueSorted(actual)
  if (want.length === got.length && want.every((code, i) => code === got[i])) {
    return { ok: true }
  }
  return { ok: false, reason: `expected [${want.join(',')}], got [${got.join(',') || 'none'}]` }
}

function checkLink(link: LinkExpectation, user: CheckedUser): LinkResult {
  switch (link.kind) {
    case 'global':
      return { ok: true, display: 'global' }

    case 'admin': {
      const codes = uniqueSorted(user.companyScopes.map((s) => s.company.code))
      const result = compareCodes(link.codes, codes)
      return { ok: result.ok, display: codes.join(',') || 'none', reason: result.reason }
    }

    case 'employee': {
      const codes = uniqueSorted(
        (user.employee?.assignments ?? []).map((a) => a.company.code)
      )
      const result = compareCodes(link.codes, codes)
      return {
        ok: result.ok,
        display: codes.map((code) => `emp:${code}`).join(',') || 'none',
        reason: result.reason,
      }
    }

    case 'student': {
      const codes = user.student ? [user.student.company.code] : []
      const result = compareCodes(link.codes, codes)
      return {
        ok: result.ok,
        display: codes.map((code) => `stu:${code}`).join(',') || 'none',
        reason: result.reason,
      }
    }
  }
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length)
}

async function main() {
  const dbRow = (await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`)[0]
  const dbName = dbRow?.db ?? 'unknown'

  const users = await prisma.user.findMany({ include: userInclude })
  const byEmail = new Map<string, CheckedUser>(users.map((u) => [u.email.toLowerCase(), u]))

  const companies = await prisma.company.findMany({
    orderBy: { createdAt: 'asc' },
    select: { code: true, type: true },
  })
  const normals = companies.filter((c) => c.type === 'NORMAL').map((c) => c.code)
  const institute = companies.find((c) => c.type === 'INSTITUTE')?.code
  const groups: AccountGroup[] = [
    { title: 'prisma/seed.ts accounts', password: SEED_PASSWORD, accounts: SEED_ACCOUNTS },
    { title: 'scripts/seed-role-accounts.ts accounts (v2 adaptive)', password: ROLE_PASSWORD, accounts: buildRoleAccounts(companies) },
  ]

  console.log('')
  console.log(`Target database : ${dbName}`)
  console.log('Mode            : READ-ONLY (SELECTs only, nothing is written)')
  console.log(`Accounts in DB  : ${users.length}`)
  console.log(`Role-account companies: primary=${normals[0] ?? 'none'} secondary=${normals[1] ?? normals[0] ?? 'none'} institute=${institute ?? 'none'}`)
  console.log('')

  let okCount = 0
  let problemCount = 0
  const seen = new Set<string>()

  const roleWidth = 15
  const emailWidth = 28
  const userWidth = 8
  const activeWidth = 8
  const passwordWidth = 10
  const linkWidth = 30

  for (const group of groups) {
    console.log(`=== ${group.title} (password: ${group.password}) ===`)
    console.log(
      pad('ROLE', roleWidth) +
        pad('EMAIL', emailWidth) +
        pad('USER', userWidth) +
        pad('ACTIVE', activeWidth) +
        pad('PASSWORD', passwordWidth) +
        pad('SCOPE/LINK', linkWidth) +
        'STATUS'
    )

    for (const expected of group.accounts) {
      seen.add(expected.email.toLowerCase())
      const user = byEmail.get(expected.email.toLowerCase())

      if (!user) {
        problemCount++
        console.log(
          pad(expected.role, roleWidth) +
            pad(expected.email, emailWidth) +
            pad('MISSING', userWidth) +
            pad('-', activeWidth) +
            pad('-', passwordWidth) +
            pad('-', linkWidth) +
            'PROBLEM (no User row)'
        )
        continue
      }

      const problems: string[] = []

      if (user.role !== expected.role) {
        problems.push(`role is ${user.role}, expected ${expected.role}`)
      }
      if (!user.isActive) {
        problems.push('inactive')
      }

      const passwordOk = verifyPassword(group.password, user.passwordHash)
      if (!passwordOk) {
        problems.push('password does not match seed password')
      }

      const linkResults = expected.links.map((l) => checkLink(l, user))
      for (const link of linkResults) {
        if (!link.ok) {
          problems.push(`scope/link ${link.reason ?? 'missing'}`)
        }
      }
      const linkDisplay = linkResults.map((r) => r.display).join(' + ')

      if (problems.length === 0) {
        okCount++
      } else {
        problemCount++
      }

      console.log(
        pad(expected.role, roleWidth) +
          pad(expected.email, emailWidth) +
          pad('found', userWidth) +
          pad(user.isActive ? 'yes' : 'NO', activeWidth) +
          pad(passwordOk ? 'ok' : 'WRONG', passwordWidth) +
          pad(linkDisplay, linkWidth) +
          (problems.length === 0 ? 'OK' : `PROBLEM (${problems.join('; ')})`)
      )
    }

    console.log('')
  }

  const extras = users.filter((u) => !seen.has(u.email.toLowerCase()))
  if (extras.length > 0) {
    console.log('=== Users in the database that are not in either expected list ===')
    for (const user of extras) {
      const scopes = uniqueSorted(user.companyScopes.map((s) => s.company.code)).join(',') || 'none'
      const assignments = uniqueSorted((user.employee?.assignments ?? []).map((a) => a.company.code))
      const links = [
        scopes !== 'none' ? `admin:${scopes}` : '',
        assignments.length ? `emp:${assignments.join(',')}` : '',
        user.student ? `stu:${user.student.company.code}` : '',
      ].filter(Boolean).join(' ')
      console.log(
        `  ${pad(user.role, roleWidth)}${pad(user.email, emailWidth)}` +
          `${user.isActive ? 'active' : 'INACTIVE'}  ${links || 'no links'}`
      )
    }
    console.log('')
  }

  console.log(`Summary: ${okCount} OK, ${problemCount} PROBLEM, ${users.length} users in DB`)
  if (problemCount > 0) {
    console.log('One or more expected accounts cannot log in exactly as configured.')
    process.exitCode = 1
  }
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
