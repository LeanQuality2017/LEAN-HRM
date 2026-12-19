/**
 * Minimal, transactional, idempotent local development seed for UniHR.
 *
 * Creates:
 *  - Exactly 3 companies: LQS (NORMAL), LKE (NORMAL), YBW (INSTITUTE)
 *  - Minimum supporting master data per company: 1 default Shift + 3 LeaveTypes
 *  - 13 staff logins and one HR-managed student record across global/company roles with proper scopes & reporting lines
 *  - Linked Employee / EmployeeCompanyAssignment / UserCompanyScope / Student / LeaveBalance + OPENING_LEGACY ledger
 *  - Zero fake attendance, payroll, leave requests, EODs, recruitment, announcements, or fee transactions
 *
 * Safety:
 *  - Refuses execution unless NODE_ENV !== 'production' and APP_ENV/VERCEL_ENV !== 'production'
 *  - Refuses execution unless DATABASE_URL targets localhost/127.0.0.1 on port 5432 and database "unihr"
 *  - Verifies live PostgreSQL current_database() and port before writing
 *  - Generates random development-only passwords and writes them ONLY to Git-ignored local-backup/minimal-dev-credentials.md
 */

import { PrismaClient, Prisma } from '@prisma/client'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { hashPassword } from '../src/lib/password'
import {
  COMPANY_TYPES,
  LEAVE_ACCRUAL_ENTRY_TYPE,
  ROLES,
  STUDENT_STATUSES,
  type Role,
} from '../src/lib/constants'

type CompanyCode = 'LQS' | 'LKE' | 'YBW'

interface CompanySeedDef {
  code: CompanyCode
  name: string
  type: (typeof COMPANY_TYPES)[number]
}

interface AccountSeedDef {
  email: string
  role: Role
  name: string
  designation: string
  companyCode: CompanyCode
  employeeCode?: string
  baseSalary?: string
  scopeCompanyCodes: CompanyCode[]
  managerEmail?: string
}

const COMPANIES: CompanySeedDef[] = [
  {
    code: 'LQS',
    name: 'LeanQuality Solutions India Pvt. Ltd.',
    type: 'NORMAL',
  },
  {
    code: 'LKE',
    name: 'Lean K (KEI) Services (I) Pvt. Ltd.',
    type: 'NORMAL',
  },
  {
    code: 'YBW',
    name: 'Ybroworlld Placement Institute',
    type: 'INSTITUTE',
  },
]

const LEAVE_TYPE_DEFS: Array<{ name: string; daysPerYear: number; isUnpaid: boolean }> = [
  { name: 'Casual Leave', daysPerYear: 12, isUnpaid: false },
  { name: 'Sick Leave', daysPerYear: 6, isUnpaid: false },
  { name: 'Unpaid Leave', daysPerYear: 0, isUnpaid: true },
]

