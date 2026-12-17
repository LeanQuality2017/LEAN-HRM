/**
 * Test-only role account seeder for UniHR — v2 (adaptive).
 *
 * v2 changes vs v1:
 *  - DOES NOT create companies. It reuses the companies already in your database,
 *    so your 3 companies stay 3.
 *  - Picks one NORMAL company as the primary, one NORMAL as the secondary
 *    (for cross-tenant tests), and one INSTITUTE for the student account.
 *  - If a NORMAL company does not exist it creates one (only then).
 *  - Employee codes are allocated against what is already in the database,
 *    so no unique-collision failures.
 *
 * SAFETY
 *  - Refuses unless NODE_ENV is explicitly 'development' or 'test' (and APP_ENV/VERCEL_ENV !== 'production')
 *  - Refuses unless ALLOW_DEMO_SEED=true and SEED_ROLE_ACCOUNTS=true
 *  - Refuses unless DATABASE_URL targets an explicit non-production host, port, database, and user (never bare 'unihr')
 *  - Idempotent: re-running resets the password, never duplicates, preserves existing LeaveBalance.credited
 *
 * USAGE (PowerShell, from X:\LEAN-HRM)
 *   $env:NODE_ENV = "development"
 *   $env:ALLOW_DEMO_SEED = "true"
 *   $env:SEED_ROLE_ACCOUNTS = "true"
 *   $env:DATABASE_URL = "postgresql://unihr:unihr@localhost:5432/unihr_demo?schema=public&sslmode=disable"
 *   npx tsx scripts/seed-role-accounts.ts
 */

import { PrismaClient, Prisma } from '@prisma/client'
import { randomBytes, scryptSync } from 'crypto'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { LEAVE_ACCRUAL_ENTRY_TYPE } from '../src/lib/constants'

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

const ALLOWED_SEED_NODE_ENVS = new Set(['development', 'test'])
const ALLOWED_ROLE_SEED_HOSTS = new Set(['localhost', '127.0.0.1'])
const ALLOWED_ROLE_SEED_PORTS = new Set(['5432', '5433'])
const ALLOWED_ROLE_SEED_USERS = new Set(['unihr', 'unihr_tester'])
const ALLOWED_ROLE_SEED_DB_PATTERN = /^(unihr_(test|demo|ui)|[a-z0-9_]+_demo)$/

export function assertRoleSeedEnvironment(
  env: Record<string, string | undefined> = process.env
): void {
  const nodeEnv = env.NODE_ENV?.trim()
  if (!nodeEnv || !ALLOWED_SEED_NODE_ENVS.has(nodeEnv)) {
    throw new Error(
      `FATAL: refusing to seed role accounts when NODE_ENV=${nodeEnv ?? 'unset'} (only development or test allowed).`
    )
  }
  if (
    env.APP_ENV?.trim().toLowerCase() === 'production' ||
    env.VERCEL_ENV?.trim().toLowerCase() === 'production'
  ) {
    throw new Error('FATAL: refusing to seed role accounts in production.')
  }
  if (env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('FATAL: set ALLOW_DEMO_SEED=true to run this script.')
  }
  if (env.SEED_ROLE_ACCOUNTS !== 'true') {
    throw new Error('FATAL: set SEED_ROLE_ACCOUNTS=true to run this script.')
  }
}

export function assertRoleSeedDatabaseName(dbName: string): void {
  if (!ALLOWED_ROLE_SEED_DB_PATTERN.test(dbName)) {
    throw new Error(`FATAL: database "${dbName}" is not allowlisted for role account seeding.`)
  }
}

export function assertRoleSeedUser(dbUser: string): void {
  if (!ALLOWED_ROLE_SEED_USERS.has(dbUser)) {
    throw new Error(`FATAL: user "${dbUser || '(empty)'}" is not allowlisted for role account seeding.`)
  }
}

export function assertRoleSeedConnectedTarget(
  connected: { dbName: string; dbUser: string },
  targetUrl: { database: string; user: string }
): void {
  assertRoleSeedDatabaseName(connected.dbName)
  if (connected.dbName !== targetUrl.database) {
    throw new Error(
      `FATAL: connected database "${connected.dbName}" does not match DATABASE_URL database "${targetUrl.database}".`
    )
  }
  assertRoleSeedUser(connected.dbUser)
  if (connected.dbUser !== targetUrl.user) {
    throw new Error(
      `FATAL: connected user "${connected.dbUser}" does not match DATABASE_URL user "${targetUrl.user}".`
    )
  }
}