const ACCOUNTS: AccountSeedDef[] = [
  // GLOBAL
  {
    email: 'superadmin@unihr.test',
    role: ROLES.SUPER_ADMIN,
    name: 'Platinum',
    designation: 'Managing Director',
    companyCode: 'LQS',
    employeeCode: 'EMP-SA-001',
    baseSalary: '250000.00',
    scopeCompanyCodes: [],
  },
  // LQS
  {
    email: 'admin.lqs@unihr.test',
    role: ROLES.COMPANY_ADMIN,
    name: 'Argon',
    designation: 'Director - Operations',
    companyCode: 'LQS',
    employeeCode: 'EMP-LQS-001',
    baseSalary: '150000.00',
    scopeCompanyCodes: ['LQS'],
  },
  {
    email: 'hr.lqs@unihr.test',
    role: ROLES.HR,
    name: 'Neon',
    designation: 'HR Lead',
    companyCode: 'LQS',
    employeeCode: 'EMP-LQS-002',
    baseSalary: '85000.00',
    scopeCompanyCodes: ['LQS'],
    managerEmail: 'admin.lqs@unihr.test',
  },
  {
    email: 'manager.lqs@unihr.test',
    role: ROLES.COMPANY_ADMIN,
    name: 'Helium',
    designation: 'Engineering Manager',
    companyCode: 'LQS',
    employeeCode: 'EMP-LQS-003',
    baseSalary: '95000.00',
    scopeCompanyCodes: ['LQS'],
    managerEmail: 'admin.lqs@unihr.test',
  },
  {
    email: 'employee.lqs@unihr.test',
    role: ROLES.EMPLOYEE,
    name: 'Krypton',
    designation: 'Quality Engineer',
    companyCode: 'LQS',
    employeeCode: 'EMP-LQS-004',
    baseSalary: '45000.00',
    scopeCompanyCodes: [],
    managerEmail: 'manager.lqs@unihr.test',
  },
  // LKE
  {
    email: 'admin.lke@unihr.test',
    role: ROLES.COMPANY_ADMIN,
    name: 'Titanium',
    designation: 'Business Head',
    companyCode: 'LKE',
    employeeCode: 'EMP-LKE-001',
    baseSalary: '145000.00',
    scopeCompanyCodes: ['LKE'],
  },
  {
    email: 'hr.lke@unihr.test',
    role: ROLES.HR,
    name: 'Carbon',
    designation: 'HR Manager',
    companyCode: 'LKE',
    employeeCode: 'EMP-LKE-002',
    baseSalary: '82000.00',
    scopeCompanyCodes: ['LKE'],
    managerEmail: 'admin.lke@unihr.test',
  },
  {
    email: 'manager.lke@unihr.test',
    role: ROLES.COMPANY_ADMIN,
    name: 'Silicon',
    designation: 'Operations Manager',
    companyCode: 'LKE',
    employeeCode: 'EMP-LKE-003',
    baseSalary: '90000.00',
    scopeCompanyCodes: ['LKE'],
    managerEmail: 'admin.lke@unihr.test',
  },
  {
    email: 'employee.lke@unihr.test',
    role: ROLES.EMPLOYEE,
    name: 'Zinc',
    designation: 'Service Coordinator',
    companyCode: 'LKE',
    employeeCode: 'EMP-LKE-004',
    baseSalary: '42000.00',
    scopeCompanyCodes: [],
    managerEmail: 'manager.lke@unihr.test',
  },
  // YBW
  {
    email: 'admin.ybw@unihr.test',
    role: ROLES.COMPANY_ADMIN,
    name: 'Tungsten',
    designation: 'Institute Director',
    companyCode: 'YBW',
    employeeCode: 'EMP-YBW-001',
    baseSalary: '140000.00',
    scopeCompanyCodes: ['YBW'],
  },
  {
    email: 'hr.ybw@unihr.test',
    role: ROLES.HR,
    name: 'Cobalt',
    designation: 'People & Placement HR',
    companyCode: 'YBW',
    employeeCode: 'EMP-YBW-002',
    baseSalary: '78000.00',
    scopeCompanyCodes: ['YBW'],
    managerEmail: 'admin.ybw@unihr.test',
  },
  {
    email: 'manager.ybw@unihr.test',
    role: ROLES.COMPANY_ADMIN,
    name: 'Nickel',
    designation: 'Training Manager',
    companyCode: 'YBW',
    employeeCode: 'EMP-YBW-003',
    baseSalary: '85000.00',
    scopeCompanyCodes: ['YBW'],
    managerEmail: 'admin.ybw@unihr.test',
  },
  {
    email: 'employee.ybw@unihr.test',
    role: ROLES.EMPLOYEE,
    name: 'Copper',
    designation: 'Placement Executive',
    companyCode: 'YBW',
    employeeCode: 'EMP-YBW-004',
    baseSalary: '40000.00',
    scopeCompanyCodes: [],
    managerEmail: 'manager.ybw@unihr.test',
  },
]

const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])
const ALLOWED_LOCAL_DB = 'unihr'
const ALLOWED_LOCAL_PORT = '5432'

function loadDatabaseUrlFromEnvFile(): void {
  if (process.env.DATABASE_URL?.trim()) return
  const envPath = path.resolve(process.cwd(), '.env')
  if (!fs.existsSync(envPath)) return
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (trimmed.startsWith('DATABASE_URL=')) {
      process.env.DATABASE_URL = trimmed
        .slice('DATABASE_URL='.length)
        .trim()
        .replace(/^["']|["']$/g, '')
      return
    }
  }
}

function assertLocalDevTarget(): { host: string; port: string; database: string } {
  const nodeEnv = process.env.NODE_ENV?.trim().toLowerCase()
  const appEnv = process.env.APP_ENV?.trim().toLowerCase()
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase()
  if (nodeEnv === 'production' || appEnv === 'production' || vercelEnv === 'production') {
    throw new Error('FATAL: Refusing to run minimal dev seed in a production environment.')
  }

  const rawUrl = process.env.DATABASE_URL?.trim()
  if (!rawUrl) {
    throw new Error('FATAL: DATABASE_URL is required.')
  }

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('FATAL: DATABASE_URL is not a valid URL.')
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(`FATAL: Unsupported DATABASE_URL protocol "${parsed.protocol}".`)
  }

  const host = parsed.hostname.toLowerCase()
  const port = parsed.port || '5432'
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''))

  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(`FATAL: Refusing non-local DATABASE_URL host "${host}".`)
  }
  if (port !== ALLOWED_LOCAL_PORT) {
    throw new Error(`FATAL: Refusing port "${port}" (expected local dev port ${ALLOWED_LOCAL_PORT}).`)
  }
  if (database !== ALLOWED_LOCAL_DB) {
    throw new Error(`FATAL: Refusing database "${database}" (expected "${ALLOWED_LOCAL_DB}").`)
  }

  return { host, port, database }
}

function generateDevPassword(): string {
  // Random per-account dev password satisfying complexity without hardcoded literals
  return `UniHR_${randomBytes(9).toString('base64url')}!9`
}