export function assertRoleSeedDatabaseUrl(rawUrl: string | undefined): {
  host: string
  port: string
  database: string
  user: string
} {
  const trimmed = rawUrl?.trim()
  if (!trimmed) {
    throw new Error('FATAL: DATABASE_URL is required and must target an allowlisted non-production database.')
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('FATAL: DATABASE_URL is not a valid URL.')
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(`FATAL: DATABASE_URL protocol "${parsed.protocol}" is not allowed.`)
  }

  const host = parsed.hostname.toLowerCase()
  const port = parsed.port || '5432'
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''))
  const user = decodeURIComponent(parsed.username)

  if (!ALLOWED_ROLE_SEED_HOSTS.has(host)) {
    throw new Error(`FATAL: DATABASE_URL host "${host}" is not in the non-production allowlist.`)
  }
  if (!ALLOWED_ROLE_SEED_PORTS.has(port)) {
    throw new Error(`FATAL: DATABASE_URL port "${port}" is not in the non-production allowlist.`)
  }
  if (!ALLOWED_ROLE_SEED_USERS.has(user)) {
    throw new Error(`FATAL: DATABASE_URL user "${user || '(empty)'}" is not in the non-production allowlist.`)
  }
  assertRoleSeedDatabaseName(database)

  return { host, port, database, user }
}

export function assertRoleSeedTarget(
  env: Record<string, string | undefined> = process.env
): { host: string; port: string; database: string; user: string } {
  assertRoleSeedEnvironment(env)
  return assertRoleSeedDatabaseUrl(env.DATABASE_URL)
}

const PASSWORD = 'UniHR@2026'

type CompanySlot = 'primary' | 'secondary' | 'institute'

type Spec = {
  role: string
  name: string
  email: string
  designation: string
  baseSalary: number
  isEmployee: boolean
  managerRole?: string
  // 'all' = UserCompanyScope on every existing company; a CompanySlot = that one company only
  scope: 'all' | 'none' | CompanySlot
  // Which company the Employee row is assigned to (defaults to 'primary')
  company?: CompanySlot
  payslip: boolean
}

const SPECS: Spec[] = [
  { role: 'SUPER_ADMIN',   name: 'Nithish Super Admin', email: 'superadmin@unihr.test', designation: 'Managing Director',  baseSalary: 250000, isEmployee: true,  scope: 'none',    payslip: true },
  { role: 'COMPANY_ADMIN', name: 'Anjali Company Admin', email: 'cadmin@unihr.test',    designation: 'Business Head',      baseSalary: 150000, isEmployee: true,  managerRole: 'SUPER_ADMIN',    scope: 'all',      payslip: true },
  { role: 'HR',            name: 'Priya HR',            email: 'hr.alpha@unihr.test',   designation: 'HR Manager',         baseSalary: 90000,  isEmployee: true,  managerRole: 'COMPANY_ADMIN',  scope: 'primary',  company: 'primary',   payslip: true },
  { role: 'HR',            name: 'Deepa HR',            email: 'hr.beta@unihr.test',    designation: 'HR Manager',         baseSalary: 90000,  isEmployee: true,  managerRole: 'COMPANY_ADMIN',  scope: 'secondary', company: 'secondary', payslip: true },
  { role: 'HR',            name: 'Yamuna HR',           email: 'hr.ybw@unihr.test',     designation: 'HR Manager',         baseSalary: 90000,  isEmployee: true,  managerRole: 'COMPANY_ADMIN',  scope: 'institute', company: 'institute', payslip: true },
  { role: 'MANAGER',       name: 'Ravi Manager',         email: 'manager@unihr.test',   designation: 'Operations Manager', baseSalary: 75000,  isEmployee: true,  managerRole: 'COMPANY_ADMIN',  scope: 'none',     payslip: true },
  { role: 'EMPLOYEE',      name: 'Karthik Employee',     email: 'employee@unihr.test',  designation: 'Field Executive',    baseSalary: 35000,  isEmployee: true,  managerRole: 'MANAGER',        scope: 'none',     payslip: true },
  { role: 'EMPLOYEE',      name: 'Lakshmi Employee 2',   email: 'employee2@unihr.test', designation: 'Accounts Assistant', baseSalary: 28000,  isEmployee: true,  managerRole: 'MANAGER',        scope: 'none',     payslip: false },
  { role: 'STUDENT',       name: 'Suresh Student',       email: 'student@unihr.test',   designation: 'Trainee',            baseSalary: 0,      isEmployee: false, scope: 'none',     payslip: false },
]

const d = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day))

async function nextEmployeeCode(prisma: PrismaClient, prefix: string): Promise<string> {
  for (let i = 1001; i < 9999; i++) {
    const code = `${prefix}${String(i).padStart(4, '0')}`
    const hit = await prisma.employee.findUnique({ where: { employeeCode: code } })
    if (!hit) return code
  }
  throw new Error('no free employee code')
}

function ensureGeneralShift(prisma: PrismaClient, companyId: string) {
  return prisma.shift.upsert({
    where: { companyId_name: { companyId, name: 'General Shift' } },
    update: {},
    create: {
      companyId,
      name: 'General Shift',
      startTime: '09:30',
      endTime: '18:30',
      breakMinutes: 60,
      graceMinutes: 15,
      isDefault: true,
      weekoffMultiplier: new Prisma.Decimal('2.00'),
    },
  })
}

export const ROLE_SEED_LEAVE_DEFS = [
  { name: 'Casual Leave', days: 12, unpaid: false },
  { name: 'Sick Leave', days: 8, unpaid: false },
  { name: 'Earned Leave', days: 15, unpaid: false },
  { name: 'Loss of Pay', days: 0, unpaid: true },
] as const

export interface SeedLeaveTxClient {
  $queryRaw?: Prisma.TransactionClient['$queryRaw']
  leaveType: {
    upsert: Prisma.TransactionClient['leaveType']['upsert']
  }
  leaveBalance: {
    findUnique: Prisma.TransactionClient['leaveBalance']['findUnique']
    create: Prisma.TransactionClient['leaveBalance']['create']
  }
  leaveAccrualLedger: {
    findMany: Prisma.TransactionClient['leaveAccrualLedger']['findMany']
    create: Prisma.TransactionClient['leaveAccrualLedger']['create']
  }
}

export interface SeedLeaveClient {
  $transaction: <T>(fn: (tx: SeedLeaveTxClient) => Promise<T>) => Promise<T>
}

export interface SeedLeaveBalancesResult {
  createdBalances: number
  createdOpeningEntries: number
  preservedBalances: number
}