async function main() {
  loadDatabaseUrlFromEnvFile()
  const target = assertLocalDevTarget()

  const prisma = new PrismaClient()
  try {
    const dbCheck = await prisma.$queryRaw<Array<{ db: string; port: number | null }>>`
      SELECT current_database() AS db, inet_server_port() AS port
    `
    const connectedDb = dbCheck[0]?.db ?? ''
    const connectedPort = String(dbCheck[0]?.port ?? '')
    if (connectedDb !== target.database || connectedPort !== target.port) {
      throw new Error(
        `FATAL: Connected target mismatch (db=${connectedDb}, port=${connectedPort}); expected db=${target.database}, port=${target.port}.`
      )
    }

    const generatedCreds = new Map<string, string>()
    for (const acc of ACCOUNTS) {
      generatedCreds.set(acc.email, generateDevPassword())
    }

    const leaveYear = new Date().getUTCFullYear()

    await prisma.$transaction(async (tx) => {
      // 1. Companies + default Shift + LeaveTypes
      const companyByCode = new Map<CompanyCode, string>()
      const leaveTypesByCompany = new Map<string, Array<{ id: string; daysPerYear: number; isUnpaid: boolean }>>()

      for (const compDef of COMPANIES) {
        const company = await tx.company.upsert({
          where: { code: compDef.code },
          update: {
            name: compDef.name,
            type: compDef.type,
            timezone: 'Asia/Kolkata',
            weeklyOffDays: [0],
            isActive: true,
          },
          create: {
            code: compDef.code,
            name: compDef.name,
            type: compDef.type,
            timezone: 'Asia/Kolkata',
            weeklyOffDays: [0],
            isActive: true,
          },
        })
        companyByCode.set(compDef.code, company.id)

        await tx.shift.upsert({
          where: { companyId_name: { companyId: company.id, name: 'General Shift' } },
          update: {
            startTime: '09:30',
            endTime: '18:30',
            breakMinutes: 60,
            graceMinutes: 15,
            isDefault: true,
          },
          create: {
            companyId: company.id,
            name: 'General Shift',
            startTime: '09:30',
            endTime: '18:30',
            breakMinutes: 60,
            graceMinutes: 15,
            isDefault: true,
          },
        })

        const compLeaveTypes: Array<{ id: string; daysPerYear: number; isUnpaid: boolean }> = []
        for (const ltDef of LEAVE_TYPE_DEFS) {
          const lt = await tx.leaveType.upsert({
            where: { companyId_name: { companyId: company.id, name: ltDef.name } },
            update: {
              daysPerYear: ltDef.daysPerYear,
              isUnpaid: ltDef.isUnpaid,
            },
            create: {
              companyId: company.id,
              name: ltDef.name,
              daysPerYear: ltDef.daysPerYear,
              isUnpaid: ltDef.isUnpaid,
            },
          })
          compLeaveTypes.push({ id: lt.id, daysPerYear: lt.daysPerYear, isUnpaid: lt.isUnpaid })
        }
        leaveTypesByCompany.set(company.id, compLeaveTypes)
      }

      // 2. Users, Scopes, Employees, Assignments, Student
      const userIdByEmail = new Map<string, string>()
      const employeeIdByEmail = new Map<string, string>()
      const joinedAt = new Date(Date.UTC(leaveYear, 0, 1))

      for (const acc of ACCOUNTS) {
        const plainPassword = generatedCreds.get(acc.email)
        if (!plainPassword) {
          throw new Error(`Missing generated password for ${acc.email}`)
        }
        const passwordHash = hashPassword(plainPassword)
        const companyId = companyByCode.get(acc.companyCode)
        if (!companyId) {
          throw new Error(`Company ${acc.companyCode} missing in transaction`)
        }

        const user = await tx.user.upsert({
          where: { email: acc.email },
          update: {
            name: acc.name,
            role: acc.role,
            passwordHash,
            isActive: true,
            tokenVersion: 1,
          },
          create: {
            email: acc.email,
            name: acc.name,
            role: acc.role,
            passwordHash,
            isActive: true,
            tokenVersion: 1,
          },
        })
        userIdByEmail.set(acc.email, user.id)

        // Exact UserCompanyScope sync
        const desiredScopeIds = acc.scopeCompanyCodes.map((code) => {
          const cid = companyByCode.get(code)
          if (!cid) throw new Error(`Scope company ${code} missing`)
          return cid
        })
        await tx.userCompanyScope.deleteMany({
          where: {
            userId: user.id,
            ...(desiredScopeIds.length > 0 ? { companyId: { notIn: desiredScopeIds } } : {}),
          },
        })
        for (const cid of desiredScopeIds) {
          await tx.userCompanyScope.upsert({
            where: { userId_companyId: { userId: user.id, companyId: cid } },
            update: {},
            create: { userId: user.id, companyId: cid },
          })
        }

        if (!acc.employeeCode || !acc.baseSalary) {
          throw new Error(`Employee account ${acc.email} missing employeeCode or baseSalary`)
        }

        const salaryDecimal = new Prisma.Decimal(acc.baseSalary)
        const employee = await tx.employee.upsert({
          where: { userId: user.id },
          update: {
            employeeCode: acc.employeeCode,
            designation: acc.designation,
            status: 'ACTIVE',
            baseSalary: salaryDecimal,
            joinedAt,
            exitDate: null,
          },
          create: {
            userId: user.id,
            employeeCode: acc.employeeCode,
            designation: acc.designation,
            status: 'ACTIVE',
            baseSalary: salaryDecimal,
            joinedAt,
          },
        })
        employeeIdByEmail.set(acc.email, employee.id)

        // Exact primary company assignment
        await tx.employeeCompanyAssignment.deleteMany({
          where: {
            employeeId: employee.id,
            companyId: { not: companyId },
          },
        })
        await tx.employeeCompanyAssignment.upsert({
          where: { employeeId_companyId: { employeeId: employee.id, companyId } },
          update: { isPrimary: true, designation: acc.designation },
          create: {
            employeeId: employee.id,
            companyId,
            isPrimary: true,
            designation: acc.designation,
          },
        })

        // Leave balances + OPENING_LEGACY ledger entries (idempotent)
        const compLeaveTypes = leaveTypesByCompany.get(companyId) ?? []
        for (const lt of compLeaveTypes) {
          if (lt.isUnpaid) continue
          const existingBalance = await tx.leaveBalance.findUnique({
            where: {
              employeeId_leaveTypeId_year: {
                employeeId: employee.id,
                leaveTypeId: lt.id,
                year: leaveYear,
              },
            },
          })
          if (!existingBalance) {
            const credited = new Prisma.Decimal(lt.daysPerYear.toFixed(2))
            await tx.leaveBalance.create({
              data: {
                employeeId: employee.id,
                leaveTypeId: lt.id,
                year: leaveYear,
                credited,
                carriedForward: new Prisma.Decimal('0.00'),
                used: new Prisma.Decimal('0.00'),
                lapsed: new Prisma.Decimal('0.00'),
              },
            })
            await tx.leaveAccrualLedger.create({
              data: {
                companyId,
                employeeId: employee.id,
                leaveTypeId: lt.id,
                year: leaveYear,
                month: 0,
                entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
                deltaDays: credited,
                reason: 'Minimal dev seed opening balance',
                runId: null,
                actorUserId: null,
              },
            })
          }
        }
      }

      // Student contact data belongs to the institute, never to a sign-in account.
      const instituteId = companyByCode.get('YBW')
      if (!instituteId) throw new Error('YBW institute missing')
      await tx.student.upsert({
        where: { code: 'YBW-STU-001' },
        update: {},
        create: {
          companyId: instituteId,
          code: 'YBW-STU-001',
          name: 'Xenon',
          email: 'student.ybw@unihr.test',
          qualification: 'B.E.',
          status: STUDENT_STATUSES[1],
        },
      })

      // 3. Reporting lines
      for (const acc of ACCOUNTS) {
        const employeeId = employeeIdByEmail.get(acc.email)
        if (!employeeId) continue
        const managerId = acc.managerEmail ? (employeeIdByEmail.get(acc.managerEmail) ?? null) : null
        await tx.employee.update({
          where: { id: employeeId },
          data: { managerId },
        })
      }
    })

    // 4. Write private Git-ignored credentials reference (never printed to stdout)
    const backupDir = path.resolve(process.cwd(), 'local-backup')
    fs.mkdirSync(backupDir, { recursive: true })
    const credFile = path.join(backupDir, 'minimal-dev-credentials.md')
    const lines = [
      '# UniHR Minimal Local Development Credentials (PRIVATE — DO NOT COMMIT)',
      '',
      `Generated: ${new Date().toISOString()}`,
      `Target DB: ${target.database} (${target.host}:${target.port})`,
      '',
      '| Scope | Role | Name | Email | Password | Intended Landing |',
      '|---|---|---|---|---|---|',
      ...ACCOUNTS.map((acc) => {
        const pwd = generatedCreds.get(acc.email) ?? ''
        const landing = acc.role === ROLES.SUPER_ADMIN ? '/companies' : '/dashboard'
        const scope = acc.role === ROLES.SUPER_ADMIN ? 'GLOBAL' : acc.companyCode
        return `| ${scope} | ${acc.role} | ${acc.name} | \`${acc.email}\` | \`${pwd}\` | ${landing} |`
      }),
      '',
    ]
    fs.writeFileSync(credFile, lines.join('\n'), { encoding: 'utf8', mode: 0o600 })

    console.log('Minimal local dev seed complete:')
    console.log(`- Companies seeded: ${COMPANIES.length} (LQS, LKE, YBW)`)
    console.log(`- Users seeded: ${ACCOUNTS.length}`)
    console.log('- Credentials written to Git-ignored local-backup/minimal-dev-credentials.md')
  } finally {
    await prisma.$disconnect()
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