export async function seedRoleLeaveBalances(params: {
  client: SeedLeaveClient
  assignments: Array<{ companyId: string; employeeId: string }>
  year?: number
  env?: Record<string, string | undefined>
}): Promise<SeedLeaveBalancesResult> {
  const { client, assignments, year = new Date().getUTCFullYear(), env = process.env } = params
  assertRoleSeedTarget(env)

  const employeesByCompany = new Map<string, string[]>()
  for (const { companyId, employeeId } of assignments) {
    const list = employeesByCompany.get(companyId) ?? []
    if (!list.includes(employeeId)) list.push(employeeId)
    employeesByCompany.set(companyId, list)
  }

  return client.$transaction(async (tx) => {
    let createdBalances = 0
    let createdOpeningEntries = 0
    let preservedBalances = 0

    for (const [companyId, employeeIds] of employeesByCompany.entries()) {
      for (const def of ROLE_SEED_LEAVE_DEFS) {
        const lt = await tx.leaveType.upsert({
          where: { companyId_name: { companyId, name: def.name } },
          update: {},
          create: { companyId, name: def.name, daysPerYear: def.days, isUnpaid: def.unpaid },
        })
        if (def.unpaid) continue

        const seededCredited = new Prisma.Decimal(def.days.toFixed(2))

        for (const employeeId of employeeIds) {
          if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`
              SELECT id FROM "LeaveBalance"
              WHERE "employeeId" = ${employeeId} AND "leaveTypeId" = ${lt.id} AND "year" = ${year}
              FOR UPDATE
            `
          }

          const existingBalance = await tx.leaveBalance.findUnique({
            where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: lt.id, year } },
            select: { id: true, credited: true, lastAccruedMonth: true },
          })

          const ledgerEntries = await tx.leaveAccrualLedger.findMany({
            where: { employeeId, leaveTypeId: lt.id, year },
            select: { id: true, entryType: true, deltaDays: true },
          })

          const ledgerSum = ledgerEntries.reduce(
            (acc, entry) => acc.plus(new Prisma.Decimal(entry.deltaDays.toString())),
            new Prisma.Decimal('0.00')
          )
          const openingEntries = ledgerEntries.filter(
            (entry) => entry.entryType === LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY
          )
          const accrualEntries = ledgerEntries.filter(
            (entry) => entry.entryType === LEAVE_ACCRUAL_ENTRY_TYPE.ACCRUAL
          )

          if (!existingBalance) {
            if (ledgerEntries.length > 0) {
              throw new Error(
                `Mismatched ledger state for employee ${employeeId} leaveType ${lt.id} year ${year}: ${ledgerEntries.length} ledger entry(ies) exist without a LeaveBalance row.`
              )
            }

            await tx.leaveBalance.create({
              data: {
                employeeId,
                leaveTypeId: lt.id,
                year,
                credited: seededCredited,
                carriedForward: new Prisma.Decimal('0.00'),
                used: new Prisma.Decimal('0.00'),
                lapsed: new Prisma.Decimal('0.00'),
              },
            })
            createdBalances++

            await tx.leaveAccrualLedger.create({
              data: {
                companyId,
                employeeId,
                leaveTypeId: lt.id,
                year,
                month: 0,
                entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
                deltaDays: seededCredited,
                reason: 'Role account seed opening balance',
                runId: null,
                actorUserId: null,
              },
            })
            createdOpeningEntries++
            continue
          }

          const existingCredited = new Prisma.Decimal(
            existingBalance.credited.toString()
          ).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)

          if (openingEntries.length > 1) {
            throw new Error(
              `Ambiguous ledger state for employee ${employeeId} leaveType ${lt.id} year ${year}: found ${openingEntries.length} OPENING_LEGACY entries.`
            )
          }
          if (accrualEntries.length > 0 && openingEntries.length === 0) {
            throw new Error(
              `Ambiguous ledger state for employee ${employeeId} leaveType ${lt.id} year ${year}: ACCRUAL entries exist without an OPENING_LEGACY entry.`
            )
          }
          if (
            ledgerEntries.length === 0 &&
            (existingCredited.greaterThan(0) || existingBalance.lastAccruedMonth !== null)
          ) {
            throw new Error(
              `Mismatched ledger state for employee ${employeeId} leaveType ${lt.id} year ${year}: existing LeaveBalance (credited=${existingCredited.toFixed(2)}, lastAccruedMonth=${existingBalance.lastAccruedMonth}) has no OPENING_LEGACY ledger entry; refusing to silently snapshot.`
            )
          }
          if (!ledgerSum.equals(existingCredited)) {
            throw new Error(
              `Mismatched ledger state for employee ${employeeId} leaveType ${lt.id} year ${year}: LeaveBalance.credited=${existingCredited.toFixed(2)} does not match ledger sum=${ledgerSum.toFixed(2)}.`
            )
          }

          preservedBalances++
        }
      }
    }

    return { createdBalances, createdOpeningEntries, preservedBalances }
  })
}

async function main() {
  const targetUrl = assertRoleSeedTarget(process.env)

  const prisma = new PrismaClient()
  try {
    const connRows = await prisma.$queryRaw<Array<{ db: string; usr: string }>>`
      SELECT current_database() AS db, current_user AS usr
    `
    const dbName = connRows[0]?.db ?? ''
    const dbUser = connRows[0]?.usr ?? ''
    assertRoleSeedConnectedTarget({ dbName, dbUser }, targetUrl)
    console.log(`Target database : ${dbUser}@${targetUrl.host}:${targetUrl.port}/${dbName}`)

  // ---------- 1. Reuse existing companies (never invent extras) ----------
  const all = await prisma.company.findMany({ orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })
  const normals = all.filter((c) => c.type === 'NORMAL')
  const institutes = all.filter((c) => c.type === 'INSTITUTE')

  // Index-based selection is unsafe because seed companies can be created in the same millisecond, so createdAt ties.
  let primary = normals.find((c) => c.code === 'LQS') ?? normals[0]
  let secondary = normals.find((c) => c.code === 'LKE') ?? normals.find((c) => c.id !== primary?.id)
  const institute = institutes.find((c) => c.code === 'YBW') ?? institutes[0]

  if (!primary) {
    console.log('No NORMAL company found — creating one.')
    primary = await prisma.company.create({
      data: { name: 'LeanQuality Solutions India Pvt. Ltd.', code: 'LQS', type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
    })
  }
  if (!secondary) {
    console.log('Only one NORMAL company found — using it for both scopes.')
    secondary = primary
  }

  // Ensure any existing company with empty weeklyOffDays gets [0] (Sunday) idempotently
  for (const c of all) {
    if (!c.weeklyOffDays || c.weeklyOffDays.length === 0) {
      await prisma.company.update({
        where: { id: c.id },
        data: { weeklyOffDays: [0] },
      })
    }
  }

  console.log(`Companies in DB : ${all.length} (${normals.length} NORMAL, ${institutes.length} INSTITUTE)`)
  console.log(`  primary       : ${primary.code} ${primary.name}`)
  console.log(`  secondary     : ${secondary.code} ${secondary.name}`)
  console.log(`  institute     : ${institute ? `${institute.code} ${institute.name}` : 'none'}`)

  const slots: Record<CompanySlot, { id: string; code: string } | undefined> = { primary, secondary, institute }
  function companyForSlot(slot: CompanySlot): { id: string; code: string } {
    const c = slots[slot]
    if (!c) throw new Error(`No company available for slot "${slot}"`)
    return c
  }

  // ---------- 2. Pay rule on the primary company (payroll needs it) ----------
  await prisma.companyPayRule.upsert({
    where: { companyId: primary.id },
    update: {},
    create: {
      companyId: primary.id,
      workingDaysBasis: 'CALENDAR',
      otMultiplier: new Prisma.Decimal('1.50'),
      payrollCutoffDay: 25,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      regularisationWindowDays: 30,
      lopDeductionMode: 'GROSS',
    },
  })

  // ---------- 3. Holidays on the primary company ----------
  // (A "General Shift" is ensured per assigned company when employees are created below.)

  const hol = [
    { date: d(2026, 1, 26), name: 'Republic Day' },
    { date: d(2026, 3, 4), name: 'Holi' },
    { date: d(2026, 8, 15), name: 'Independence Day' },
    { date: d(2026, 10, 2), name: 'Gandhi Jayanti' },
  ]
  for (const h of hol) {
    await prisma.holiday.upsert({
      where: { companyId_date: { companyId: primary.id, date: h.date } },
      update: {},
      create: { companyId: primary.id, date: h.date, name: h.name, isOptional: false },
    })
  }

  // ---------- 4. Users + employees ----------
  const userId: Record<string, string> = {}
  const empId: Record<string, string> = {}

  for (const spec of SPECS) {
    const passwordHash = hashPassword(PASSWORD)
    const user = await prisma.user.upsert({
      where: { email: spec.email },
      update: { name: spec.name, role: spec.role, passwordHash, isActive: true },
      create: { email: spec.email, name: spec.name, role: spec.role, passwordHash, isActive: true },
    })
    userId[spec.email] = user.id

    if (spec.scope === 'all') {
      for (const c of all) {
        await prisma.userCompanyScope.upsert({
          where: { userId_companyId: { userId: user.id, companyId: c.id } },
          update: {},
          create: { userId: user.id, companyId: c.id },
        })
      }
    } else if (spec.scope !== 'none') {
      const target = companyForSlot(spec.scope)
      await prisma.userCompanyScope.upsert({
        where: { userId_companyId: { userId: user.id, companyId: target.id } },
        update: {},
        create: { userId: user.id, companyId: target.id },
      })
    }

    if (!spec.isEmployee) continue

    const target = companyForSlot(spec.company ?? 'primary')

    const existing = await prisma.employee.findUnique({ where: { userId: user.id } })
    const code = existing ? existing.employeeCode : await nextEmployeeCode(prisma, target.code.slice(0, 3).toUpperCase())

    const employee = existing
      ? await prisma.employee.update({
          where: { id: existing.id },
          data: { designation: spec.designation, baseSalary: new Prisma.Decimal(spec.baseSalary.toFixed(2)), status: 'ACTIVE' },
        })
      : await prisma.employee.create({
          data: {
            userId: user.id,
            employeeCode: code,
            designation: spec.designation,
            baseSalary: new Prisma.Decimal(spec.baseSalary.toFixed(2)),
            status: 'ACTIVE',
            joinedAt: d(2025, 4, 1),
          },
        })
    empId[spec.email] = employee.id

    await prisma.employeeCompanyAssignment.upsert({
      where: { employeeId_companyId: { employeeId: employee.id, companyId: target.id } },
      update: { isPrimary: true, designation: spec.designation },
      create: { employeeId: employee.id, companyId: target.id, isPrimary: true, designation: spec.designation },
    })

    const shift = await ensureGeneralShift(prisma, target.id)
    const hasAssign = await prisma.employeeShiftAssignment.findFirst({
      where: { employeeId: employee.id, shiftId: shift.id },
    })
    if (!hasAssign) {
      await prisma.employeeShiftAssignment.create({
        data: { employeeId: employee.id, shiftId: shift.id, effectiveFrom: d(2025, 4, 1), effectiveTo: null },
      })
    }

    await prisma.statutoryProfile.upsert({
      where: { employeeId: employee.id },
      update: {},
      create: {
        employeeId: employee.id,
        pfApplicable: true,
        pfCeiling: true,
        esiApplicable: spec.baseSalary > 0 && spec.baseSalary <= 21000,
        ptState: 'MH',
        tdsRegime: 'NEW',
      },
    })

    if (spec.payslip) {
      const open = await prisma.salaryStructure.findFirst({ where: { employeeId: employee.id, effectiveTo: null } })
      if (!open) {
        const basic = Math.round(spec.baseSalary * 0.5 * 100) / 100
        const hra = Math.round(spec.baseSalary * 0.2 * 100) / 100
        const special = Math.round((spec.baseSalary - basic - hra) * 100) / 100
        await prisma.salaryStructure.create({
          data: {
            employeeId: employee.id,
            effectiveFrom: d(2025, 4, 1),
            components: {
              create: [
                { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal(basic.toFixed(2)), isTaxable: true, isStatutory: true },
                { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal(hra.toFixed(2)), isTaxable: true, isStatutory: false },
                { name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: new Prisma.Decimal(special.toFixed(2)), isTaxable: true, isStatutory: false },
              ],
            },
          },
        })
      }
    }
  }

  // ---------- 5. Reporting lines ----------
  for (const spec of SPECS) {
    if (!spec.managerRole) continue
    const me = empId[spec.email]
    const mgrEmail = SPECS.find((s) => s.role === spec.managerRole)?.email
    const mgr = mgrEmail ? empId[mgrEmail] : undefined
    if (me && mgr) await prisma.employee.update({ where: { id: me }, data: { managerId: mgr } })
  }

  // ---------- 6. Student record (only if an institute company exists) ----------
  const studSpec = SPECS.find((s) => s.role === 'STUDENT')!
  if (institute) {
    const su = userId[studSpec.email]
    const has = await prisma.student.findFirst({ where: { userId: su } })
    if (!has) {
      const codeBase = `YBW${Date.now().toString().slice(-4)}`
      await prisma.student.create({
        data: {
          companyId: institute.id,
          userId: su,
          code: codeBase,
          name: studSpec.name,
          email: studSpec.email,
          qualification: 'B.Com',
          status: 'ENROLLED',
        },
      })
    }
  } else {
    console.log('No INSTITUTE company — student login will have no student record.')
  }

  // ---------- 7. Leave types + balances (per assigned company, atomic with OPENING_LEGACY) ----------
  const employeeSpecs = SPECS.filter((s) => s.isEmployee && empId[s.email])
  await seedRoleLeaveBalances({
    client: prisma as unknown as SeedLeaveClient,
    assignments: employeeSpecs.map((s) => ({
      companyId: companyForSlot(s.company ?? 'primary').id,
      employeeId: empId[s.email],
    })),
    env: process.env,
  })

  // ---------- 8. Verify + print ----------
  console.log('\n================ ROLE ACCOUNTS ================')
  console.log('Password for EVERY account: ' + PASSWORD)
  console.log('----------------------------------------------')
  let allOk = true
  for (const spec of SPECS) {
    const u = await prisma.user.findUnique({ where: { email: spec.email } })
    const ok = !!u && u.isActive
    if (!ok) allOk = false
    console.log(`${ok ? 'OK ' : 'FAIL'}  ${spec.role.padEnd(14)} ${spec.email.padEnd(28)} ${spec.name}`)
  }
  console.log('----------------------------------------------')
  console.log(allOk ? 'ALL ACCOUNTS PRESENT AND ACTIVE' : 'SOME ACCOUNTS FAILED — see above')
  console.log('==============================================\n')

  if (!allOk) process.exit(1)
  } finally {
    await prisma.$disconnect()
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (isDirectRun) {
  main()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e instanceof Error ? e.message : e)
      process.exit(1)
    })
}
