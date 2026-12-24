/**
 * Permanent, isolated local LEAN CUBE HRMS demo seed.
 *
 * Target (hard guard, refuses anything else):
 *  - NODE_ENV !== production, APP_ENV !== production, VERCEL_ENV !== production
 *  - PostgreSQL localhost/127.0.0.1 port 5434, database "unihr_demo", user "unihr_demo"
 *  - Live validation of current_database(), inet_server_port() and current_user
 *
 * Modes:
 *  - Default: creates the synthetic demo dataset once. If the DemoEnvironmentSeed marker exists,
 *    it exits without modifying anything (never auto-reseeds).
 *  - Refresh (explicit): `npx tsx scripts/seed-demo.ts --refresh --confirm-refresh-demo-data`
 *    Truncates only the demo database application tables (never _prisma_migrations), then reseeds.
 *
 * Passwords are generated with crypto randomness, hashed with the app's scrypt helper, and written
 * only to the Git-ignored local-backup/demo-credentials.md file. Passwords are never printed.
 */

import { PrismaClient, Prisma } from '@prisma/client'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hashPassword } from '../src/lib/password'
import {
  APP_STATUS,
  ASSET_ASSIGNMENT_OUTCOME,
  ASSET_CATEGORY,
  ASSET_CONDITION,
  ASSET_STATUS,
  ATTENDANCE_STATUS,
  BATCH_STATUSES,
  COMPANY_MAIL_STATUS,
  COMPANY_MAIL_SYNC_STATUS,
  COMPANY_TYPES,
  ENROLL_STATUSES,
  FEE_CATEGORIES,
  FEE_KIND,
  FEE_PAYMENT_METHODS,
  FEE_REMINDER_CHANNELS,
  FEE_REMINDER_STATUSES,
  FEE_STATUS,
  FULL_AND_FINAL_LINE_TYPE,
  FULL_AND_FINAL_STATUS,
  JOB_STATUSES,
  LEAVE_ACCRUAL_ENTRY_TYPE,
  LEAVE_STATUS,
  PAYROLL_STATUS,
  PLACEMENT_INTERVIEW_MODES,
  PLACEMENT_INTERVIEW_OUTCOMES,
  PLACEMENT_INTERVIEW_RESULTS,
  PLACEMENT_INTERVIEW_STATUSES,
  PLACEMENT_OFFER_STATUSES,
  PLACEMENT_STATUSES,
  PROBATION_STATUS,
  REPORT_STATUS,
  REVIEW_STATUS,
  ROLES,
  STUDENT_EDUCATION_LEVELS,
  STUDENT_GENDERS,
  STUDENT_GRADING_SYSTEMS,
  STUDENT_REGISTRATION_SOURCES,
  STUDENT_STATUS,
  STUDENT_TRAINING_MODES,
  TRAINING_CATEGORY,
  TRAINING_STATUS,
  type Role,
} from '../src/lib/constants'
import {
  allocatePaymentsToInstallments,
  computeFeeBreakdown,
  computeOptionalChargeTotals,
} from '../src/lib/institute/fee-calculations'

type CompanyCode = 'LQS' | 'LKE' | 'YBW'

const DAY_MS = 86400000
const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1'])
const ALLOWED_PORT = '5434'
const ALLOWED_DB = 'unihr_demo'
const ALLOWED_USER = 'unihr_demo'
const SEED_ENTITY = 'DemoEnvironmentSeed'
const SEED_ENTITY_ID = 'demo-seed-v1'
const SEED_ACTION = 'SEED_COMPLETED'
const CREDENTIALS_RELATIVE_PATH = path.join('local-backup', 'demo-credentials.md')

function dec(value: string | number | Prisma.Decimal): Prisma.Decimal {
  return value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value)
}

function round2(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0')
}

function utcDate(year: number, monthIndex: number, day: number, hour = 0, minute = 0): Date {
  return new Date(Date.UTC(year, monthIndex, day, hour, minute, 0, 0))
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS)
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function istDateTime(date: Date, hour: number, minute: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour - 5, minute - 30, 0, 0))
}

const TODAY = startOfUtcDay(new Date())
const CURRENT_YEAR = TODAY.getUTCFullYear()
const CY_START = TODAY.getUTCMonth() + 1 >= 4 ? CURRENT_YEAR : CURRENT_YEAR - 1
const FY_START = utcDate(CY_START, 3, 1)

function financeYearLabel(date: Date): string {
  const y = date.getUTCFullYear()
  const m = date.getUTCMonth() + 1
  const start = m >= 4 ? y : y - 1
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`
}

function monthStart(date: Date, monthOffset: number): Date {
  return utcDate(date.getUTCFullYear(), date.getUTCMonth() + monthOffset, 1)
}

function daysAgo(days: number): Date {
  return addDays(TODAY, -days)
}

function daysFromNow(days: number): Date {
  return addDays(TODAY, days)
}

function quarterLabel(date: Date, offsetQuarters = 0): string {
  const totalMonths = date.getUTCFullYear() * 12 + date.getUTCMonth() + offsetQuarters * 3
  const year = Math.floor(totalMonths / 12)
  const month = (totalMonths % 12) + 1
  return `${year}-Q${Math.floor((month - 1) / 3) + 1}`
}

function loadDemoEnv(): void {
  const envPath = path.resolve(process.cwd(), '.env.demo')
  if (!fs.existsSync(envPath)) {
    throw new Error('FATAL: .env.demo is required for the demo seed.')
  }
  const managedKeys = new Set([
    'DATABASE_URL',
    'NODE_ENV',
    'APP_ENV',
    'NEXTAUTH_URL',
    'ENABLE_DEMO_MODULES',
    'ENABLE_PAYROLL',
    'ENABLE_INSTITUTE',
    'EMAIL_ENABLED',
    'ENABLE_COMPANY_MAIL',
    'MOCK_STORAGE_DIR',
  ])
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    if (!managedKeys.has(key)) continue
    const value = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
    process.env[key] = value
  }
}

function assertDemoTarget(): { host: string; port: string; database: string; user: string } {
  const nodeEnv = process.env.NODE_ENV?.trim().toLowerCase()
  const appEnv = process.env.APP_ENV?.trim().toLowerCase()
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase()
  if (nodeEnv === 'production' || appEnv === 'production' || vercelEnv === 'production') {
    throw new Error('FATAL: Refusing to run the demo seed in a production environment.')
  }
  const rawUrl = process.env.DATABASE_URL?.trim()
  if (!rawUrl) throw new Error('FATAL: DATABASE_URL is required.')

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
  const user = decodeURIComponent(parsed.username)
  if (!ALLOWED_HOSTS.has(host)) throw new Error(`FATAL: Refusing non-local DATABASE_URL host "${host}".`)
  if (port !== ALLOWED_PORT) throw new Error(`FATAL: Refusing port "${port}" (expected demo port ${ALLOWED_PORT}).`)
  if (database !== ALLOWED_DB) throw new Error(`FATAL: Refusing database "${database}" (expected "${ALLOWED_DB}").`)
  if (user !== ALLOWED_USER) throw new Error(`FATAL: Refusing database user "${user}" (expected "${ALLOWED_USER}").`)
  return { host, port, database, user }
}

function generateDemoPassword(): string {
  return `UniHrDemo_${randomBytes(9).toString('base64url')}!9`
}

interface CompanyDef {
  code: CompanyCode
  name: string
  type: (typeof COMPANY_TYPES)[number]
  address: string
  phone: string
  email: string
  departments: string[]
  designations: string[]
  location: { name: string; code: string; city: string; state: string; address: string }
}

const COMPANIES: CompanyDef[] = [
  {
    code: 'LQS',
    name: 'LeanQuality Solutions India Pvt. Ltd.',
    type: 'NORMAL',
    address: 'Office no:101, Trident Business Centre, Baner, PUNE, MAHARASHTRA 411045, India',
    phone: '+91 20 4000 1001',
    email: 'contact.lqs@demo.unihr.local',
    departments: ['Quality Engineering', 'Operations', 'Human Resources', 'Finance', 'Sales & Client Relations', 'IT & Systems'],
    designations: [
      'Managing Director',
      'Director - Operations',
      'HR Lead',
      'Engineering Manager',
      'Quality Engineer',
      'Quality Analyst',
      'Senior Quality Engineer',
      'Operations Executive',
      'Finance Executive',
      'HR Executive',
      'Sales Executive',
      'IT Support Engineer',
      'Compliance Officer',
    ],
    location: {
      name: 'Baner HQ',
      code: 'PNQ-BAN',
      city: 'Pune',
      state: 'Maharashtra',
      address: 'Office no:101, Trident Business Centre, Baner, PUNE, MAHARASHTRA 411045, India',
    },
  },
  {
    code: 'LKE',
    name: 'Lean K (KEI) Services (I) Pvt. Ltd.',
    type: 'NORMAL',
    address: 'Office no:101, Trident Business Centre, Baner, PUNE, MAHARASHTRA 411045, India',
    phone: '+91 20 4000 1002',
    email: 'contact.lke@demo.unihr.local',
    departments: ['Operations', 'Field Services', 'Business Development', 'Human Resources', 'Finance', 'HSE & Compliance'],
    designations: [
      'Business Head',
      'HR Manager',
      'Service Coordinator',
      'Service Analyst',
      'Operations Supervisor',
      'Field Service Engineer',
      'Accounts Executive',
      'Business Development Executive',
      'Operations Coordinator',
      'HSE Officer',
      'Documentation Executive',
    ],
    location: {
      name: 'Hinjewadi Office',
      code: 'PNQ-HIN',
      city: 'Pune',
      state: 'Maharashtra',
      address: 'Office no:101, Trident Business Centre, Baner, PUNE, MAHARASHTRA 411045, India',
    },
  },
  {
    code: 'YBW',
    name: 'Ybroworlld Placement Institute',
    type: 'INSTITUTE',
    address: 'Office no:101, Trident Business Centre, Baner, PUNE, MAHARASHTRA 411045, India',
    phone: '+91 20 4000 1003',
    email: 'contact.ybw@demo.unihr.local',
    departments: ['Training Operations', 'Placements', 'Admissions & Counselling', 'Student Success', 'Institute HR', 'Finance & Administration'],
    designations: [
      'Institute Director',
      'People & Placement HR',
      'Placement Executive',
      'Admissions Counsellor',
      'Training Coordinator',
      'Placement Coordinator',
      'Student Success Officer',
      'Trainer - Full Stack',
      'Trainer - Data Analytics',
      'Counsellor',
      'Admin Executive',
    ],
    location: {
      name: 'Shivaji Nagar Campus',
      code: 'PNQ-SHI',
      city: 'Pune',
      state: 'Maharashtra',
      address: 'Office no:101, Trident Business Centre, Baner, PUNE, MAHARASHTRA 411045, India',
    },
  },
]

const DESIGNATIONS_MASTER = new Set(COMPANIES.flatMap((c) => c.designations))

interface AccountDef {
  email: string
  role: Role
  element: string
  surname: string
  companyCode: CompanyCode
  secondaryCompanyCodes?: CompanyCode[]
  secondaryDesignation?: string
  secondaryDepartment?: string
  secondaryManagerEmail?: string
  scopeCompanyCodes: CompanyCode[]
  designation: string
  department: string
  employeeCode: string
  baseSalary: string
  joinedYearsAgo: number
  managerEmail?: string
  phoneIndex: number
  gender: 'MALE' | 'FEMALE'
  status: 'ACTIVE' | 'INACTIVE'
  exitDaysAgo?: number
  primaryLogin: boolean
  loginLabel?: string
}

function makePrimaryAccounts(): AccountDef[] {
  return [
    {
      email: 'superadmin@demo.unihr.local',
      role: ROLES.SUPER_ADMIN,
      element: 'Platinum',
      surname: 'Rao',
      companyCode: 'LQS',
      scopeCompanyCodes: [],
      designation: 'Managing Director',
      department: 'Operations',
      employeeCode: 'DEMO-GRP-001',
      baseSalary: '250000.00',
      joinedYearsAgo: 9,
      phoneIndex: 1,
      gender: 'MALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'Group Super Admin',
    },
    {
      email: 'admin.lqs@demo.unihr.local',
      role: ROLES.COMPANY_ADMIN,
      element: 'Argon',
      surname: 'Deshmukh',
      companyCode: 'LQS',
      scopeCompanyCodes: ['LQS'],
      designation: 'Director - Operations',
      department: 'Operations',
      employeeCode: 'DEMO-LQS-001',
      baseSalary: '150000.00',
      joinedYearsAgo: 7,
      managerEmail: 'superadmin@demo.unihr.local',
      phoneIndex: 2,
      gender: 'MALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'LQS Company Admin',
    },
    {
      email: 'hr.lqs@demo.unihr.local',
      role: ROLES.HR,
      element: 'Neon',
      surname: 'Kulkarni',
      companyCode: 'LQS',
      scopeCompanyCodes: ['LQS'],
      designation: 'HR Lead',
      department: 'Human Resources',
      employeeCode: 'DEMO-LQS-002',
      baseSalary: '85000.00',
      joinedYearsAgo: 5,
      managerEmail: 'admin.lqs@demo.unihr.local',
      phoneIndex: 3,
      gender: 'FEMALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'LQS HR',
    },
    {
      email: 'manager.lqs@demo.unihr.local',
      role: ROLES.COMPANY_ADMIN,
      element: 'Helium',
      surname: 'Joshi',
      companyCode: 'LQS',
      scopeCompanyCodes: ['LQS'],
      designation: 'Engineering Manager',
      department: 'Quality Engineering',
      employeeCode: 'DEMO-LQS-003',
      baseSalary: '95000.00',
      joinedYearsAgo: 6,
      managerEmail: 'admin.lqs@demo.unihr.local',
      phoneIndex: 4,
      gender: 'MALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'LQS Manager (Company Admin)',
    },
    {
      email: 'employee.lqs@demo.unihr.local',
      role: ROLES.EMPLOYEE,
      element: 'Krypton',
      surname: 'Patil',
      companyCode: 'LQS',
      scopeCompanyCodes: [],
      designation: 'Quality Engineer',
      department: 'Quality Engineering',
      employeeCode: 'DEMO-LQS-004',
      baseSalary: '45000.00',
      joinedYearsAgo: 2,
      managerEmail: 'manager.lqs@demo.unihr.local',
      phoneIndex: 5,
      gender: 'MALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'LQS Regular Employee',
    },
    {
      email: 'shared.employee@demo.unihr.local',
      role: ROLES.EMPLOYEE,
      element: 'Nickel',
      surname: 'Shinde',
      companyCode: 'LQS',
      secondaryCompanyCodes: ['LKE'],
      secondaryDesignation: 'Service Analyst',
      secondaryDepartment: 'Field Services',
      secondaryManagerEmail: 'admin.lke@demo.unihr.local',
      scopeCompanyCodes: [],
      designation: 'Quality Analyst',
      department: 'Quality Engineering',
      employeeCode: 'DEMO-LQS-005',
      baseSalary: '50000.00',
      joinedYearsAgo: 3,
      managerEmail: 'manager.lqs@demo.unihr.local',
      phoneIndex: 6,
      gender: 'FEMALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'Shared Employee (LQS primary + LKE secondary)',
    },
    {
      email: 'admin.lke@demo.unihr.local',
      role: ROLES.COMPANY_ADMIN,
      element: 'Titanium',
      surname: 'Pawar',
      companyCode: 'LKE',
      scopeCompanyCodes: ['LKE'],
      designation: 'Business Head',
      department: 'Operations',
      employeeCode: 'DEMO-LKE-001',
      baseSalary: '145000.00',
      joinedYearsAgo: 7,
      managerEmail: 'superadmin@demo.unihr.local',
      phoneIndex: 7,
      gender: 'MALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'LKE Company Admin',
    },
    {
      email: 'hr.lke@demo.unihr.local',
      role: ROLES.HR,
      element: 'Carbon',
      surname: 'More',
      companyCode: 'LKE',
      scopeCompanyCodes: ['LKE'],
      designation: 'HR Manager',
      department: 'Human Resources',
      employeeCode: 'DEMO-LKE-002',
      baseSalary: '82000.00',
      joinedYearsAgo: 5,
      managerEmail: 'admin.lke@demo.unihr.local',
      phoneIndex: 8,
      gender: 'FEMALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'LKE HR',
    },
    {
      email: 'employee.lke@demo.unihr.local',
      role: ROLES.EMPLOYEE,
      element: 'Zinc',
      surname: 'Chavan',
      companyCode: 'LKE',
      scopeCompanyCodes: [],
      designation: 'Service Coordinator',
      department: 'Field Services',
      employeeCode: 'DEMO-LKE-003',
      baseSalary: '42000.00',
      joinedYearsAgo: 2,
      managerEmail: 'admin.lke@demo.unihr.local',
      phoneIndex: 9,
      gender: 'MALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'LKE Regular Employee',
    },
    {
      email: 'admin.ybw@demo.unihr.local',
      role: ROLES.COMPANY_ADMIN,
      element: 'Tungsten',
      surname: 'Bhosale',
      companyCode: 'YBW',
      scopeCompanyCodes: ['YBW'],
      designation: 'Institute Director',
      department: 'Training Operations',
      employeeCode: 'DEMO-YBW-001',
      baseSalary: '140000.00',
      joinedYearsAgo: 6,
      managerEmail: 'superadmin@demo.unihr.local',
      phoneIndex: 10,
      gender: 'MALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'YBW Company Admin',
    },
    {
      email: 'hr.ybw@demo.unihr.local',
      role: ROLES.HR,
      element: 'Cobalt',
      surname: 'Gaikwad',
      companyCode: 'YBW',
      scopeCompanyCodes: ['YBW'],
      designation: 'People & Placement HR',
      department: 'Institute HR',
      employeeCode: 'DEMO-YBW-002',
      baseSalary: '78000.00',
      joinedYearsAgo: 4,
      managerEmail: 'admin.ybw@demo.unihr.local',
      phoneIndex: 11,
      gender: 'FEMALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'YBW HR',
    },
    {
      email: 'employee.ybw@demo.unihr.local',
      role: ROLES.EMPLOYEE,
      element: 'Copper',
      surname: 'Kadam',
      companyCode: 'YBW',
      scopeCompanyCodes: [],
      designation: 'Placement Executive',
      department: 'Placements',
      employeeCode: 'DEMO-YBW-003',
      baseSalary: '40000.00',
      joinedYearsAgo: 2,
      managerEmail: 'admin.ybw@demo.unihr.local',
      phoneIndex: 12,
      gender: 'MALE',
      status: 'ACTIVE',
      primaryLogin: true,
      loginLabel: 'YBW Regular Employee',
    },
  ]
}

interface ExtraDef {
  element: string
  surname: string
  companyCode: CompanyCode
  designation: string
  department: string
  baseSalary: string
  joinedYearsAgo: number
  gender: 'MALE' | 'FEMALE'
  status?: 'ACTIVE' | 'INACTIVE'
  exitDaysAgo?: number
}

const EXTRA_DEFS: ExtraDef[] = [
  { element: 'Oxygen', surname: 'Kale', companyCode: 'LQS', designation: 'Senior Quality Engineer', department: 'Quality Engineering', baseSalary: '62000.00', joinedYearsAgo: 4, gender: 'MALE' },
  { element: 'Nitrogen', surname: 'Mane', companyCode: 'LQS', designation: 'Operations Executive', department: 'Operations', baseSalary: '38000.00', joinedYearsAgo: 2, gender: 'FEMALE' },
  { element: 'Silicon', surname: 'Nimbalkar', companyCode: 'LQS', designation: 'Finance Executive', department: 'Finance', baseSalary: '42000.00', joinedYearsAgo: 3, gender: 'MALE' },
  { element: 'Phosphorus', surname: 'Pardeshi', companyCode: 'LQS', designation: 'HR Executive', department: 'Human Resources', baseSalary: '35000.00', joinedYearsAgo: 2, gender: 'FEMALE' },
  { element: 'Sulfur', surname: 'Rane', companyCode: 'LQS', designation: 'Sales Executive', department: 'Sales & Client Relations', baseSalary: '40000.00', joinedYearsAgo: 3, gender: 'MALE' },
  { element: 'Chlorine', surname: 'Salunkhe', companyCode: 'LQS', designation: 'Compliance Officer', department: 'Operations', baseSalary: '48000.00', joinedYearsAgo: 6, gender: 'MALE', status: 'INACTIVE', exitDaysAgo: 75 },
  { element: 'Iron', surname: 'Thorat', companyCode: 'LQS', designation: 'IT Support Engineer', department: 'IT & Systems', baseSalary: '36000.00', joinedYearsAgo: 2, gender: 'MALE' },
  { element: 'Sodium', surname: 'Wagh', companyCode: 'LQS', designation: 'Quality Analyst', department: 'Quality Engineering', baseSalary: '34000.00', joinedYearsAgo: 1, gender: 'FEMALE' },
  { element: 'Magnesium', surname: 'Jadhav', companyCode: 'LKE', designation: 'Operations Supervisor', department: 'Operations', baseSalary: '52000.00', joinedYearsAgo: 5, gender: 'MALE' },
  { element: 'Aluminium', surname: 'Sawant', companyCode: 'LKE', designation: 'Field Service Engineer', department: 'Field Services', baseSalary: '36000.00', joinedYearsAgo: 2, gender: 'MALE' },
  { element: 'Potassium', surname: 'Zende', companyCode: 'LKE', designation: 'Field Service Engineer', department: 'Field Services', baseSalary: '35000.00', joinedYearsAgo: 2, gender: 'FEMALE' },
  { element: 'Calcium', surname: 'Apte', companyCode: 'LKE', designation: 'Accounts Executive', department: 'Finance', baseSalary: '38000.00', joinedYearsAgo: 3, gender: 'FEMALE' },
  { element: 'Scandium', surname: 'Yadav', companyCode: 'LKE', designation: 'Business Development Executive', department: 'Business Development', baseSalary: '42000.00', joinedYearsAgo: 3, gender: 'MALE' },
  { element: 'Vanadium', surname: 'Phadtare', companyCode: 'LKE', designation: 'Operations Coordinator', department: 'Operations', baseSalary: '34000.00', joinedYearsAgo: 1, gender: 'MALE' },
  { element: 'Chromium', surname: 'Bhide', companyCode: 'LKE', designation: 'HSE Officer', department: 'HSE & Compliance', baseSalary: '45000.00', joinedYearsAgo: 4, gender: 'MALE' },
  { element: 'Manganese', surname: 'Gokhale', companyCode: 'LKE', designation: 'Documentation Executive', department: 'Operations', baseSalary: '32000.00', joinedYearsAgo: 1, gender: 'FEMALE' },
  { element: 'Gallium', surname: 'Godbole', companyCode: 'YBW', designation: 'Admissions Counsellor', department: 'Admissions & Counselling', baseSalary: '34000.00', joinedYearsAgo: 2, gender: 'FEMALE' },
  { element: 'Germanium', surname: 'Datar', companyCode: 'YBW', designation: 'Training Coordinator', department: 'Training Operations', baseSalary: '40000.00', joinedYearsAgo: 3, gender: 'MALE' },
  { element: 'Selenium', surname: 'Karve', companyCode: 'YBW', designation: 'Placement Coordinator', department: 'Placements', baseSalary: '38000.00', joinedYearsAgo: 3, gender: 'MALE' },
  { element: 'Bromine', surname: 'Limaye', companyCode: 'YBW', designation: 'Student Success Officer', department: 'Student Success', baseSalary: '36000.00', joinedYearsAgo: 2, gender: 'FEMALE' },
  { element: 'Rubidium', surname: 'Marathe', companyCode: 'YBW', designation: 'Trainer - Full Stack', department: 'Training Operations', baseSalary: '58000.00', joinedYearsAgo: 4, gender: 'MALE' },
  { element: 'Strontium', surname: 'Nagarkar', companyCode: 'YBW', designation: 'Trainer - Data Analytics', department: 'Training Operations', baseSalary: '56000.00', joinedYearsAgo: 4, gender: 'FEMALE' },
  { element: 'Yttrium', surname: 'Oak', companyCode: 'YBW', designation: 'Counsellor', department: 'Admissions & Counselling', baseSalary: '32000.00', joinedYearsAgo: 1, gender: 'MALE' },
  { element: 'Zirconium', surname: 'Purandare', companyCode: 'YBW', designation: 'Admin Executive', department: 'Finance & Administration', baseSalary: '30000.00', joinedYearsAgo: 2, gender: 'FEMALE' },
]

function buildAllAccounts(): AccountDef[] {
  const primary = makePrimaryAccounts()
  const nextCodeByCompany: Record<CompanyCode, number> = { LQS: 6, LKE: 4, YBW: 4 }
  const extras: AccountDef[] = EXTRA_DEFS.map((def, idx) => {
    const codeNumber = nextCodeByCompany[def.companyCode]
    nextCodeByCompany[def.companyCode] = codeNumber + 1
    const managerEmailByCompany: Record<CompanyCode, string> = {
      LQS: 'manager.lqs@demo.unihr.local',
      LKE: 'admin.lke@demo.unihr.local',
      YBW: 'admin.ybw@demo.unihr.local',
    }
    return {
      email: `${def.element.toLowerCase()}@demo.unihr.local`,
      role: ROLES.EMPLOYEE,
      element: def.element,
      surname: def.surname,
      companyCode: def.companyCode,
      scopeCompanyCodes: [],
      designation: def.designation,
      department: def.department,
      employeeCode: `DEMO-${def.companyCode}-${pad(codeNumber, 3)}`,
      baseSalary: def.baseSalary,
      joinedYearsAgo: def.joinedYearsAgo,
      managerEmail: managerEmailByCompany[def.companyCode],
      phoneIndex: 12 + idx + 1,
      gender: def.gender,
      status: def.status ?? 'ACTIVE',
      exitDaysAgo: def.exitDaysAgo,
      primaryLogin: false,
    }
  })
  return [...primary, ...extras]
}

const ALL_ACCOUNTS = buildAllAccounts()

function mockStorageRoot(): string {
  return process.env.MOCK_STORAGE_DIR?.trim() || path.join(os.tmpdir(), 'unihr-mock-storage')
}

function buildDemoPdfBytes(title: string): Uint8Array {
  const safeTitle = title.replace(/[^\x20-\x7E]/g, '').replace(/[()\\]/g, '')
  const content = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 86>>stream
BT /F1 12 Tf 72 720 Td (${safeTitle}) Tj ET
endstream
endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Size 6/Root 1 0 R>>
%%EOF
`
  return Buffer.from(content, 'utf8')
}

async function createManyChunks<T>(rows: T[], create: (chunk: T[]) => Promise<unknown>, size = 500): Promise<void> {
  for (let i = 0; i < rows.length; i += size) {
    await create(rows.slice(i, i + size))
  }
}

async function hasSeedMarker(client: PrismaClient): Promise<boolean> {
  const marker = await client.auditLog.findFirst({
    where: { entity: SEED_ENTITY, entityId: SEED_ENTITY_ID, action: SEED_ACTION },
    select: { id: true },
  })
  return Boolean(marker)
}

interface SeedResult {
  credentials: Array<{ email: string; role: Role; name: string; password: string; label: string; scope: string; active: boolean; primaryLogin: boolean }>
  summary: Record<string, number>
}

async function seedAllData(
  tx: Prisma.TransactionClient,
  credentialsByEmail: Map<string, string>
): Promise<SeedResult> {
  const companyByCode = new Map<CompanyCode, { id: string; name: string; code: CompanyCode }>()
  const departmentIdByCompany = new Map<CompanyCode, Map<string, string>>()
  const designationIdByCompany = new Map<CompanyCode, Map<string, string>>()
  const locationIdByCompany = new Map<CompanyCode, string>()
  const shiftIdByCompany = new Map<CompanyCode, string>()

  for (const def of COMPANIES) {
    const company = await tx.company.create({
      data: {
        name: def.name,
        code: def.code,
        type: def.type,
        address: def.address,
        phone: def.phone,
        email: def.email,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
        mixedLeaveSandwichPolicy: 'LOP',
        isActive: true,
      },
    })
    companyByCode.set(def.code, { id: company.id, name: def.name, code: def.code })

    const workingDaysBasis = def.code === 'LQS' ? 'CALENDAR' : def.code === 'LKE' ? 'FIXED_30' : 'FIXED_26'
    await tx.companyPayRule.create({
      data: {
        companyId: company.id,
        workingDaysBasis,
        lopDivisor: null,
        lopDeductionMode: 'GROSS',
        otMultiplier: dec('0.00'),
        payrollCutoffDay: 31,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        regularisationWindowDays: 7,
      },
    })

    const deptMap = new Map<string, string>()
    for (const deptName of def.departments) {
      const dept = await tx.department.create({
        data: {
          companyId: company.id,
          name: deptName,
          normalizedName: deptName.trim().toLowerCase(),
          description: `${deptName} department at ${def.code} (synthetic demo)`,
          isActive: true,
        },
      })
      deptMap.set(deptName, dept.id)
    }
    departmentIdByCompany.set(def.code, deptMap)

    const desigMap = new Map<string, string>()
    for (const desigName of def.designations) {
      const desig = await tx.designation.create({
        data: {
          companyId: company.id,
          name: desigName,
          normalizedName: desigName.trim().toLowerCase(),
          description: `${desigName} designation at ${def.code} (synthetic demo)`,
          isActive: true,
        },
      })
      desigMap.set(desigName, desig.id)
    }
    designationIdByCompany.set(def.code, desigMap)

    const location = await tx.officeLocation.create({
      data: {
        companyId: company.id,
        name: def.location.name,
        normalizedName: def.location.name.trim().toLowerCase(),
        code: def.location.code,
        city: def.location.city,
        state: def.location.state,
        country: 'India',
        address: def.location.address,
        isActive: true,
      },
    })
    locationIdByCompany.set(def.code, location.id)

    const shift = await tx.shift.create({
      data: {
        companyId: company.id,
        name: 'General Shift',
        startTime: '09:30',
        endTime: '18:30',
        breakMinutes: 60,
        graceMinutes: 15,
        halfDayThresholdMinutes: 240,
        isDefault: true,
        weekoffMultiplier: dec('2.00'),
      },
    })
    shiftIdByCompany.set(def.code, shift.id)
  }

  // Pay rule versions are anchored at the current financial year start so payroll policy resolution
  // has a complete, auditable effective version for all demo periods.
  const superadminUserSeed = await (async () => {
    const acc = ALL_ACCOUNTS[0]
    const password = credentialsByEmail.get(acc.email)
    if (!password) throw new Error('Missing generated password for super admin')
    const user = await tx.user.create({
      data: {
        email: acc.email,
        passwordHash: hashPassword(password),
        name: `${acc.element} ${acc.surname}`,
        phone: `+91 90000 ${pad(acc.phoneIndex, 5)}`,
        role: acc.role,
        isActive: true,
      },
    })
    for (const companyDef of COMPANIES) {
      const cid = companyByCode.get(companyDef.code)?.id
      if (!cid) throw new Error('Company missing')
      const basis = companyDef.code === 'LQS' ? 'CALENDAR' : companyDef.code === 'LKE' ? 'FIXED_30' : 'FIXED_26'
      await tx.companyPayRuleVersion.create({
        data: {
          companyId: cid,
          workingDaysBasis: basis,
          lopDeductionMode: 'GROSS',
          lopDivisor: null,
          otMultiplier: dec('0.00'),
          payrollCutoffDay: 31,
          regularisationWindowDays: 7,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          effectiveFrom: FY_START,
          changeReason: 'Initial demo payroll policy configuration',
          createdById: user.id,
        },
      })
    }
    return user
  })()

  interface LeaveTypeDef {
    name: string
    daysPerYear: number
    isUnpaid: boolean
    isCarryForwardEligible: boolean
    isEncashable: boolean
    accrualRule?: { frequency: string; amount: string; carryForwardCap?: string; expiryMonths?: number; proRateOnJoin?: boolean }
  }

  const LEAVE_TYPE_DEFS: LeaveTypeDef[] = [
    { name: 'Casual Leave', daysPerYear: 12, isUnpaid: false, isCarryForwardEligible: false, isEncashable: false, accrualRule: { frequency: 'YEARLY', amount: '12.00', carryForwardCap: '0.00', expiryMonths: 0, proRateOnJoin: true } },
    { name: 'Sick Leave', daysPerYear: 6, isUnpaid: false, isCarryForwardEligible: false, isEncashable: false, accrualRule: { frequency: 'YEARLY', amount: '6.00', carryForwardCap: '0.00', expiryMonths: 0, proRateOnJoin: true } },
    { name: 'Earned Leave', daysPerYear: 15, isUnpaid: false, isCarryForwardEligible: true, isEncashable: true, accrualRule: { frequency: 'MONTHLY', amount: '1.25', carryForwardCap: '15.00', expiryMonths: 0, proRateOnJoin: true } },
    { name: 'Unpaid Leave', daysPerYear: 0, isUnpaid: true, isCarryForwardEligible: false, isEncashable: false },
  ]

  interface LeaveTypeRow {
    id: string
    name: string
    daysPerYear: number
    isUnpaid: boolean
  }
  const leaveTypeByCompany = new Map<CompanyCode, Map<string, LeaveTypeRow>>()

  for (const def of COMPANIES) {
    const companyId = companyByCode.get(def.code)?.id
    if (!companyId) throw new Error('Company missing')
    const map = new Map<string, LeaveTypeRow>()
    for (const lt of LEAVE_TYPE_DEFS) {
      const row = await tx.leaveType.create({
        data: {
          companyId,
          name: lt.name,
          daysPerYear: lt.daysPerYear,
          isUnpaid: lt.isUnpaid,
          isActive: true,
          isCarryForwardEligible: lt.isCarryForwardEligible,
          isEncashable: lt.isEncashable,
          ...(lt.accrualRule
            ? {
                accrualRule: {
                  create: {
                    frequency: lt.accrualRule.frequency,
                    amount: dec(lt.accrualRule.amount),
                    carryForwardCap: dec(lt.accrualRule.carryForwardCap ?? '0.00'),
                    expiryMonths: lt.accrualRule.expiryMonths ?? 0,
                    proRateOnJoin: lt.accrualRule.proRateOnJoin ?? true,
                  },
                },
              }
            : {}),
        },
      })
      map.set(lt.name, { id: row.id, name: row.name, daysPerYear: row.daysPerYear, isUnpaid: row.isUnpaid })
    }
    leaveTypeByCompany.set(def.code, map)
  }

  // Holidays across previous/current/next calendar years so relative attendance ranges always classify.
  const holidayDefsByYear = (year: number): Array<{ month: number; day: number; name: string }> => [
    { month: 0, day: 1, name: "New Year's Day" },
    { month: 0, day: 26, name: 'Republic Day' },
    { month: 2, day: 8, name: "International Women's Day" },
    { month: 3, day: 14, name: 'Dr. Ambedkar Jayanti' },
    { month: 4, day: 1, name: 'Maharashtra Day' },
    { month: 7, day: 15, name: 'Independence Day' },
    { month: 9, day: 2, name: 'Gandhi Jayanti' },
    { month: 10, day: 8, name: 'Diwali Holiday' },
    { month: 11, day: 25, name: 'Christmas Day' },
  ]

  const holidayKeysByCompany = new Map<CompanyCode, Set<string>>()
  const overrideKeysByCompany = new Map<CompanyCode, Map<string, string>>()
  const workingSundayOffset = TODAY.getUTCDay() === 0 ? 7 : TODAY.getUTCDay()
  const workingSunday = addDays(TODAY, -workingSundayOffset)

  for (const def of COMPANIES) {
    const companyId = companyByCode.get(def.code)?.id
    if (!companyId) throw new Error('Company missing')
    const keys = new Set<string>()
    for (const year of [CURRENT_YEAR - 1, CURRENT_YEAR, CURRENT_YEAR + 1]) {
      for (const h of holidayDefsByYear(year)) {
        const date = utcDate(year, h.month, h.day)
        const key = dateKey(date)
        if (keys.has(key)) continue
        keys.add(key)
        await tx.holiday.create({
          data: { companyId, date, name: h.name, isOptional: h.name === 'Diwali Holiday' },
        })
      }
    }
    holidayKeysByCompany.set(def.code, keys)

    const overrides = new Map<string, string>()
    await tx.calendarOverride.create({
      data: {
        companyId,
        date: workingSunday,
        type: 'WORKING_DAY',
        description: 'Quarter-end working Sunday (synthetic demo)',
      },
    })
    overrides.set(dateKey(workingSunday), 'WORKING_DAY')
    overrideKeysByCompany.set(def.code, overrides)
  }

  // Users, scopes, employees, statutory profiles
  const userIdByEmail = new Map<string, string>()
  const employeeIdByEmail = new Map<string, string>()
  const employeeCodeByEmail = new Map<string, string>()
  const baseSalaryByEmail = new Map<string, Prisma.Decimal>()
  const joinedAtByEmail = new Map<string, Date>()
  const exitDateByEmail = new Map<string, Date>()

  for (const acc of ALL_ACCOUNTS) {
    const password = credentialsByEmail.get(acc.email)
    if (!password) throw new Error(`Missing generated password for ${acc.email}`)
    const companyId = companyByCode.get(acc.companyCode)?.id
    if (!companyId) throw new Error(`Company ${acc.companyCode} missing`)
    const gross = dec(acc.baseSalary)
    const joinedAt = addDays(TODAY, -(acc.joinedYearsAgo * 365 + acc.phoneIndex * 3))
    const exitDate = acc.exitDaysAgo ? addDays(TODAY, -acc.exitDaysAgo) : null
    const dob = utcDate(1985 + (acc.phoneIndex % 16), (acc.phoneIndex * 3) % 12, 1 + ((acc.phoneIndex * 7) % 27))
    const fullName = `${acc.element} ${acc.surname}`

    const user =
      acc.email === ALL_ACCOUNTS[0].email
        ? superadminUserSeed
        : await tx.user.create({
            data: {
              email: acc.email,
              passwordHash: hashPassword(password),
              name: fullName,
              phone: `+91 90000 ${pad(acc.phoneIndex, 5)}`,
              role: acc.role,
              isActive: acc.status !== 'INACTIVE',
            },
          })
    userIdByEmail.set(acc.email, user.id)

    for (const scopeCode of acc.scopeCompanyCodes) {
      const scopeCompanyId = companyByCode.get(scopeCode)?.id
      if (!scopeCompanyId) throw new Error('Scope company missing')
      await tx.userCompanyScope.create({ data: { userId: user.id, companyId: scopeCompanyId } })
    }

    const employee = await tx.employee.create({
      data: {
        userId: user.id,
        employeeCode: acc.employeeCode,
        designation: acc.designation,
        joinedAt,
        status: acc.status,
        exitDate,
        baseSalary: gross,
        firstName: acc.element,
        lastName: acc.surname,
        preferredName: acc.element,
        dateOfBirth: dob,
        gender: acc.gender,
        maritalStatus: acc.phoneIndex % 2 === 0 ? 'MARRIED' : 'SINGLE',
        bloodGroup: ['A+', 'B+', 'O+', 'AB+', 'O-', 'B-'][acc.phoneIndex % 6],
        personalEmail: `${acc.element.toLowerCase()}.personal@demo.unihr.local`,
        alternatePhone: `+91 90009 ${pad(acc.phoneIndex, 5)}`,
        permanentAddress: {
          line1: `Flat ${100 + acc.phoneIndex}, Synthetic Residency`,
          line2: acc.companyCode === 'YBW' ? 'Shivaji Nagar' : 'Baner Road',
          city: 'Pune',
          state: 'Maharashtra',
          postalCode: '411045',
          country: 'India',
        },
        currentAddress: {
          line1: `Flat ${200 + acc.phoneIndex}, Demo Heights`,
          line2: 'Kothrud',
          city: 'Pune',
          state: 'Maharashtra',
          postalCode: '411038',
          country: 'India',
        },
        sameAsPermanent: false,
        emergencyContacts: [
          {
            name: `Synthetic Contact ${acc.phoneIndex}`,
            relation: 'Family',
            phone: `+91 90008 ${pad(acc.phoneIndex, 5)}`,
          },
        ],
        groupJoinedAt: joinedAt,
        probationStatus: PROBATION_STATUS.CONFIRMED,
        probationStartDate: joinedAt,
        probationEndDate: addDays(joinedAt, 90),
        probationConfirmedAt: addDays(joinedAt, 91),
        probationNotes: 'Synthetic demo probation record',
        experienceType: acc.joinedYearsAgo >= 2 ? 'EXPERIENCED' : 'FRESHER',
        statutoryProfile: {
          create: {
            pfApplicable: gross.gte(dec('15000.00')),
            pfCeiling: true,
            esiApplicable: false,
            ptState: 'MH',
            tdsRegime: 'NEW',
          },
        },
      },
    })
    employeeIdByEmail.set(acc.email, employee.id)
    employeeCodeByEmail.set(acc.email, acc.employeeCode)
    baseSalaryByEmail.set(acc.email, gross)
    joinedAtByEmail.set(acc.email, joinedAt)
    if (exitDate) exitDateByEmail.set(acc.email, exitDate)
  }

  // Reporting lines + company assignments
  for (const acc of ALL_ACCOUNTS) {
    const employeeId = employeeIdByEmail.get(acc.email)
    if (!employeeId) throw new Error('Employee missing')
    const managerId = acc.managerEmail ? employeeIdByEmail.get(acc.managerEmail) ?? null : null
    if (managerId) {
      await tx.employee.update({ where: { id: employeeId }, data: { managerId } })
    }
    const companyId = companyByCode.get(acc.companyCode)?.id
    const deptId = departmentIdByCompany.get(acc.companyCode)?.get(acc.department)
    const desigId = designationIdByCompany.get(acc.companyCode)?.get(acc.designation)
    const locationId = locationIdByCompany.get(acc.companyCode)
    const joinedAt = joinedAtByEmail.get(acc.email)
    if (!companyId || !deptId || !desigId || !locationId || !joinedAt) {
      throw new Error(`Master data missing for ${acc.email}`)
    }
    const exitDate = exitDateByEmail.get(acc.email) ?? null
    await tx.employeeCompanyAssignment.create({
      data: {
        employeeId,
        companyId,
        isPrimary: true,
        designation: acc.designation,
        departmentId: deptId,
        designationId: desigId,
        managerId,
        joinedAt,
        employmentType: 'PERMANENT',
        locationId,
        workMode: 'WORK_FROM_OFFICE',
        isActive: acc.status !== 'INACTIVE',
        endedAt: exitDate,
      },
    })
    for (const secondaryCode of acc.secondaryCompanyCodes ?? []) {
      const secondaryCompanyId = companyByCode.get(secondaryCode)?.id
      const secondaryDesigName = acc.secondaryDesignation ?? 'Service Analyst'
      const secondaryDeptName = acc.secondaryDepartment ?? 'Field Services'
      const secondaryDeptId = departmentIdByCompany.get(secondaryCode)?.get(secondaryDeptName)
      const secondaryDesigId = designationIdByCompany.get(secondaryCode)?.get(secondaryDesigName)
      const secondaryLocationId = locationIdByCompany.get(secondaryCode)
      if (!secondaryCompanyId || !secondaryDeptId || !secondaryDesigId || !secondaryLocationId) {
        throw new Error(`Secondary master data missing for ${acc.email}`)
      }
      const secondaryManagerId = acc.secondaryManagerEmail ? employeeIdByEmail.get(acc.secondaryManagerEmail) ?? null : null
      await tx.employeeCompanyAssignment.create({
        data: {
          employeeId,
          companyId: secondaryCompanyId,
          isPrimary: false,
          designation: secondaryDesigName,
          departmentId: secondaryDeptId,
          designationId: secondaryDesigId,
          managerId: secondaryManagerId,
          joinedAt,
          employmentType: 'PERMANENT',
          locationId: secondaryLocationId,
          workMode: 'HYBRID',
          isActive: true,
        },
      })
    }
  }

  // Employee shift assignments + education / previous work experience for realism
  const shiftAssignments: Prisma.EmployeeShiftAssignmentCreateManyInput[] = []
  const educationRows: Prisma.EmployeeEducationCreateManyInput[] = []
  const workExperienceRows: Prisma.EmployeeWorkExperienceCreateManyInput[] = []
  const employeesForHistory = ALL_ACCOUNTS.slice(0, 12)
  for (const acc of ALL_ACCOUNTS) {
    const employeeId = employeeIdByEmail.get(acc.email)
    const shiftId = shiftIdByCompany.get(acc.companyCode)
    const joinedAt = joinedAtByEmail.get(acc.email)
    if (!employeeId || !shiftId || !joinedAt) throw new Error('Shift assignment data missing')
    shiftAssignments.push({
      employeeId,
      shiftId,
      effectiveFrom: joinedAt,
      effectiveTo: exitDateByEmail.get(acc.email) ?? null,
    })
  }
  for (let i = 0; i < employeesForHistory.length; i++) {
    const acc = employeesForHistory[i]
    const employeeId = employeeIdByEmail.get(acc.email)
    if (!employeeId) continue
    educationRows.push({
      employeeId,
      qualification: i % 4 === 0 ? 'M.E.' : i % 3 === 0 ? 'MBA' : 'B.E.',
      specialization: i % 3 === 0 ? 'Human Resources' : 'Computer Engineering',
      institution: 'Demo Institute of Technology, Pune',
      yearOfPassing: 2012 + (i % 8),
      isHighest: true,
    })
    if (acc.joinedYearsAgo >= 4) {
      workExperienceRows.push({
        employeeId,
        companyName: 'Synthetic Demo Services Pvt. Ltd.',
        designation: 'Associate',
        joiningDate: utcDate(2015 + (i % 4), 0, 15),
        lastWorkingDate: utcDate(2019 + (i % 4), 11, 20),
      })
    }
  }
  await createManyChunks(shiftAssignments, (chunk) => tx.employeeShiftAssignment.createMany({ data: chunk }))
  await createManyChunks(educationRows, (chunk) => tx.employeeEducation.createMany({ data: chunk }))
  await createManyChunks(workExperienceRows, (chunk) => tx.employeeWorkExperience.createMany({ data: chunk }))

  // Employee lifecycle for the exited synthetic employee (Chlorine, LQS)
  const exitedAcc = ALL_ACCOUNTS.find((a) => a.element === 'Chlorine')
  if (!exitedAcc) throw new Error('Exited employee definition missing')
  const exitedEmployeeId = employeeIdByEmail.get(exitedAcc.email)
  const exitedExitDate = exitDateByEmail.get(exitedAcc.email)
  const hrLqsUserId = userIdByEmail.get('hr.lqs@demo.unihr.local')
  const adminLqsUserId = userIdByEmail.get('admin.lqs@demo.unihr.local')
  const hrLkeUserId = userIdByEmail.get('hr.lke@demo.unihr.local')
  const hrYbwUserId = userIdByEmail.get('hr.ybw@demo.unihr.local')
  const adminYbwUserId = userIdByEmail.get('admin.ybw@demo.unihr.local')
  const adminLkeUserId = userIdByEmail.get('admin.lke@demo.unihr.local')
  if (!exitedEmployeeId || !exitedExitDate || !hrLqsUserId || !adminLqsUserId || !superadminUserSeed) {
    throw new Error('Lifecycle users missing')
  }
  const exitCompanyId = companyByCode.get(exitedAcc.companyCode)?.id
  if (!exitCompanyId) throw new Error('Exit company missing')
  const resignation = await tx.employeeResignationRequest.create({
    data: {
      employeeId: exitedEmployeeId,
      companyIds: [exitCompanyId],
      resignationDate: addDays(exitedExitDate, -30),
      reason: 'Better career opportunity (synthetic demo)',
      proposedLastWorkingDate: exitedExitDate,
      noticePeriodDays: 30,
      status: 'COMPLETED',
      submittedById: userIdByEmail.get(exitedAcc.email) ?? adminLqsUserId,
      hrReviewerId: hrLqsUserId,
      hrReviewedAt: addDays(exitedExitDate, -28),
      hrRecommendation: 'RECOMMEND_APPROVE',
      hrComments: 'Clearance completed and handover accepted',
      saApproverId: superadminUserSeed.id,
      saApprovedAt: addDays(exitedExitDate, -26),
      saDecisionReason: 'Approved for completion of notice period',
      approvedLastWorkingDate: exitedExitDate,
      actualLastWorkingDate: exitedExitDate,
      noticeShortfallDays: 0,
    },
  })
  await tx.employeeExitRecord.create({
    data: {
      employeeId: exitedEmployeeId,
      resignationRequestId: resignation.id,
      exitType: 'RESIGNATION',
      status: 'COMPLETED',
      companyIds: [exitCompanyId],
      effectiveDate: exitedExitDate,
      actualLastWorkingDate: exitedExitDate,
      appliedAt: addDays(exitedExitDate, -25),
      reason: 'Resignation - synthetic demo record',
      createdById: hrLqsUserId,
      workHandoverDone: true,
      assetReturnDone: true,
      hrClearanceDone: true,
      accountsClearanceDone: true,
      itClearanceDone: true,
      exitInterviewDone: true,
      exitInterviewNotes: 'Smooth exit; feedback recorded (synthetic demo)',
      clearanceRemarks: 'All clearances complete (synthetic demo)',
      relievingLetterStatus: 'ISSUED',
      relievingLetterIssuedAt: addDays(exitedExitDate, -2),
      relievingLetterAuthorizedById: superadminUserSeed.id,
      experienceLetterStatus: 'ISSUED',
      experienceLetterIssuedAt: addDays(exitedExitDate, -1),
      experienceLetterAuthorizedById: superadminUserSeed.id,
    },
  })

  // Employee profile change request (pending) and probation action request (approved) for workflow examples
  const kryptonEmployeeId = employeeIdByEmail.get('employee.lqs@demo.unihr.local')
  if (kryptonEmployeeId) {
    await tx.employeeProfileChangeRequest.create({
      data: {
        employeeId: kryptonEmployeeId,
        companyId: companyByCode.get('LQS')?.id ?? (() => { throw new Error('LQS missing') })(),
        requestedById: userIdByEmail.get('employee.lqs@demo.unihr.local') ?? hrLqsUserId,
        section: 'CONTACT',
        status: 'PENDING',
        proposedData: { alternatePhone: '+91 90009 00999' },
        baselineData: { alternatePhone: '+91 90009 00005' },
      },
    })
  }
  const oxygenAcc = ALL_ACCOUNTS.find((a) => a.element === 'Oxygen')
  if (oxygenAcc) {
    const oxygenEmployeeId = employeeIdByEmail.get(oxygenAcc.email)
    const oxygenJoinedAt = joinedAtByEmail.get(oxygenAcc.email)
    if (oxygenEmployeeId && oxygenJoinedAt) {
      await tx.employeeProbationHistory.create({
        data: {
          employeeId: oxygenEmployeeId,
          action: 'CONFIRMATION',
          previousStatus: PROBATION_STATUS.ON_PROBATION,
          newStatus: PROBATION_STATUS.CONFIRMED,
          previousStartDate: oxygenJoinedAt,
          newStartDate: oxygenJoinedAt,
          previousEndDate: addDays(oxygenJoinedAt, 90),
          newEndDate: addDays(oxygenJoinedAt, 90),
          effectiveDate: addDays(oxygenJoinedAt, 91),
          reason: 'Probation confirmed after review (synthetic demo)',
          actorUserId: hrLqsUserId,
        },
      })
    }
  }

  const requireUserId = (email: string): string => {
    const id = userIdByEmail.get(email)
    if (!id) throw new Error(`User missing for ${email}`)
    return id
  }
  const requireEmployeeId = (email: string): string => {
    const id = employeeIdByEmail.get(email)
    if (!id) throw new Error(`Employee missing for ${email}`)
    return id
  }
  const requireCompanyId = (code: CompanyCode): string => {
    const id = companyByCode.get(code)?.id
    if (!id) throw new Error(`Company missing for ${code}`)
    return id
  }
  const accountByEmail = new Map(ALL_ACCOUNTS.map((a) => [a.email, a]))

  // Leave requests + balances + opening ledger
  interface LeaveReqDef {
    email: string
    leaveType: string
    startOffset: number
    days: number
    status: string
    reviewerEmail?: string
    reason: string
  }
  const LEAVE_REQUESTS: LeaveReqDef[] = [
    { email: 'employee.lqs@demo.unihr.local', leaveType: 'Casual Leave', startOffset: -18, days: 2, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'hr.lqs@demo.unihr.local', reason: 'Family function attendance' },
    { email: 'employee.lke@demo.unihr.local', leaveType: 'Sick Leave', startOffset: -10, days: 1, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'hr.lke@demo.unihr.local', reason: 'Fever and rest advised' },
    { email: 'employee.ybw@demo.unihr.local', leaveType: 'Casual Leave', startOffset: -7, days: 1, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'hr.ybw@demo.unihr.local', reason: 'Personal work at bank' },
    { email: 'manager.lqs@demo.unihr.local', leaveType: 'Earned Leave', startOffset: -22, days: 2, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'admin.lqs@demo.unihr.local', reason: 'Short family trip' },
    { email: 'hr.lqs@demo.unihr.local', leaveType: 'Sick Leave', startOffset: -4, days: 1, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'admin.lqs@demo.unihr.local', reason: 'Migraine and medical checkup' },
    { email: 'shared.employee@demo.unihr.local', leaveType: 'Casual Leave', startOffset: -14, days: 1, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'hr.lqs@demo.unihr.local', reason: 'Apartment maintenance visit' },
    { email: 'oxygen@demo.unihr.local', leaveType: 'Earned Leave', startOffset: -30, days: 2, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'admin.lqs@demo.unihr.local', reason: 'Annual family vacation' },
    { email: 'aluminium@demo.unihr.local', leaveType: 'Casual Leave', startOffset: -12, days: 1, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'hr.lke@demo.unihr.local', reason: 'Vehicle registration work' },
    { email: 'selenium@demo.unihr.local', leaveType: 'Casual Leave', startOffset: -6, days: 1, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'hr.ybw@demo.unihr.local', reason: 'Personal leave for relocation' },
    { email: 'employee.lqs@demo.unihr.local', leaveType: 'Earned Leave', startOffset: 6, days: 2, status: LEAVE_STATUS.PENDING, reason: 'Planned short break next week' },
    { email: 'employee.lke@demo.unihr.local', leaveType: 'Casual Leave', startOffset: 8, days: 1, status: LEAVE_STATUS.PENDING, reason: 'Personal errand' },
    { email: 'employee.ybw@demo.unihr.local', leaveType: 'Sick Leave', startOffset: 4, days: 1, status: LEAVE_STATUS.PENDING, reason: 'Medical follow-up appointment' },
    { email: 'oxygen@demo.unihr.local', leaveType: 'Unpaid Leave', startOffset: 5, days: 1, status: LEAVE_STATUS.PENDING, reason: 'Personal travel beyond leave balance' },
    { email: 'magnesium@demo.unihr.local', leaveType: 'Earned Leave', startOffset: -25, days: 1, status: LEAVE_STATUS.REJECTED, reviewerEmail: 'admin.lke@demo.unihr.local', reason: 'Peak client service week' },
    { email: 'gallium@demo.unihr.local', leaveType: 'Casual Leave', startOffset: -15, days: 1, status: LEAVE_STATUS.REJECTED, reviewerEmail: 'hr.ybw@demo.unihr.local', reason: 'Batch admissions drive day' },
    { email: 'iron@demo.unihr.local', leaveType: 'Sick Leave', startOffset: -9, days: 1, status: LEAVE_STATUS.CANCELLED, reason: 'Recovered and rejoined same day' },
    { email: 'sulfur@demo.unihr.local', leaveType: 'Casual Leave', startOffset: 10, days: 1, status: LEAVE_STATUS.CANCELLED, reason: 'Travel plan cancelled' },
    { email: 'nitrogen@demo.unihr.local', leaveType: 'Earned Leave', startOffset: -34, days: 2, status: LEAVE_STATUS.APPROVED, reviewerEmail: 'admin.lqs@demo.unihr.local', reason: 'Family event out of town' },
  ]

  const usedLeaveByKey = new Map<string, Prisma.Decimal>()
  const leaveOverrideKeys = new Set<string>()
  for (const def of LEAVE_REQUESTS) {
    const acc = accountByEmail.get(def.email)
    if (!acc) throw new Error(`Leave requester missing: ${def.email}`)
    const employeeId = requireEmployeeId(def.email)
    const lt = leaveTypeByCompany.get(acc.companyCode)?.get(def.leaveType)
    if (!lt) throw new Error(`Leave type missing: ${def.leaveType}`)
    const startDate = addDays(TODAY, def.startOffset)
    const endDate = addDays(startDate, def.days - 1)
    const reviewerId = def.reviewerEmail ? requireUserId(def.reviewerEmail) : null
    const reviewedAt = def.status === LEAVE_STATUS.PENDING || def.status === LEAVE_STATUS.CANCELLED ? null : addDays(startDate, -1)
    await tx.leaveRequest.create({
      data: {
        employeeId,
        leaveTypeId: lt.id,
        startDate,
        endDate,
        deductibleDays: dec(def.days.toFixed(2)),
        sandwichDays: dec('0.00'),
        lopSandwichDays: dec('0.00'),
        reason: def.reason,
        status: def.status,
        reviewedById: reviewerId,
        reviewComment:
          def.status === LEAVE_STATUS.APPROVED
            ? 'Approved by reporting manager and HR'
            : def.status === LEAVE_STATUS.REJECTED
              ? 'Rejected due to operational requirements'
              : def.status === LEAVE_STATUS.CANCELLED
                ? 'Cancelled by employee'
                : null,
        reviewedAt,
        ...(def.status === LEAVE_STATUS.CANCELLED
          ? { cancellationStatus: 'CANCELLED', cancellationReason: def.reason, cancellationRequestedAt: addDays(TODAY, -1), cancellationReviewedAt: addDays(TODAY, -1) }
          : {}),
      },
    })
    if (def.status === LEAVE_STATUS.APPROVED) {
      const key = `${employeeId}:${lt.id}`
      usedLeaveByKey.set(key, (usedLeaveByKey.get(key) ?? dec('0.00')).add(dec(def.days)))
      for (let d = 0; d < def.days; d++) {
        leaveOverrideKeys.add(`${employeeId}:${dateKey(addDays(startDate, d))}`)
      }
    }
  }

  for (const acc of ALL_ACCOUNTS) {
    const employeeId = requireEmployeeId(acc.email)
    const companyId = requireCompanyId(acc.companyCode)
    const ltMap = leaveTypeByCompany.get(acc.companyCode)
    if (!ltMap) throw new Error('Leave type map missing')
    for (const lt of ltMap.values()) {
      if (lt.isUnpaid) continue
      const credited = dec(lt.daysPerYear.toFixed(2))
      const usedRaw = usedLeaveByKey.get(`${employeeId}:${lt.id}`) ?? dec('0.00')
      const used = usedRaw.gt(credited) ? credited : usedRaw
      await tx.leaveBalance.create({
        data: {
          employeeId,
          leaveTypeId: lt.id,
          year: CURRENT_YEAR,
          credited,
          carriedForward: dec('0.00'),
          used,
          lapsed: dec('0.00'),
          encashed: dec('0.00'),
        },
      })
      await tx.leaveAccrualLedger.create({
        data: {
          companyId,
          employeeId,
          leaveTypeId: lt.id,
          year: CURRENT_YEAR,
          month: 0,
          entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
          deltaDays: credited,
          reason: 'Demo environment opening leave balance',
          runId: null,
          actorUserId: null,
        },
      })
    }
  }

  // Attendance for the last 45 days (active employees, primary company only)
  const activeAccounts = ALL_ACCOUNTS.filter((a) => a.status === 'ACTIVE')
  const attendanceRows: Prisma.AttendanceCreateManyInput[] = []
  for (let empIdx = 0; empIdx < activeAccounts.length; empIdx++) {
    const acc = activeAccounts[empIdx]
    const employeeId = requireEmployeeId(acc.email)
    const companyId = requireCompanyId(acc.companyCode)
    const shiftId = shiftIdByCompany.get(acc.companyCode)
    const holidayKeys = holidayKeysByCompany.get(acc.companyCode) ?? new Set<string>()
    const overrideKeys = overrideKeysByCompany.get(acc.companyCode) ?? new Map<string, string>()
    for (let offset = 1; offset <= 45; offset++) {
      const date = addDays(TODAY, -offset)
      const key = dateKey(date)
      const leaveKey = `${employeeId}:${key}`
      const overrideType = overrideKeys.get(key)
      let status: string = ATTENDANCE_STATUS.PRESENT
      let checkIn: Date | null = istDateTime(date, 9, 28)
      let checkOut: Date | null = istDateTime(date, 18, 35)
      let lateMinutes = 0
      let earlyExitMinutes = 0
      let isLop = false
      let note: string | null = null
      let source: string = empIdx % 2 === 0 ? 'BIOMETRIC' : 'WEB'

      const variant = (empIdx * 7 + offset * 5 + date.getUTCDate()) % 37
      if (leaveOverrideKeys.has(leaveKey)) {
        status = ATTENDANCE_STATUS.LEAVE
        checkIn = null
        checkOut = null
        note = 'Approved leave'
        source = 'MANUAL'
      } else if (overrideType === 'WORKING_DAY') {
        status = ATTENDANCE_STATUS.PRESENT
        note = 'Calendar override: working Sunday (quarter-end close)'
      } else if (holidayKeys.has(key)) {
        status = ATTENDANCE_STATUS.HOLIDAY
        checkIn = null
        checkOut = null
        note = 'Company holiday'
        source = 'MANUAL'
      } else if (date.getUTCDay() === 0 || overrideType === 'WEEK_OFF') {
        status = ATTENDANCE_STATUS.WEEK_OFF
        checkIn = null
        checkOut = null
        note = 'Weekly off'
        source = 'MANUAL'
      } else if (overrideType === 'HOLIDAY') {
        status = ATTENDANCE_STATUS.HOLIDAY
        checkIn = null
        checkOut = null
        note = 'Calendar override holiday'
        source = 'MANUAL'
      } else if (variant === 0) {
        status = ATTENDANCE_STATUS.ABSENT
        checkIn = null
        checkOut = null
        isLop = true
        note = 'Unplanned absence'
        source = 'MANUAL'
      } else if (variant === 5 || variant === 23) {
        status = ATTENDANCE_STATUS.WFH
        checkIn = istDateTime(date, 9, 35)
        checkOut = istDateTime(date, 18, 30)
        note = 'Approved work from home day'
      } else if (variant === 11) {
        status = ATTENDANCE_STATUS.HALF_DAY
        checkIn = istDateTime(date, 9, 30)
        checkOut = istDateTime(date, 13, 30)
        earlyExitMinutes = 300
        note = 'Half day approved'
      } else if (variant === 17) {
        status = ATTENDANCE_STATUS.LATE
        checkIn = istDateTime(date, 9, 55)
        checkOut = istDateTime(date, 18, 40)
        lateMinutes = 25
        note = 'Late arrival beyond grace period'
      } else {
        status = ATTENDANCE_STATUS.PRESENT
      }

      attendanceRows.push({
        employeeId,
        companyId,
        date,
        checkIn,
        checkOut,
        status,
        source,
        note,
        lateMinutes,
        earlyExitMinutes,
        otMinutes: 0,
        isLop,
        shiftId,
        classifiedAt: istDateTime(date, 19, 0),
      })
    }
  }
  await createManyChunks(attendanceRows, (chunk) => tx.attendance.createMany({ data: chunk }), 600)

  // Attendance summaries for previous two months
  const summaryMonths = [monthStart(TODAY, -2), monthStart(TODAY, -1)]
  for (let mIdx = 0; mIdx < summaryMonths.length; mIdx++) {
    const ms = summaryMonths[mIdx]
    const month = ms.getUTCMonth() + 1
    const year = ms.getUTCFullYear()
    const summaryRows: Prisma.AttendanceSummaryCreateManyInput[] = activeAccounts.map((acc, idx) => ({
      employeeId: requireEmployeeId(acc.email),
      companyId: requireCompanyId(acc.companyCode),
      month,
      year,
      presentDays: dec((21 + (idx % 3)).toFixed(2)),
      lopDays: dec(idx % 5 === 0 ? '1.00' : '0.00'),
      otHours: dec('0.00'),
    }))
    await createManyChunks(summaryRows, (chunk) => tx.attendanceSummary.createMany({ data: chunk }))
  }

  // Regularisation workflow examples
  interface RegDef {
    email: string
    offset: number
    requestedStatus: string
    reason: string
    status: string
    reviewerEmail?: string
    reviewComment?: string
  }
  const REG_DEFS: RegDef[] = [
    { email: 'employee.lqs@demo.unihr.local', offset: 3, requestedStatus: 'PRESENT', reason: 'Biometric device was offline during morning punch', status: 'PENDING' },
    { email: 'employee.lke@demo.unihr.local', offset: 5, requestedStatus: 'WFH', reason: 'Worked from home due to society maintenance', status: 'APPROVED', reviewerEmail: 'hr.lke@demo.unihr.local', reviewComment: 'Approved based on manager confirmation' },
    { email: 'employee.ybw@demo.unihr.local', offset: 4, requestedStatus: 'PRESENT', reason: 'Forgot to punch out after late batch session', status: 'REJECTED', reviewerEmail: 'hr.ybw@demo.unihr.local', reviewComment: 'Insufficient supporting record' },
    { email: 'oxygen@demo.unihr.local', offset: 2, requestedStatus: 'PRESENT', reason: 'Client audit visit at off-site location', status: 'PENDING' },
  ]
  for (const def of REG_DEFS) {
    const acc = accountByEmail.get(def.email)
    if (!acc) throw new Error('Regularisation employee missing')
    const date = addDays(TODAY, -def.offset)
    const reviewerId = def.reviewerEmail ? requireUserId(def.reviewerEmail) : null
    await tx.attendanceRegularisation.create({
      data: {
        employeeId: requireEmployeeId(def.email),
        companyId: requireCompanyId(acc.companyCode),
        attendanceId: null,
        date,
        requestedStatus: def.requestedStatus,
        requestedCheckIn: istDateTime(date, 9, 30),
        requestedCheckOut: istDateTime(date, 18, 30),
        reason: def.reason,
        status: def.status,
        reviewedById: reviewerId,
        reviewComment: def.reviewComment ?? null,
        reviewedAt: reviewerId ? addDays(TODAY, -Math.max(1, def.offset - 1)) : null,
        createdAt: addDays(TODAY, -def.offset),
      },
    })
  }

  // Late punch queue and payroll adjustments
  const latePunchDefs = [
    { email: 'employee.lqs@demo.unihr.local', offset: 3, status: 'PENDING' },
    { email: 'shared.employee@demo.unihr.local', offset: 6, status: 'PENDING' },
    { email: 'employee.lke@demo.unihr.local', offset: 8, status: 'REJECTED' },
  ]
  for (const def of latePunchDefs) {
    const acc = accountByEmail.get(def.email)
    if (!acc) continue
    const date = addDays(TODAY, -def.offset)
    await tx.latePunchQueue.create({
      data: {
        companyId: requireCompanyId(acc.companyCode),
        employeeId: requireEmployeeId(def.email),
        punchDate: date,
        punchTime: istDateTime(date, 20, 15),
        deviceId: 'BIO-DEMO-01',
        status: def.status,
        targetMonth: date.getUTCMonth() + 1,
        targetYear: date.getUTCFullYear(),
        ...(def.status === 'REJECTED'
          ? {
              rejectReason: 'Punch was outside the allowed regularisation window',
              resolvedAt: addDays(date, 1),
              resolvedById: hrLkeUserId,
            }
          : {}),
      },
    })
  }

  const prevMonth = monthStart(TODAY, -1)
  const prev2Month = monthStart(TODAY, -2)
  await tx.payrollAdjustment.createMany({
    data: [
      {
        companyId: requireCompanyId('LQS'),
        employeeId: requireEmployeeId('employee.lqs@demo.unihr.local'),
        creditDays: dec('1.00'),
        amount: dec('1500.00'),
        type: 'ADDITION',
        reason: 'Quarterly team excellence award (synthetic demo)',
        status: 'APPROVED',
        targetMonth: prevMonth.getUTCMonth() + 1,
        targetYear: prevMonth.getUTCFullYear(),
      },
      {
        companyId: requireCompanyId('LKE'),
        employeeId: requireEmployeeId('hr.lke@demo.unihr.local'),
        creditDays: null,
        amount: dec('500.00'),
        type: 'DEDUCTION',
        reason: 'Canteen recovery adjustment (synthetic demo)',
        status: 'PENDING',
        targetMonth: prevMonth.getUTCMonth() + 1,
        targetYear: prevMonth.getUTCFullYear(),
      },
    ],
  })

  // Work reports (last 8 working days) and manager comments
  const recentWorkDates: Date[] = []
  for (let offset = 1; offset <= 25 && recentWorkDates.length < 8; offset++) {
    const candidate = addDays(TODAY, -offset)
    if (candidate.getUTCDay() === 0) continue
    recentWorkDates.push(candidate)
  }
  const tasksByCompany: Record<CompanyCode, string[]> = {
    LQS: [
      'Reviewed quality inspection reports and closed open CAPA items.',
      'Prepared weekly quality metrics deck for the operations review.',
      'Coordinated supplier audit documentation and follow-up actions.',
      'Updated process checklists and verified calibration records.',
      'Supported client quality call with root-cause analysis summary.',
    ],
    LKE: [
      'Completed scheduled field service visits and updated service tickets.',
      'Prepared daily operations handover and escalated pending client issues.',
      'Updated site safety observations and closed preventive actions.',
      'Verified documentation for completed service jobs.',
      'Coordinated material dispatch with the warehouse team.',
    ],
    YBW: [
      'Conducted classroom sessions and updated batch progress tracker.',
      'Followed up with hiring partners on shortlisted student profiles.',
      'Reviewed admission enquiries and scheduled counselling calls.',
      'Updated student attendance and shared mentor notes.',
      'Coordinated assessment schedule for ongoing batches.',
    ],
  }
  const workReportRows: Prisma.DailyWorkReportCreateManyInput[] = []
  for (let empIdx = 0; empIdx < activeAccounts.length; empIdx++) {
    const acc = activeAccounts[empIdx]
    const companyId = requireCompanyId(acc.companyCode)
    const employeeId = requireEmployeeId(acc.email)
    const taskList = tasksByCompany[acc.companyCode]
    for (let dIdx = 0; dIdx < recentWorkDates.length; dIdx++) {
      const date = recentWorkDates[dIdx]
      workReportRows.push({
        employeeId,
        companyId,
        date,
        tasks: `${taskList[(empIdx + dIdx) % taskList.length]} Synthetic demo entry for ${acc.element}.`,
        hoursWorked: 8 + ((empIdx + dIdx) % 3) * 0.5,
        blockers: (empIdx + dIdx) % 11 === 0 ? 'Waiting on external vendor confirmation.' : null,
        status: dIdx < 2 ? REPORT_STATUS.SUBMITTED : REPORT_STATUS.REVIEWED,
        createdAt: istDateTime(date, 18, 50),
      })
    }
  }
  await createManyChunks(workReportRows, (chunk) => tx.dailyWorkReport.createMany({ data: chunk }))

  const reviewerByCompany: Record<CompanyCode, string> = {
    LQS: requireUserId('manager.lqs@demo.unihr.local'),
    LKE: adminLkeUserId ?? requireUserId('admin.lke@demo.unihr.local'),
    YBW: adminYbwUserId ?? requireUserId('admin.ybw@demo.unihr.local'),
  }
  const createdReports = await tx.dailyWorkReport.findMany({
    where: { companyId: { in: [requireCompanyId('LQS'), requireCompanyId('LKE'), requireCompanyId('YBW')] } },
    select: { id: true, companyId: true, status: true, employeeId: true },
  })
  const companyCodeById = new Map<string, CompanyCode>([
    [requireCompanyId('LQS'), 'LQS'],
    [requireCompanyId('LKE'), 'LKE'],
    [requireCompanyId('YBW'), 'YBW'],
  ])
  const commentRows: Prisma.WorkReportCommentCreateManyInput[] = []
  for (let i = 0; i < createdReports.length; i++) {
    const report = createdReports[i]
    if (report.status !== REPORT_STATUS.REVIEWED) continue
    if (i % 3 !== 0) continue
    const code = companyCodeById.get(report.companyId)
    if (!code) continue
    commentRows.push({
      reportId: report.id,
      userId: reviewerByCompany[code],
      comment: 'Reviewed. Good progress; continue tracking open actions in the next update.',
      createdAt: addDays(TODAY, -1),
    })
  }
  await createManyChunks(commentRows, (chunk) => tx.workReportComment.createMany({ data: chunk }))

  // Recruitment (jobs + applications)
  interface JobDef {
    companyCode: CompanyCode
    title: string
    department: string
    openings: number
    status: string
    description: string
    ageDays: number
  }
  const JOB_DEFS: JobDef[] = [
    { companyCode: 'LQS', title: 'Senior Quality Engineer', department: 'Quality Engineering', openings: 2, status: JOB_STATUSES[0], description: 'Lead quality inspections and supplier audits for manufacturing clients.', ageDays: 18 },
    { companyCode: 'LQS', title: 'Finance Executive', department: 'Finance', openings: 1, status: JOB_STATUSES[0], description: 'Support monthly accounting, MIS and statutory records.', ageDays: 25 },
    { companyCode: 'LQS', title: 'Sales Executive', department: 'Sales & Client Relations', openings: 2, status: JOB_STATUSES[1], description: 'Develop new client relationships in western India.', ageDays: 35 },
    { companyCode: 'LQS', title: 'HR Executive', department: 'Human Resources', openings: 1, status: JOB_STATUSES[2], description: 'Campus hiring and employee engagement support.', ageDays: 55 },
    { companyCode: 'LKE', title: 'Field Service Engineer', department: 'Field Services', openings: 3, status: JOB_STATUSES[0], description: 'Attend field service calls and preventive maintenance visits.', ageDays: 15 },
    { companyCode: 'LKE', title: 'HSE Officer', department: 'HSE & Compliance', openings: 1, status: JOB_STATUSES[0], description: 'Maintain site safety documentation and training records.', ageDays: 22 },
    { companyCode: 'LKE', title: 'Business Development Executive', department: 'Business Development', openings: 1, status: JOB_STATUSES[1], description: 'Build new service contracts and lead qualification.', ageDays: 40 },
    { companyCode: 'LKE', title: 'Operations Coordinator', department: 'Operations', openings: 1, status: JOB_STATUSES[2], description: 'Coordinate service schedules and dispatch.', ageDays: 60 },
    { companyCode: 'YBW', title: 'Full Stack Trainer', department: 'Training Operations', openings: 1, status: JOB_STATUSES[0], description: 'Deliver full stack curriculum for ongoing batches.', ageDays: 20 },
    { companyCode: 'YBW', title: 'Placement Coordinator', department: 'Placements', openings: 2, status: JOB_STATUSES[0], description: 'Manage hiring partner relationships and student placements.', ageDays: 12 },
    { companyCode: 'YBW', title: 'Admissions Counsellor', department: 'Admissions & Counselling', openings: 1, status: JOB_STATUSES[1], description: 'Handle enquiries, counselling sessions and enrolment follow-ups.', ageDays: 30 },
    { companyCode: 'YBW', title: 'Student Success Officer', department: 'Student Success', openings: 1, status: JOB_STATUSES[2], description: 'Track batch attendance, assessments and student support.', ageDays: 48 },
  ]
  const jobIds: string[] = []
  for (const def of JOB_DEFS) {
    const job = await tx.jobOpening.create({
      data: {
        companyId: requireCompanyId(def.companyCode),
        title: def.title,
        department: def.department,
        description: def.description,
        openings: def.openings,
        status: def.status,
        createdAt: daysAgo(def.ageDays),
      },
    })
    jobIds.push(job.id)
  }
  const applicantNames = [
    'Amit Shrestha', 'Bhavna Chitale', 'Chirag Solanki', 'Devika Menon', 'Eshan Kapoor',
    'Farah Sheikh', 'Gaurav Khandelwal', 'Harini Subramanian', 'Imran Qureshi', 'Janhavi Phadke',
    'Kunal Bansal', 'Lavanya Nair', 'Mihir Sathe', 'Nisha Pillai', 'Omkar Bhagwat',
    'Pallavi Raut', 'Rishabh Mehta', 'Sanya Ahuja', 'Tejas Bhide', 'Uma Joshi',
    'Vikram Bhatia', 'Wamika Sane', 'Xander Dsouza', 'Yashika Arora', 'Zoya Mirza',
    'Aniket Bhalerao', 'Rutuja Shinde', 'Sarthak Naik', 'Trisha Kulkarni', 'Uday Deshpande',
    'Varada Kulkarni', 'Yogesh Patil', 'Aarohi Gokhale', 'Dhruv Joshi', 'Ira Nair', 'Kabir Verma',
  ]
  const jobApplicationRows: Prisma.JobApplicationCreateManyInput[] = []
  for (let jobIdx = 0; jobIdx < jobIds.length; jobIdx++) {
    for (let k = 0; k < 3; k++) {
      const appIdx = jobIdx * 3 + k
      const name = applicantNames[appIdx % applicantNames.length]
      const status = [APP_STATUS.NEW, APP_STATUS.SCREENING, APP_STATUS.INTERVIEW, APP_STATUS.OFFER, APP_STATUS.HIRED, APP_STATUS.REJECTED][(jobIdx + k) % 6]
      jobApplicationRows.push({
        jobOpeningId: jobIds[jobIdx],
        name,
        email: `applicant${pad(appIdx + 1, 3)}@demo-applicants.example`,
        phone: `+91 90010 ${pad(appIdx + 1, 5)}`,
        experience: (appIdx % 7) * 1.5,
        resumeNote: 'Synthetic demo application; resume summary available on request.',
        status,
        notes: k === 2 ? 'Follow-up scheduled by recruiting team.' : null,
        createdAt: daysAgo(30 - (appIdx % 20)),
      })
    }
  }
  await tx.jobApplication.createMany({ data: jobApplicationRows })

  // Performance reviews and KPIs
  const previousQuarter = quarterLabel(TODAY, -1)
  const currentQuarter = quarterLabel(TODAY, 0)
  const reviewRows: Prisma.PerformanceReviewCreateManyInput[] = []
  const kpiRows: Prisma.KPICreateManyInput[] = []
  for (let idx = 0; idx < activeAccounts.length; idx++) {
    const acc = activeAccounts[idx]
    const employeeId = requireEmployeeId(acc.email)
    const managerEmail = acc.managerEmail && userIdByEmail.has(acc.managerEmail) ? acc.managerEmail : acc.companyCode === 'LQS' ? 'admin.lqs@demo.unihr.local' : acc.companyCode === 'LKE' ? 'admin.lke@demo.unihr.local' : 'admin.ybw@demo.unihr.local'
    const reviewerId = requireUserId(managerEmail)
    reviewRows.push({
      employeeId,
      reviewerId,
      period: previousQuarter,
      goals: `Achieve ${acc.designation} quarterly objectives for ${acc.companyCode}.`,
      rating: 3.5 + (idx % 5) * 0.25,
      comments: 'Consistent performance with strong ownership on assigned tasks.',
      status: REVIEW_STATUS.COMPLETED,
      createdAt: addDays(TODAY, -45 + (idx % 10)),
    })
    reviewRows.push({
      employeeId,
      reviewerId,
      period: currentQuarter,
      goals: `Deliver current quarter priorities for ${acc.designation} and support team goals.`,
      rating: null,
      comments: null,
      status: REVIEW_STATUS.PENDING,
      createdAt: addDays(TODAY, -5),
    })
    kpiRows.push({
      employeeId,
      title: 'On-time delivery',
      target: 95,
      achieved: 82 + (idx % 12),
      unit: '%',
      period: currentQuarter,
    })
    kpiRows.push({
      employeeId,
      title: 'Quality score',
      target: 90,
      achieved: 78 + (idx % 13),
      unit: '%',
      period: currentQuarter,
    })
  }
  await createManyChunks(reviewRows, (chunk) => tx.performanceReview.createMany({ data: chunk }))
  await createManyChunks(kpiRows, (chunk) => tx.kPI.createMany({ data: chunk }))

  // Announcements
  await tx.announcement.createMany({
    data: [
      {
        companyId: null,
        title: 'Group Town Hall - Quarterly Update',
        content: 'All teams are invited to the quarterly group town hall. Leadership will share business updates, wins and priorities for the coming quarter. Attendance is encouraged for all employees across LQS, LKE and YBW.',
        createdById: superadminUserSeed.id,
        createdAt: daysAgo(4),
      },
      {
        companyId: null,
        title: 'Annual policy refresher reminder',
        content: 'Please complete the annual compliance and information security refresher training before the due date. Contact your HR representative if you need assistance accessing the training module.',
        createdById: superadminUserSeed.id,
        createdAt: daysAgo(12),
      },
      {
        companyId: requireCompanyId('LQS'),
        title: 'LQS Pune office maintenance notice',
        content: 'Scheduled electrical maintenance will take place at the Baner office this weekend. Work-from-home is recommended for teams whose work does not require physical attendance.',
        createdById: requireUserId('admin.lqs@demo.unihr.local'),
        createdAt: daysAgo(2),
      },
      {
        companyId: requireCompanyId('LKE'),
        title: 'LKE field service safety reminder',
        content: 'Field teams must complete the pre-visit safety checklist before attending client sites. Report any equipment issues to the operations supervisor immediately.',
        createdById: requireUserId('admin.lke@demo.unihr.local'),
        createdAt: daysAgo(6),
      },
      {
        companyId: requireCompanyId('YBW'),
        title: 'YBW placement drive schedule',
        content: 'The next placement drive will be held at the Shivaji Nagar campus. Eligible students should keep their resumes updated and confirm interview availability with the placement team.',
        createdById: requireUserId('admin.ybw@demo.unihr.local'),
        createdAt: daysAgo(1),
      },
      {
        companyId: requireCompanyId('YBW'),
        title: 'Old announcement archive example',
        content: 'This synthetic archived announcement demonstrates the archive state in the announcements module.',
        createdById: requireUserId('hr.ybw@demo.unihr.local'),
        createdAt: daysAgo(40),
        archivedAt: daysAgo(20),
        archivedById: requireUserId('admin.ybw@demo.unihr.local'),
      },
    ],
  })

  // Notifications for every synthetic account
  const notificationRows: Prisma.NotificationCreateManyInput[] = []
  for (let idx = 0; idx < ALL_ACCOUNTS.length; idx++) {
    const acc = ALL_ACCOUNTS[idx]
    const userId = requireUserId(acc.email)
    notificationRows.push({
      userId,
      title: 'Welcome to the LEAN CUBE demo environment',
      message: 'This is a synthetic demo workspace. All people, records and amounts are fictional.',
      link: '/dashboard',
      isRead: true,
      createdAt: daysAgo(10),
    })
    notificationRows.push({
      userId,
      title: acc.primaryLogin ? 'Pending demo workspace items' : 'Weekly demo workspace summary',
      message: acc.primaryLogin
        ? 'Review pending leave, attendance regularisation and approval queues in the demo workspace.'
        : 'Your synthetic workspace has sample attendance, leave and work report records ready for review.',
      link: '/dashboard',
      isRead: false,
      createdAt: daysAgo(1 + (idx % 3)),
    })
  }
  await createManyChunks(notificationRows, (chunk) => tx.notification.createMany({ data: chunk }))

  // Salary structures, templates, revisions
  interface StructureInfo {
    id: string
    basic: Prisma.Decimal
    hra: Prisma.Decimal
    conveyance: Prisma.Decimal
    special: Prisma.Decimal
    gross: Prisma.Decimal
  }
  const structureByEmail = new Map<string, StructureInfo>()
  for (const acc of ALL_ACCOUNTS) {
    const gross = baseSalaryByEmail.get(acc.email)
    const employeeId = employeeIdByEmail.get(acc.email)
    const companyId = companyByCode.get(acc.companyCode)?.id
    if (!gross || !employeeId || !companyId) throw new Error(`Salary structure data missing for ${acc.email}`)
    const basic = round2(gross.mul(dec('0.50')))
    const hra = round2(gross.mul(dec('0.20')))
    const conveyance = round2(gross.mul(dec('0.05')))
    const special = round2(gross.sub(basic).sub(hra).sub(conveyance))
    const structure = await tx.salaryStructure.create({
      data: {
        companyId,
        employeeId,
        effectiveFrom: FY_START,
        approvedById: superadminUserSeed.id,
        approvedAt: addDays(FY_START, 2),
        changeReason: 'Initial demo salary structure for synthetic data',
        versionNumber: 1,
        components: {
          create: [
            { name: 'BASIC', code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: basic, isTaxable: true, isStatutory: true },
            { name: 'HRA', code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: hra, isTaxable: true, isStatutory: false },
            { name: 'CONVEYANCE', code: 'CONVEYANCE', displayName: 'Conveyance Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: conveyance, isTaxable: true, isStatutory: false },
            { name: 'SPECIAL_ALLOWANCE', code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', amount: special, isTaxable: true, isStatutory: false },
          ],
        },
      },
    })
    structureByEmail.set(acc.email, { id: structure.id, basic, hra, conveyance, special, gross })
  }

  const templateComponentsJson = JSON.stringify([
    { code: 'BASIC', displayName: 'Basic Salary', type: 'EARNING', calculationType: 'FIXED_AMOUNT', isTaxable: true },
    { code: 'HRA', displayName: 'House Rent Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', isTaxable: true },
    { code: 'CONVEYANCE', displayName: 'Conveyance Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', isTaxable: true },
    { code: 'SPECIAL_ALLOWANCE', displayName: 'Special Allowance', type: 'EARNING', calculationType: 'FIXED_AMOUNT', isTaxable: true },
  ])
  for (const def of COMPANIES) {
    await tx.salaryTemplate.create({
      data: {
        companyId: requireCompanyId(def.code),
        name: 'Standard Demo Salary Template',
        description: 'Synthetic fixed earning template used by the demo environment.',
        componentsJson: templateComponentsJson,
        createdById: superadminUserSeed.id,
      },
    })
  }

  await tx.employeeSalaryRevision.createMany({
    data: [
      {
        employeeId: requireEmployeeId('admin.lqs@demo.unihr.local'),
        previousBase: dec('140000.00'),
        newBase: dec('150000.00'),
        effectiveFrom: FY_START,
        reason: 'Annual increment (synthetic demo)',
        revisedById: superadminUserSeed.id,
      },
      {
        employeeId: requireEmployeeId('manager.lqs@demo.unihr.local'),
        previousBase: dec('90000.00'),
        newBase: dec('95000.00'),
        effectiveFrom: FY_START,
        reason: 'Annual increment (synthetic demo)',
        revisedById: superadminUserSeed.id,
      },
    ],
  })

  // Payroll runs + lines for previous two months, plus legacy Payroll rows for the older month
  const runMonths = [prev2Month, prevMonth]
  for (const def of COMPANIES) {
    const companyId = requireCompanyId(def.code)
    const companyEmployees = activeAccounts.filter((a) => a.companyCode === def.code)
    for (let mIdx = 0; mIdx < runMonths.length; mIdx++) {
      const monthDate = runMonths[mIdx]
      const month = monthDate.getUTCMonth() + 1
      const year = monthDate.getUTCFullYear()
      const isPaid = mIdx === 0
      interface LineDraft {
        employeeId: string
        email: string
        gross: Prisma.Decimal
        deductions: Prisma.Decimal
        statutory: Prisma.Decimal
        tds: Prisma.Decimal
        net: Prisma.Decimal
        breakdown: string
      }
      const drafts: LineDraft[] = []
      for (const acc of companyEmployees) {
        const info = structureByEmail.get(acc.email)
        if (!info) throw new Error(`Structure missing for ${acc.email}`)
        const pfBase = info.basic.gt(dec('15000.00')) ? dec('15000.00') : info.basic
        const pf = round2(pfBase.mul(dec('0.12')))
        const pt = dec('200.00')
        const statutory = round2(pf.add(pt))
        const tds = info.gross.gt(dec('100000.00')) ? round2(info.gross.mul(dec('0.05'))) : dec('0.00')
        const deductions = dec('0.00')
        const net = round2(info.gross.sub(statutory).sub(tds).sub(deductions))
        const breakdown = JSON.stringify({
          earnings: [
            { code: 'BASIC', name: 'BASIC', type: 'EARNING', amount: info.basic.toFixed(2) },
            { code: 'HRA', name: 'HRA', type: 'EARNING', amount: info.hra.toFixed(2) },
            { code: 'CONVEYANCE', name: 'CONVEYANCE', type: 'EARNING', amount: info.conveyance.toFixed(2) },
            { code: 'SPECIAL_ALLOWANCE', name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: info.special.toFixed(2) },
          ],
          deductions: [
            ...(pf.gt(dec('0.00')) ? [{ code: 'PF', name: 'PF', type: 'STATUTORY', amount: pf.toFixed(2) }] : []),
            { code: 'PT', name: 'PROFESSIONAL_TAX', type: 'STATUTORY', amount: pt.toFixed(2) },
            ...(tds.gt(dec('0.00')) ? [{ code: 'TDS', name: 'TDS', type: 'STATUTORY', amount: tds.toFixed(2) }] : []),
          ],
          totals: { gross: info.gross.toFixed(2), statutory: statutory.toFixed(2), tds: tds.toFixed(2), net: net.toFixed(2) },
        })
        drafts.push({
          employeeId: requireEmployeeId(acc.email),
          email: acc.email,
          gross: info.gross,
          deductions,
          statutory,
          tds,
          net,
          breakdown,
        })
      }
      const totalGross = drafts.reduce((sum, d) => sum.add(d.gross), dec('0.00'))
      const totalDeductions = drafts.reduce((sum, d) => sum.add(d.deductions).add(d.tds), dec('0.00'))
      const totalStatutory = drafts.reduce((sum, d) => sum.add(d.statutory), dec('0.00'))
      const totalNet = drafts.reduce((sum, d) => sum.add(d.net), dec('0.00'))
      const processedAt = mIdx === 0 ? addDays(monthDate, 32) : addDays(monthDate, 35)
      const paidAt = mIdx === 0 ? addDays(monthDate, 34) : null
      const run = await tx.payrollRun.create({
        data: {
          companyId,
          month,
          year,
          status: isPaid ? PAYROLL_STATUS.PAID : PAYROLL_STATUS.PROCESSED,
          runById: def.code === 'LQS' ? adminLqsUserId : def.code === 'LKE' ? adminLkeUserId : adminYbwUserId,
          preparedById: def.code === 'LQS' ? hrLqsUserId : def.code === 'LKE' ? hrLkeUserId : hrYbwUserId,
          lockedAt: processedAt,
          processedAt,
          paidAt,
          paymentMode: isPaid ? 'BANK_TRANSFER' : null,
          paymentReference: isPaid ? `DEMO-SAL-${def.code}-${year}${pad(month, 2)}` : null,
          paidByUserId: isPaid ? (def.code === 'LQS' ? adminLqsUserId : def.code === 'LKE' ? adminLkeUserId : adminYbwUserId) : null,
          totalGross,
          totalDeductions,
          totalStatutory,
          totalNet,
        },
      })
      const lineRows: Prisma.PayrollLineCreateManyInput[] = drafts.map((d) => ({
        runId: run.id,
        employeeId: d.employeeId,
        gross: d.gross,
        deductions: d.deductions,
        statutory: d.statutory,
        tds: d.tds,
        net: d.net,
        daysPaid: dec('30.00'),
        lopDays: dec('0.00'),
        isManual: false,
        componentBreakdown: d.breakdown,
      }))
      await createManyChunks(lineRows, (chunk) => tx.payrollLine.createMany({ data: chunk }))

      if (mIdx === 0) {
        const legacyRows: Prisma.PayrollCreateManyInput[] = drafts.map((d) => {
          const info = structureByEmail.get(d.email)
          if (!info) throw new Error('Structure missing for legacy payroll')
          return {
            employeeId: d.employeeId,
            month,
            year,
            basic: info.basic,
            allowances: round2(info.gross.sub(info.basic)),
            deductions: round2(d.statutory.add(d.tds).add(d.deductions)),
            netPay: d.net,
            status: 'PAID',
            paidAt: addDays(monthDate, 34),
            paymentMode: 'BANK_TRANSFER',
            paymentReference: `DEMO-LEGACY-${def.code}-${year}${pad(month, 2)}`,
            paidByUserId: def.code === 'LQS' ? adminLqsUserId : def.code === 'LKE' ? adminLkeUserId : adminYbwUserId,
            generatedById: def.code === 'LQS' ? hrLqsUserId : def.code === 'LKE' ? hrLkeUserId : hrYbwUserId,
          }
        })
        await createManyChunks(legacyRows, (chunk) => tx.payroll.createMany({ data: chunk }))
      }
    }
  }

  // Full & Final settlement case for the exited synthetic employee
  if (exitedAcc) {
    const info = structureByEmail.get(exitedAcc.email)
    if (!info) throw new Error('Exited employee salary structure missing')
    const pf = round2(dec('15000.00').mul(dec('0.12')))
    const pt = dec('200.00')
    const finalStatutory = round2(pf.add(pt))
    const finalTds = dec('0.00')
    const finalNet = round2(info.gross.sub(finalStatutory).sub(finalTds))
    const totalAdditions = dec('8000.00')
    const totalDeductions = dec('1500.00')
    const netPayable = round2(finalNet.add(totalAdditions).sub(totalDeductions))
    const ffCase = await tx.fullAndFinalCase.create({
      data: {
        companyId: requireCompanyId('LQS'),
        employeeId: exitedEmployeeId,
        exitDate: exitedExitDate,
        status: FULL_AND_FINAL_STATUS.PAID,
        finalGross: info.gross,
        finalDeductions: dec('0.00'),
        finalStatutory,
        finalTds,
        finalNet,
        daysPaid: dec('30.00'),
        lopDays: dec('0.00'),
        componentBreakdown: JSON.stringify({
          earnings: [
            { code: 'BASIC', name: 'BASIC', type: 'EARNING', amount: info.basic.toFixed(2) },
            { code: 'HRA', name: 'HRA', type: 'EARNING', amount: info.hra.toFixed(2) },
            { code: 'CONVEYANCE', name: 'CONVEYANCE', type: 'EARNING', amount: info.conveyance.toFixed(2) },
            { code: 'SPECIAL_ALLOWANCE', name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: info.special.toFixed(2) },
          ],
          deductions: [
            { code: 'PF', name: 'PF', type: 'STATUTORY', amount: pf.toFixed(2) },
            { code: 'PT', name: 'PROFESSIONAL_TAX', type: 'STATUTORY', amount: pt.toFixed(2) },
          ],
        }),
        salaryMonth: exitedExitDate.getUTCMonth() + 1,
        salaryYear: exitedExitDate.getUTCFullYear(),
        salaryComputedAt: addDays(exitedExitDate, -5),
        blockReason: null,
        totalAdditions,
        totalDeductions,
        netPayable,
        recoverableBalance: dec('0.00'),
        finalSalaryIncluded: true,
        overlapReviewRequired: false,
        preparedById: hrLqsUserId,
        preparedAt: addDays(exitedExitDate, -4),
        approvedById: superadminUserSeed.id,
        approvedAt: addDays(exitedExitDate, -2),
        paidById: adminLqsUserId,
        paidAt: addDays(exitedExitDate, 5),
        paymentNote: 'Synthetic demo settlement payout record; no real payment was made.',
        createdById: hrLqsUserId,
      },
    })
    await tx.fullAndFinalLineItem.createMany({
      data: [
        {
          caseId: ffCase.id,
          type: FULL_AND_FINAL_LINE_TYPE.ADDITION,
          category: 'LEAVE_ENCASHMENT',
          label: 'Earned leave encashment',
          amount: totalAdditions,
          reason: 'Encashment of accrued earned leave days (synthetic demo)',
          createdById: hrLqsUserId,
        },
        {
          caseId: ffCase.id,
          type: FULL_AND_FINAL_LINE_TYPE.DEDUCTION,
          category: 'ASSET_RECOVERY',
          label: 'Access card recovery',
          amount: totalDeductions,
          reason: 'Recovery for unreturned access card (synthetic demo)',
          createdById: hrLqsUserId,
        },
      ],
    })
  }

  // Disconnected company mailbox sample (feature flag disabled; no tokens, no external calls)
  const neonEmployeeId = requireEmployeeId('hr.lqs@demo.unihr.local')
  await tx.companyMailAccount.create({
    data: {
      companyId: requireCompanyId('LQS'),
      employeeId: neonEmployeeId,
      userId: hrLqsUserId,
      zohoAccountId: 'demo-zoho-disconnected-001',
      zohoRegion: 'IN',
      mailboxEmail: 'neon.hr@demo.unihr.local',
      status: COMPANY_MAIL_STATUS.DISCONNECTED,
      accessTokenEnc: null,
      refreshTokenEnc: null,
      tokenExpiresAt: null,
      scopes: 'ZohoMail.messages.READ',
      disclosureAcceptedAt: daysAgo(20),
      connectedAt: daysAgo(20),
      lastSyncedAt: null,
      lastSyncStatus: COMPANY_MAIL_SYNC_STATUS.IDLE,
      lastSyncError: null,
      disconnectedAt: daysAgo(15),
    },
  })

  // Assets and assignments
  const assetCategoryTags: Array<{ category: string; tag: string; make: string; model: string; condition: string; status: string; assigned: boolean; returned?: boolean }> = [
    { category: ASSET_CATEGORY.LAPTOP, tag: 'LAP-001', make: 'DemoTech', model: 'ProBook 14', condition: ASSET_CONDITION.GOOD, status: ASSET_STATUS.ISSUED, assigned: true },
    { category: ASSET_CATEGORY.MONITOR, tag: 'MON-001', make: 'DemoVision', model: '24 inch IPS', condition: ASSET_CONDITION.GOOD, status: ASSET_STATUS.ISSUED, assigned: true },
    { category: ASSET_CATEGORY.ACCESS_CARD, tag: 'ACC-001', make: 'DemoSecure', model: 'RFID Card', condition: ASSET_CONDITION.NEW, status: ASSET_STATUS.ISSUED, assigned: true },
    { category: ASSET_CATEGORY.LAPTOP, tag: 'LAP-002', make: 'DemoTech', model: 'Air 13', condition: ASSET_CONDITION.FAIR, status: ASSET_STATUS.AVAILABLE, assigned: true, returned: true },
    { category: ASSET_CATEGORY.MOBILE, tag: 'MOB-001', make: 'DemoPhone', model: 'M11', condition: ASSET_CONDITION.DAMAGED, status: ASSET_STATUS.UNDER_REPAIR, assigned: false },
  ]
  for (const def of COMPANIES) {
    const companyId = requireCompanyId(def.code)
    const companyEmployees = activeAccounts.filter((a) => a.companyCode === def.code)
    const issuerUserId = def.code === 'LQS' ? adminLqsUserId : def.code === 'LKE' ? adminLkeUserId : adminYbwUserId
    if (!issuerUserId) throw new Error('Asset issuer missing')
    for (let aIdx = 0; aIdx < assetCategoryTags.length; aIdx++) {
      const assetDef = assetCategoryTags[aIdx]
      const asset = await tx.asset.create({
        data: {
          companyId,
          assetTag: `DEMO-${def.code}-${assetDef.tag}`,
          category: assetDef.category,
          make: assetDef.make,
          model: assetDef.model,
          serialNumber: `SN-DEMO-${def.code}-${pad(aIdx + 1, 4)}`,
          status: assetDef.status,
          condition: assetDef.condition,
          notes: 'Synthetic demo asset record',
        },
      })
      if (assetDef.assigned) {
        const holder = companyEmployees[aIdx % companyEmployees.length]
        if (!holder) continue
        const employeeId = requireEmployeeId(holder.email)
        const issuedAt = daysAgo(180 - aIdx * 20)
        if (assetDef.returned) {
          await tx.assetAssignment.create({
            data: {
              assetId: asset.id,
              employeeId,
              outcome: ASSET_ASSIGNMENT_OUTCOME.RETURNED,
              issuedById: issuerUserId,
              issuedAt,
              issueCondition: ASSET_CONDITION.GOOD,
              issueNotes: 'Issued for project work (synthetic demo)',
              acknowledgementRef: `DEMO-ACK-${def.code}-${aIdx + 1}`,
              returnedAt: daysAgo(30),
              closedById: issuerUserId,
              returnCondition: ASSET_CONDITION.GOOD,
              closeNotes: 'Returned in working condition (synthetic demo)',
            },
          })
        } else {
          await tx.assetAssignment.create({
            data: {
              assetId: asset.id,
              employeeId,
              outcome: ASSET_ASSIGNMENT_OUTCOME.ACTIVE,
              issuedById: issuerUserId,
              issuedAt,
              issueCondition: assetDef.condition,
              issueNotes: 'Issued for assigned duties (synthetic demo)',
              acknowledgementRef: `DEMO-ACK-${def.code}-${aIdx + 1}`,
            },
          })
        }
      }
    }
  }

  // Training and compliance records
  interface TrainingDef {
    courseName: string
    category: string
    isMandatory: boolean
    status: string
    dueOffset?: number
    completedOffset?: number
    expiresOffset?: number
  }
  const TRAINING_DEFS: TrainingDef[] = [
    { courseName: 'POSH Awareness & Prevention of Harassment', category: TRAINING_CATEGORY.COMPLIANCE, isMandatory: true, status: TRAINING_STATUS.COMPLETED, completedOffset: 120, expiresOffset: 230 },
    { courseName: 'Data Privacy & Information Security', category: TRAINING_CATEGORY.COMPLIANCE, isMandatory: true, status: TRAINING_STATUS.COMPLETED, completedOffset: 300, expiresOffset: 20 },
    { courseName: 'Workplace Fire Safety', category: TRAINING_CATEGORY.SAFETY, isMandatory: true, status: TRAINING_STATUS.ASSIGNED, dueOffset: 12 },
    { courseName: 'Quality Management Systems Overview', category: TRAINING_CATEGORY.TECHNICAL, isMandatory: false, status: TRAINING_STATUS.COMPLETED, completedOffset: 60 },
    { courseName: 'Effective Communication', category: TRAINING_CATEGORY.SOFT_SKILLS, isMandatory: false, status: TRAINING_STATUS.IN_PROGRESS, dueOffset: 20 },
    { courseName: 'Induction & Company Policies', category: TRAINING_CATEGORY.ONBOARDING, isMandatory: true, status: TRAINING_STATUS.COMPLETED, completedOffset: 30 },
    { courseName: 'Anti-Bribery & Code of Conduct', category: TRAINING_CATEGORY.COMPLIANCE, isMandatory: true, status: TRAINING_STATUS.WAIVED },
    { courseName: 'First Aid Awareness', category: TRAINING_CATEGORY.SAFETY, isMandatory: false, status: TRAINING_STATUS.COMPLETED, completedOffset: 400, expiresOffset: -30 },
  ]
  for (const def of COMPANIES) {
    const companyId = requireCompanyId(def.code)
    const companyEmployees = activeAccounts.filter((a) => a.companyCode === def.code)
    const creatorId = def.code === 'LQS' ? hrLqsUserId : def.code === 'LKE' ? hrLkeUserId : hrYbwUserId
    if (!creatorId) throw new Error('Training creator missing')
    const rows: Prisma.EmployeeTrainingCreateManyInput[] = []
    for (let tIdx = 0; tIdx < TRAINING_DEFS.length; tIdx++) {
      const t = TRAINING_DEFS[tIdx]
      const holder = companyEmployees[tIdx % companyEmployees.length]
      if (!holder) continue
      rows.push({
        companyId,
        employeeId: requireEmployeeId(holder.email),
        courseName: t.courseName,
        category: t.category,
        isMandatory: t.isMandatory,
        status: t.status,
        dueDate: t.status === TRAINING_STATUS.COMPLETED || t.status === TRAINING_STATUS.WAIVED ? null : daysFromNow(t.dueOffset ?? 10),
        completedAt: t.completedOffset !== undefined ? daysAgo(t.completedOffset) : null,
        expiresAt: t.expiresOffset !== undefined ? daysFromNow(t.expiresOffset) : null,
        provider: 'Synthetic Demo Training Provider',
        certificateRef: t.status === TRAINING_STATUS.COMPLETED ? `DEMO-CERT-${def.code}-${pad(tIdx + 1, 3)}` : null,
        createdById: creatorId,
        updatedById: creatorId,
      })
    }
    await createManyChunks(rows, (chunk) => tx.employeeTraining.createMany({ data: chunk }))
  }

  // ==========================================================================
  // INSTITUTE (YBW): students, courses, batches, academics, fees, placements
  // ==========================================================================
  const ybwCompanyId = requireCompanyId('YBW')
  const ybwAdminId = requireUserId('admin.ybw@demo.unihr.local')
  const placementExecUserId = requireUserId('employee.ybw@demo.unihr.local')
  const FEE_PAYMENT_METHOD_MAP = [
    FEE_PAYMENT_METHODS[0],
    FEE_PAYMENT_METHODS[1],
    FEE_PAYMENT_METHODS[2],
    FEE_PAYMENT_METHODS[4],
  ]
  const demoMockRoot = mockStorageRoot()

  const writeSyntheticDocumentFile = (fileKey: string, title: string): number => {
    const fullPath = path.resolve(demoMockRoot, fileKey)
    const rootPath = path.resolve(demoMockRoot)
    if (!fullPath.startsWith(rootPath + path.sep)) {
      throw new Error('Refusing to write a mock document outside the demo mock storage root')
    }
    fs.mkdirSync(path.dirname(fullPath), { recursive: true })
    const bytes = buildDemoPdfBytes(title)
    fs.writeFileSync(fullPath, bytes)
    return bytes.length
  }

  interface CourseDef {
    key: string
    code: string
    name: string
    description: string
    durationWeeks: number
    fee: string
  }
  const COURSE_DEFS: CourseDef[] = [
    { key: 'FSWD', code: 'YBW-DEMO-CRS-001', name: 'Full Stack Web Development', description: 'Synthetic demo course covering modern frontend and backend application development.', durationWeeks: 16, fee: '65000.00' },
    { key: 'DA', code: 'YBW-DEMO-CRS-002', name: 'Data Analytics with Power BI', description: 'Synthetic demo course covering SQL, spreadsheets, dashboards and business analytics.', durationWeeks: 12, fee: '55000.00' },
    { key: 'JAVA', code: 'YBW-DEMO-CRS-003', name: 'Java Backend Development', description: 'Synthetic demo course covering Java, Spring-style services and database persistence.', durationWeeks: 14, fee: '60000.00' },
    { key: 'UIUX', code: 'YBW-DEMO-CRS-004', name: 'UI/UX Design Fundamentals', description: 'Synthetic demo course covering research, wireframes, visual design and prototyping.', durationWeeks: 8, fee: '40000.00' },
    { key: 'CLOUD', code: 'YBW-DEMO-CRS-005', name: 'Cloud & DevOps Essentials', description: 'Synthetic demo course covering Linux, containers, cloud basics and deployment workflows.', durationWeeks: 10, fee: '50000.00' },
  ]
  interface CourseRow {
    id: string
    key: string
    code: string
    name: string
    durationWeeks: number
    fee: Prisma.Decimal
  }
  const courseByKey = new Map<string, CourseRow>()
  for (const def of COURSE_DEFS) {
    const course = await tx.course.create({
      data: {
        companyId: ybwCompanyId,
        name: def.name,
        code: def.code,
        description: def.description,
        durationWeeks: def.durationWeeks,
        fee: dec(def.fee),
      },
    })
    courseByKey.set(def.key, {
      id: course.id,
      key: def.key,
      code: course.code,
      name: course.name,
      durationWeeks: course.durationWeeks,
      fee: course.fee,
    })
  }

  interface BatchDef {
    key: string
    courseKey: string
    courseKeyForFee: string
    name: string
    startOffsetDays: number
    endOffsetDays: number
    capacity: number
    status: string
  }
  const BATCH_DEFS: Array<{
    key: string
    courseKey: string
    name: string
    startOffsetDays: number
    endOffsetDays: number
    capacity: number
    status: string
  }> = [
    { key: 'FSWD-A', courseKey: 'FSWD', name: 'FSWD Batch A (Weekday)', startOffsetDays: -120, endOffsetDays: 5, capacity: 30, status: BATCH_STATUSES[1] },
    { key: 'FSWD-B', courseKey: 'FSWD', name: 'FSWD Batch B (Upcoming)', startOffsetDays: 14, endOffsetDays: 130, capacity: 30, status: BATCH_STATUSES[0] },
    { key: 'DA-A', courseKey: 'DA', name: 'Data Analytics Batch A', startOffsetDays: -90, endOffsetDays: 10, capacity: 25, status: BATCH_STATUSES[1] },
    { key: 'JAVA-A', courseKey: 'JAVA', name: 'Java Backend Batch A', startOffsetDays: -150, endOffsetDays: -20, capacity: 30, status: BATCH_STATUSES[2] },
    { key: 'UIUX-A', courseKey: 'UIUX', name: 'UI/UX Batch A', startOffsetDays: -70, endOffsetDays: 12, capacity: 20, status: BATCH_STATUSES[1] },
    { key: 'CLOUD-A', courseKey: 'CLOUD', name: 'Cloud & DevOps Batch A', startOffsetDays: -180, endOffsetDays: -60, capacity: 25, status: BATCH_STATUSES[2] },
  ]
  interface BatchRow {
    id: string
    key: string
    courseKey: string
    name: string
    startDate: Date
    endDate: Date
    status: string
  }
  const batchByKey = new Map<string, BatchRow>()
  for (const def of BATCH_DEFS) {
    const course = courseByKey.get(def.courseKey)
    if (!course) throw new Error(`Course missing for batch ${def.key}`)
    const startDate = daysFromNow(def.startOffsetDays)
    const endDate = daysFromNow(def.endOffsetDays)
    const batch = await tx.batch.create({
      data: {
        companyId: ybwCompanyId,
        courseId: course.id,
        name: def.name,
        startDate,
        endDate,
        capacity: def.capacity,
        status: def.status,
      },
    })
    batchByKey.set(def.key, {
      id: batch.id,
      key: def.key,
      courseKey: def.courseKey,
      name: batch.name,
      startDate,
      endDate,
      status: batch.status,
    })
  }

  const STUDENT_NAMES = [
    'Aarav Kulkarni', 'Ananya Deshpande', 'Rohan Patil', 'Sneha Joshi',
    'Kunal Jadhav', 'Priya Nair', 'Aditya Rane', 'Meera Gokhale',
    'Sahil Shinde', 'Kavya Iyer', 'Nikhil Chavan', 'Riya Bhosale',
    'Omkar Kale', 'Tanvi Pawar', 'Yash Thakur', 'Isha Mane',
    'Arjun Wagh', 'Pooja Sawant', 'Dev Mehta', 'Nandini Rao',
    'Vineet Kadam', 'Shreya Salunke', 'Manav Kothari', 'Diya Phadke',
  ]
  const STUDENT_STATUS_PLAN: string[] = [
    'PLACED', 'PLACED', 'PLACED', 'PLACED', 'PLACED', 'PLACED',
    'TRAINED', 'TRAINED', 'TRAINED', 'TRAINED',
    'IN_TRAINING', 'IN_TRAINING', 'IN_TRAINING', 'IN_TRAINING', 'IN_TRAINING', 'IN_TRAINING',
    'ENROLLED', 'ENROLLED', 'ENROLLED', 'ENROLLED',
    'ENQUIRY', 'ENQUIRY', 'DROPPED', 'TRAINED',
  ]
  const STUDENT_BATCH_PLAN: Array<string | null> = [
    'JAVA-A', 'JAVA-A', 'JAVA-A', 'CLOUD-A', 'CLOUD-A', 'CLOUD-A',
    'FSWD-A', 'DA-A', 'JAVA-A', 'CLOUD-A',
    'FSWD-A', 'FSWD-A', 'DA-A', 'DA-A', 'UIUX-A', 'UIUX-A',
    'FSWD-B', 'FSWD-B', 'UIUX-A', 'UIUX-A',
    null, null, 'UIUX-A', 'FSWD-A',
  ]
  const STUDENT_COURSE_PLAN: string[] = [
    'JAVA', 'JAVA', 'JAVA', 'CLOUD', 'CLOUD', 'CLOUD',
    'FSWD', 'DA', 'JAVA', 'CLOUD',
    'FSWD', 'FSWD', 'DA', 'DA', 'UIUX', 'UIUX',
    'FSWD', 'FSWD', 'UIUX', 'UIUX',
    'FSWD', 'DA', 'UIUX', 'FSWD',
  ]
  interface StudentRow {
    idx: number
    id: string
    code: string
    name: string
    status: string
    batchKey: string | null
    courseKey: string
    registrationDate: Date
  }
  const studentRows: StudentRow[] = []
  const enrollmentCountByStudent = new Map<number, string>()

  for (let idx = 0; idx < STUDENT_NAMES.length; idx++) {
    const code = `YBW-DEMO-STU-${pad(idx + 1, 3)}`
    const name = STUDENT_NAMES[idx]
    const status = STUDENT_STATUS_PLAN[idx]
    const batchKey = STUDENT_BATCH_PLAN[idx]
    const courseKey = STUDENT_COURSE_PLAN[idx]
    const course = courseByKey.get(courseKey)
    if (!course) throw new Error(`Course missing for student ${code}`)
    const registrationDate = daysAgo(status === 'ENQUIRY' ? 4 + (idx % 4) : 118 - (idx % 8) * 5)
    const trainingCompletedAt =
      status === 'PLACED'
        ? daysAgo(42 - (idx % 5) * 3)
        : status === 'TRAINED'
          ? daysAgo(5 + (idx % 4) * 4)
          : null
    const droppedAt = status === 'DROPPED' ? daysAgo(22) : null
    const createdStudent = await tx.student.create({
      data: {
        companyId: ybwCompanyId,
        code,
        name,
        dateOfBirth: utcDate(1998 + (idx % 5), idx % 12, 5 + (idx % 20)),
        gender: STUDENT_GENDERS[idx % 2],
        registrationDate,
        registrationSource: STUDENT_REGISTRATION_SOURCES[idx % STUDENT_REGISTRATION_SOURCES.length],
        internalRemarks: 'Synthetic demo student record. No real person is represented.',
        email: `student${pad(idx + 1, 3)}@demo.unihr.local`,
        phone: `+91 90020 ${pad(idx + 1, 5)}`,
        alternatePhone: `+91 90021 ${pad(idx + 1, 5)}`,
        addressLine1: `Flat ${300 + idx}, Demo Student Residency`,
        addressLine2: 'Shivaji Nagar',
        city: 'Pune',
        district: 'Pune',
        state: 'Maharashtra',
        postalCode: '411005',
        country: 'India',
        emergencyContactName: `Synthetic Guardian ${idx + 1}`,
        emergencyContactRelation: 'Parent',
        emergencyContactPhone: `+91 90022 ${pad(idx + 1, 5)}`,
        qualification: idx % 3 === 0 ? 'B.E.' : idx % 3 === 1 ? 'B.Sc.' : 'MCA',
        intendedCourseId: course.id,
        intendedTrainingMode: STUDENT_TRAINING_MODES[idx % STUDENT_TRAINING_MODES.length],
        languagesKnown: ['English', 'Hindi', 'Marathi'],
        status,
        dropoutReason: status === 'DROPPED' ? 'Relocated out of Pune for family reasons (synthetic demo)' : null,
        droppedAt,
        trainingCompletedAt,
        earlyInterviewApproved: false,
        createdById: ybwAdminId,
        updatedById: ybwAdminId,
      },
    })
    studentRows.push({
      idx,
      id: createdStudent.id,
      code,
      name,
      status,
      batchKey,
      courseKey,
      registrationDate,
    })

    await tx.studentEducation.create({
      data: {
        companyId: ybwCompanyId,
        studentId: createdStudent.id,
        level: idx % 4 === 0 ? STUDENT_EDUCATION_LEVELS[3] : STUDENT_EDUCATION_LEVELS[4],
        degreeName: idx % 4 === 0 ? 'Bachelor of Engineering' : 'Master of Computer Applications',
        specialization: idx % 4 === 0 ? 'Computer Engineering' : 'Computer Applications',
        institution: 'Synthetic Pune Institute of Technology',
        boardOrUniversity: 'Synthetic State Technical University',
        startYear: 2016 + (idx % 4),
        passingYear: 2020 + (idx % 4),
        academicStatus: 'COMPLETED',
        gradingSystem: STUDENT_GRADING_SYSTEMS[idx % 2],
        scoreValue: dec(idx % 2 === 0 ? '8.10' : '78.50'),
        maxScale: dec(idx % 2 === 0 ? '10.00' : '100.00'),
        activeBacklogs: 0,
        remarks: 'Synthetic demo education record',
        sortOrder: 0,
      },
    })

    if (status !== 'ENQUIRY') {
      await tx.studentCareerPreference.create({
        data: {
          companyId: ybwCompanyId,
          studentId: createdStudent.id,
          experienceType: idx % 6 === 0 ? 'EXPERIENCED' : 'FRESHER',
          totalExperienceYears: idx % 6 === 0 ? dec('1.5') : null,
          previousCompany: idx % 6 === 0 ? 'Synthetic Support Services' : null,
          previousDesignation: idx % 6 === 0 ? 'Associate' : null,
          expectedCtcAmount: dec(idx % 2 === 0 ? '420000.00' : '360000.00'),
          expectedCtcFrequency: 'ANNUAL',
          preferredJobRoles: courseKey === 'UIUX' ? ['UI/UX Designer', 'Visual Designer'] : courseKey === 'DA' ? ['Data Analyst', 'MIS Executive'] : courseKey === 'CLOUD' ? ['Cloud Support Associate', 'DevOps Trainee'] : ['Software Developer', 'Application Support'],
          preferredLocations: ['Pune', 'Mumbai'],
          willingToRelocate: idx % 3 !== 0,
          availabilityStatus: 'IMMEDIATE',
          noticePeriodDays: idx % 6 === 0 ? 15 : 0,
          remarks: 'Synthetic demo career preference',
        },
      })
      const skillBase = courseKey === 'UIUX' ? ['Figma', 'Wireframing', 'Visual Design'] : courseKey === 'DA' ? ['SQL', 'Excel', 'Power BI'] : courseKey === 'CLOUD' ? ['Linux', 'Docker', 'Cloud Basics'] : courseKey === 'JAVA' ? ['Java', 'Spring', 'SQL'] : ['JavaScript', 'React', 'Node.js']
      for (let sIdx = 0; sIdx < skillBase.length; sIdx++) {
        await tx.studentSkill.create({
          data: {
            companyId: ybwCompanyId,
            studentId: createdStudent.id,
            name: skillBase[sIdx],
            normalizedName: skillBase[sIdx].toLowerCase(),
            category: 'Technical',
            proficiencyLevel: sIdx === 0 ? 'ADVANCED' : 'INTERMEDIATE',
            duration: `${6 + sIdx * 2} months`,
          },
        })
      }
      if (idx % 5 === 0) {
        await tx.studentCertification.create({
          data: {
            companyId: ybwCompanyId,
            studentId: createdStudent.id,
            name: 'Synthetic Foundation Skills Certificate',
            provider: 'Synthetic Demo Training Provider',
            completionDate: daysAgo(150),
            credentialId: `DEMO-CERT-STU-${pad(idx + 1, 3)}`,
            remarks: 'Synthetic demo certification record',
          },
        })
      }
    }

    if (batchKey) {
      const batch = batchByKey.get(batchKey)
      if (!batch) throw new Error(`Batch missing for student ${code}`)
      const enrollmentStatus =
        status === 'DROPPED'
          ? ENROLL_STATUSES[2]
          : batch.status === BATCH_STATUSES[2]
            ? ENROLL_STATUSES[1]
            : ENROLL_STATUSES[0]
      const enrollment = await tx.studentEnrollment.create({
        data: {
          companyId: ybwCompanyId,
          studentId: createdStudent.id,
          batchId: batch.id,
          trainingMode: STUDENT_TRAINING_MODES[idx % STUDENT_TRAINING_MODES.length],
          status: enrollmentStatus,
          enrolledAt: addDays(registrationDate, 2),
          completedAt: enrollmentStatus === ENROLL_STATUSES[1] ? batch.endDate : null,
          droppedAt,
          dropReason: status === 'DROPPED' ? 'Student relocated and requested batch withdrawal (synthetic demo)' : null,
          remarks: 'Synthetic demo enrollment record',
        },
      })
      enrollmentCountByStudent.set(idx, enrollment.id)
    }
  }

  // Student documents: resumes stored as files under the dedicated mock object root.
  const resumeDocByStudentIdx = new Map<number, string>()
  for (const s of studentRows) {
    const needsResume =
      s.status === 'PLACED' ||
      s.status === 'TRAINED' ||
      s.idx === 13 ||
      s.idx === 15 ||
      s.idx === 19
    if (!needsResume) continue
    const fileKey = `demo/students/${s.code.toLowerCase()}/resume.pdf`
    const size = writeSyntheticDocumentFile(fileKey, `Synthetic Demo Resume - ${s.name} (${s.code})`)
    const doc = await tx.document.create({
      data: {
        ownerType: 'STUDENT',
        ownerId: s.id,
        type: 'RESUME',
        fileKey,
        fileName: `${s.code}-resume.pdf`,
        mime: 'application/pdf',
        size,
        uploadedBy: ybwAdminId,
      },
    })
    resumeDocByStudentIdx.set(s.idx, doc.id)
  }

  // Fee accounts, installments, receipts, refunds and reminders
  const fyForDate = (at: Date): string => {
    const ist = new Date(at.getTime() + 330 * 60000)
    const year = ist.getUTCFullYear()
    const month = ist.getUTCMonth() + 1
    const startYear = month >= 4 ? year : year - 1
    return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`
  }
  const receiptCounters = new Map<string, number>()
  const refundCounters = new Map<string, number>()
  const nextReceiptNo = (kind: 'PAYMENT' | 'REFUND', paidAt: Date): string => {
    const fy = fyForDate(paidAt)
    if (kind === FEE_KIND.REFUND) {
      const next = (refundCounters.get(fy) ?? 0) + 1
      refundCounters.set(fy, next)
      return `YBW/R/${fy}/${pad(next, 6)}`
    }
    const next = (receiptCounters.get(fy) ?? 0) + 1
    receiptCounters.set(fy, next)
    return `YBW/${fy}/${pad(next, 6)}`
  }

  interface FeeAccountSummary {
    accountId: string
    studentId: string
    studentIdx: number
    totalPayable: Prisma.Decimal
    netConfirmed: Prisma.Decimal
    isSettled: boolean
    installmentIds: Array<{ id: string; sequenceNo: number; amount: Prisma.Decimal; dueDate: Date }>
  }
  const feeAccountSummaries: FeeAccountSummary[] = []

  for (const s of studentRows) {
    if (!s.batchKey) continue
    const course = courseByKey.get(s.courseKey)
    if (!course) throw new Error(`Course missing for fee account ${s.code}`)
    const discountType: 'FIXED' | 'PERCENT' | null = s.idx % 7 === 3 ? 'PERCENT' : s.idx % 7 === 5 ? 'FIXED' : null
    const discountValue = discountType === 'PERCENT' ? dec('10.00') : discountType === 'FIXED' ? dec('5000.00') : null
    const breakdown = computeFeeBreakdown({
      baseFee: course.fee,
      discountType,
      discountValue,
      gstMode: 'NONE',
      gstRate: null,
    })
    const paymentPlan: 'FULL' | 'INSTALLMENT' = s.idx % 2 === 0 ? 'INSTALLMENT' : 'FULL'
    const discountReason =
      discountType === 'PERCENT'
        ? 'Synthetic early-bird scholarship discount'
        : discountType === 'FIXED'
          ? 'Synthetic referral fee concession'
          : null
    const feeAccount = await tx.studentFeeAccount.create({
      data: {
        companyId: ybwCompanyId,
        studentId: s.id,
        courseId: course.id,
        baseFee: breakdown.baseFee,
        discountType: breakdown.discountType,
        discountValue: breakdown.discountValue,
        discountAmount: breakdown.discountAmount,
        discountReason,
        taxableAmount: breakdown.taxableAmount,
        gstMode: breakdown.gstMode,
        gstRate: breakdown.gstRate,
        gstAmount: breakdown.gstAmount,
        netAgreedFee: breakdown.netAgreedFee,
        paymentPlan,
        status: 'ACTIVE',
        remarks: 'Synthetic demo fee account',
        createdById: ybwAdminId,
        updatedById: ybwAdminId,
      },
    })

    let extraChargesTotal = dec('0.00')
    if (s.idx === 4) {
      const chargeTotals = computeOptionalChargeTotals({
        amount: dec('1500.00'),
        gstMode: 'NONE',
        gstRate: null,
      })
      await tx.studentFeeCharge.create({
        data: {
          companyId: ybwCompanyId,
          feeAccountId: feeAccount.id,
          studentId: s.id,
          courseId: course.id,
          category: FEE_CATEGORIES[1],
          label: 'Final certification assessment fee',
          amount: chargeTotals.amount,
          gstMode: chargeTotals.gstMode,
          gstRate: chargeTotals.gstRate,
          gstAmount: chargeTotals.gstAmount,
          totalAmount: chargeTotals.totalAmount,
          note: 'Synthetic optional examination charge',
          createdById: ybwAdminId,
        },
      })
      extraChargesTotal = extraChargesTotal.add(chargeTotals.totalAmount)
    }
    const totalPayable = breakdown.netAgreedFee.add(extraChargesTotal)

    const installmentsCreated: Array<{ id: string; sequenceNo: number; amount: Prisma.Decimal; dueDate: Date }> = []
    if (paymentPlan === 'INSTALLMENT') {
      const first = round2(breakdown.netAgreedFee.mul(dec('0.40')))
      const second = round2(breakdown.netAgreedFee.mul(dec('0.30')))
      const third = breakdown.netAgreedFee.sub(first).sub(second)
      const amounts = [first, second, third]
      for (let i = 0; i < amounts.length; i++) {
        const dueDate = addDays(s.registrationDate, 7 + i * 38)
        const inst = await tx.studentFeeInstallment.create({
          data: {
            companyId: ybwCompanyId,
            feeAccountId: feeAccount.id,
            studentId: s.id,
            courseId: course.id,
            sequenceNo: i + 1,
            label: `Installment ${i + 1}`,
            amount: amounts[i],
            dueDate,
            originalDueDate: dueDate,
            rescheduleHistory: [],
            status: 'PENDING',
            note: 'Synthetic demo installment schedule',
            createdById: ybwAdminId,
            updatedById: ybwAdminId,
          },
        })
        installmentsCreated.push({ id: inst.id, sequenceNo: inst.sequenceNo, amount: inst.amount, dueDate: inst.dueDate })
      }
    }

    const firstInstallmentAmount = installmentsCreated[0]?.amount ?? breakdown.netAgreedFee
    let confirmedTarget = dec('0.00')
    if (s.status === 'PLACED') {
      confirmedTarget = s.idx % 3 === 1 ? round2(totalPayable.mul(dec('0.60'))) : totalPayable
    } else if (s.status === 'TRAINED') {
      confirmedTarget = s.idx % 2 === 0 ? totalPayable : round2(totalPayable.mul(dec('0.50')))
    } else if (s.status === 'DROPPED') {
      confirmedTarget = round2(totalPayable.mul(dec('0.30')))
    } else if (s.idx % 3 === 2) {
      confirmedTarget = dec('0.00')
    } else {
      confirmedTarget = paymentPlan === 'INSTALLMENT' ? firstInstallmentAmount : round2(totalPayable.mul(dec('0.40')))
    }
    if (confirmedTarget.gt(totalPayable)) confirmedTarget = totalPayable

    const paymentDrafts: Array<{ amount: Prisma.Decimal; paidAt: Date }> = []
    if (confirmedTarget.gt(dec('0.00'))) {
      if (installmentsCreated.length > 1 && confirmedTarget.gt(installmentsCreated[0].amount)) {
        paymentDrafts.push({
          amount: installmentsCreated[0].amount,
          paidAt: addDays(installmentsCreated[0].dueDate, -1),
        })
        const remaining = confirmedTarget.sub(installmentsCreated[0].amount)
        if (remaining.gt(dec('0.00'))) {
          paymentDrafts.push({
            amount: remaining,
            paidAt: addDays(installmentsCreated[1].dueDate, -1),
          })
        }
      } else {
        paymentDrafts.push({ amount: confirmedTarget, paidAt: addDays(s.registrationDate, 5) })
      }
    }

    let firstPaymentId: string | null = null
    for (let pIdx = 0; pIdx < paymentDrafts.length; pIdx++) {
      const draft = paymentDrafts[pIdx]
      const rawPaidAt = draft.paidAt
      const paidAt = rawPaidAt.getTime() > TODAY.getTime() ? daysAgo(1) : rawPaidAt
      const method = FEE_PAYMENT_METHOD_MAP[(s.idx + pIdx) % FEE_PAYMENT_METHOD_MAP.length]
      const reference = method === 'CASH' ? null : `DEMO${method.slice(0, 3)}${pad(s.idx * 10 + pIdx + 1, 6)}`
      const payment = await tx.feePayment.create({
        data: {
          companyId: ybwCompanyId,
          studentId: s.id,
          courseId: course.id,
          feeAccountId: feeAccount.id,
          category: FEE_CATEGORIES[0],
          kind: FEE_KIND.PAYMENT,
          status: FEE_STATUS.CONFIRMED,
          amount: draft.amount,
          method,
          invoiceNo: nextReceiptNo('PAYMENT', paidAt),
          reference,
          referenceDisplay: reference,
          chequeNo: null,
          chequeBank: null,
          chequeDate: null,
          note: 'Synthetic demo fee payment; no real payment was collected.',
          paidAt,
          receivedById: ybwAdminId,
          clearedAt: paidAt,
          clearedById: ybwAdminId,
        },
      })
      if (!firstPaymentId) firstPaymentId = payment.id
    }

    let pendingChequeAmount = dec('0.00')
    if (s.idx === 11) {
      pendingChequeAmount = firstInstallmentAmount
      const paidAt = daysAgo(6)
      await tx.feePayment.create({
        data: {
          companyId: ybwCompanyId,
          studentId: s.id,
          courseId: course.id,
          feeAccountId: feeAccount.id,
          category: FEE_CATEGORIES[0],
          kind: FEE_KIND.PAYMENT,
          status: FEE_STATUS.PENDING,
          amount: pendingChequeAmount,
          method: 'CHEQUE',
          invoiceNo: nextReceiptNo('PAYMENT', paidAt),
          reference: null,
          referenceDisplay: null,
          chequeNo: `DEMOCHQ${pad(s.idx + 1, 4)}`,
          chequeBank: 'Synthetic Demo Bank',
          chequeDate: addDays(paidAt, -1),
          note: 'Cheque received; awaiting clearance (synthetic demo).',
          paidAt,
          receivedById: placementExecUserId,
        },
      })
    }
    if (s.idx === 19) {
      const paidAt = daysAgo(24)
      await tx.feePayment.create({
        data: {
          companyId: ybwCompanyId,
          studentId: s.id,
          courseId: course.id,
          feeAccountId: feeAccount.id,
          category: FEE_CATEGORIES[0],
          kind: FEE_KIND.PAYMENT,
          status: FEE_STATUS.BOUNCED,
          amount: dec('5000.00'),
          method: 'CHEQUE',
          invoiceNo: nextReceiptNo('PAYMENT', paidAt),
          reference: null,
          referenceDisplay: null,
          chequeNo: `DEMOCHQ${pad(s.idx + 101, 4)}`,
          chequeBank: 'Synthetic Demo Bank',
          chequeDate: addDays(paidAt, -1),
          note: 'Cheque returned unpaid by bank (synthetic demo).',
          paidAt,
          receivedById: placementExecUserId,
          bouncedAt: daysAgo(21),
          bouncedById: ybwAdminId,
        },
      })
    }

    let refundedAmount = dec('0.00')
    if (s.idx === 2 && firstPaymentId) {
      refundedAmount = dec('2500.00')
      const refundPaidAt = daysAgo(3)
      await tx.feePayment.create({
        data: {
          companyId: ybwCompanyId,
          studentId: s.id,
          courseId: course.id,
          feeAccountId: feeAccount.id,
          category: FEE_CATEGORIES[0],
          kind: FEE_KIND.REFUND,
          status: FEE_STATUS.CONFIRMED,
          amount: refundedAmount,
          method: 'BANK_TRANSFER',
          invoiceNo: nextReceiptNo('REFUND', refundPaidAt),
          reference: 'DEMOREF000001',
          referenceDisplay: 'DEMOREF000001',
          refundOfId: firstPaymentId,
          reason: 'Partial refund for unused lab kit charge (synthetic demo)',
          note: 'Synthetic demo refund; no real money was transferred.',
          paidAt: refundPaidAt,
          receivedById: ybwAdminId,
          clearedAt: refundPaidAt,
          clearedById: ybwAdminId,
        },
      })
    }

    const netConfirmed = confirmedTarget.sub(refundedAmount)
    const isSettled = netConfirmed.gte(totalPayable)
    await tx.studentFeeAccount.update({
      where: { id: feeAccount.id },
      data: {
        status: isSettled ? 'SETTLED' : 'ACTIVE',
        settledAt: isSettled ? daysAgo(1) : null,
        settledById: isSettled ? ybwAdminId : null,
      },
    })

    if (installmentsCreated.length > 0) {
      const allocation = allocatePaymentsToInstallments({
        installments: installmentsCreated.map((inst) => ({
          id: inst.id,
          sequenceNo: inst.sequenceNo,
          label: `Installment ${inst.sequenceNo}`,
          amount: inst.amount,
          dueDate: inst.dueDate,
          originalDueDate: inst.dueDate,
          status: 'PENDING',
          rescheduleHistory: [],
          note: 'Synthetic demo installment schedule',
        })),
        confirmedPaid: netConfirmed,
        todayKey: dateKey(TODAY),
        accountSettled: isSettled,
      })
      for (const row of allocation.rows) {
        await tx.studentFeeInstallment.update({
          where: { id: row.id },
          data: { status: row.status, updatedById: ybwAdminId },
        })
      }
      const reminderCandidate = allocation.rows.find((row) => row.remainingAmount.gt(dec('0.00')))
      if (reminderCandidate && s.idx % 2 === 0 && s.idx <= 16) {
        const reminderDone = s.idx === 12
        await tx.studentFeeReminder.create({
          data: {
            companyId: ybwCompanyId,
            feeAccountId: feeAccount.id,
            studentId: s.id,
            installmentId: reminderCandidate.id,
            channel: s.idx % 4 === 0 ? FEE_REMINDER_CHANNELS[0] : FEE_REMINDER_CHANNELS[1],
            followUpDate: reminderDone ? daysAgo(2) : daysFromNow(s.idx % 3 === 0 ? -1 : 3),
            message: `Friendly reminder: installment ${reminderCandidate.sequenceNo} for ${course.name} has an outstanding balance of INR ${reminderCandidate.remainingAmount.toFixed(2)} (synthetic demo).`,
            status: reminderDone ? FEE_REMINDER_STATUSES[1] : FEE_REMINDER_STATUSES[0],
            completedAt: reminderDone ? daysAgo(2) : null,
            createdById: ybwAdminId,
          },
        })
      }
    }

    feeAccountSummaries.push({
      accountId: feeAccount.id,
      studentId: s.id,
      studentIdx: s.idx,
      totalPayable,
      netConfirmed,
      isSettled,
      installmentIds: installmentsCreated,
    })
  }

  // Document numbering sequences reflect the synthetic receipts/refunds issued above.
  for (const [fy, lastValue] of receiptCounters.entries()) {
    await tx.documentSequence.create({
      data: { companyId: ybwCompanyId, key: `RECEIPT:${fy}`, lastValue },
    })
  }
  for (const [fy, lastValue] of refundCounters.entries()) {
    await tx.documentSequence.create({
      data: { companyId: ybwCompanyId, key: `REFUND:${fy}`, lastValue },
    })
  }

  // Batch assessments, results and attendance
  for (const batch of batchByKey.values()) {
    if (batch.status === BATCH_STATUSES[0]) continue
    const assessmentDefs =
      batch.status === BATCH_STATUSES[2]
        ? [
            { title: `${batch.name} - Module Assessment`, offsetDays: -40 },
            { title: `${batch.name} - Final Capstone Assessment`, offsetDays: -8 },
          ]
        : [
            { title: `${batch.name} - Module Assessment`, offsetDays: -18 },
          ]
    const batchEnrollments = await tx.studentEnrollment.findMany({
      where: { batchId: batch.id },
      select: { studentId: true, status: true },
    })
    for (const aDef of assessmentDefs) {
      const assessment = await tx.assessment.create({
        data: {
          companyId: ybwCompanyId,
          batchId: batch.id,
          title: aDef.title,
          date: addDays(TODAY, aDef.offsetDays),
          maxScore: 100,
          passingScore: 40,
        },
      })
      for (let eIdx = 0; eIdx < batchEnrollments.length; eIdx++) {
        const enrollment = batchEnrollments[eIdx]
        if (enrollment.status === ENROLL_STATUSES[2]) continue
        const baseScore = 52 + ((batch.name.length + eIdx * 7 + aDef.offsetDays * -1) % 43)
        await tx.assessmentResult.create({
          data: {
            companyId: ybwCompanyId,
            assessmentId: assessment.id,
            studentId: enrollment.studentId,
            score: baseScore + 0.5,
            remarks: baseScore >= 75 ? 'Strong understanding demonstrated (synthetic demo)' : 'Satisfactory progress (synthetic demo)',
          },
        })
      }
    }

    const attendanceDates: Date[] = []
    const anchor = batch.status === BATCH_STATUSES[2] && batch.endDate.getTime() < TODAY.getTime() ? batch.endDate : TODAY
    let cursor = addDays(anchor, -1)
    while (attendanceDates.length < 8) {
      if (cursor.getUTCDay() !== 0 && cursor.getTime() >= batch.startDate.getTime()) {
        attendanceDates.push(cursor)
      }
      cursor = addDays(cursor, -1)
    }
    const attendanceRows: Prisma.StudentBatchAttendanceCreateManyInput[] = []
    for (const enrollment of batchEnrollments) {
      if (enrollment.status === ENROLL_STATUSES[2]) continue
      for (let dIdx = 0; dIdx < attendanceDates.length; dIdx++) {
        const date = attendanceDates[dIdx]
        const variant = (batch.name.length + dIdx + enrollment.studentId.length) % 13
        const status = variant === 0 ? 'ABSENT' : variant === 4 ? 'LATE' : 'PRESENT'
        attendanceRows.push({
          companyId: ybwCompanyId,
          batchId: batch.id,
          studentId: enrollment.studentId,
          date,
          status,
          remarks: status === 'ABSENT' ? 'Not present; follow-up noted (synthetic demo)' : status === 'LATE' ? 'Joined late (synthetic demo)' : null,
          markedById: ybwAdminId,
          createdAt: istDateTime(date, 10, 15),
          updatedAt: istDateTime(date, 10, 15),
        })
      }
    }
    await createManyChunks(attendanceRows, (chunk) => tx.studentBatchAttendance.createMany({ data: chunk }))
  }

  // Placement partners, recruiters, external candidates and referrals
  interface HiringCompanyDef {
    key: string
    name: string
    location: string
    website: string
    recruiters: Array<{ name: string; email: string; phone: string }>
  }
  const HIRING_COMPANY_DEFS: HiringCompanyDef[] = [
    {
      key: 'technova',
      name: 'TechNova Software Pvt. Ltd.',
      location: 'Pune, Maharashtra',
      website: 'https://technova.example.invalid',
      recruiters: [
        { name: 'Synthetic Recruiter A', email: 'ta.demo@technova.example.invalid', phone: '+91 90030 00001' },
        { name: 'Synthetic Recruiter B', email: 'tb.demo@technova.example.invalid', phone: '+91 90030 00002' },
      ],
    },
    {
      key: 'databridge',
      name: 'DataBridge Analytics LLP',
      location: 'Pune, Maharashtra',
      website: 'https://databridge.example.invalid',
      recruiters: [{ name: 'Synthetic Recruiter C', email: 'tc.demo@databridge.example.invalid', phone: '+91 90030 00003' }],
    },
    {
      key: 'cloudpeak',
      name: 'CloudPeak Systems',
      location: 'Hinjewadi, Pune',
      website: 'https://cloudpeak.example.invalid',
      recruiters: [{ name: 'Synthetic Recruiter D', email: 'td.demo@cloudpeak.example.invalid', phone: '+91 90030 00004' }],
    },
    {
      key: 'pixelcraft',
      name: 'PixelCraft Studios',
      location: 'Koregaon Park, Pune',
      website: 'https://pixelcraft.example.invalid',
      recruiters: [{ name: 'Synthetic Recruiter E', email: 'te.demo@pixelcraft.example.invalid', phone: '+91 90030 00005' }],
    },
  ]
  const hiringCompanyByKey = new Map<string, { id: string; name: string }>()
  const recruiterByHiringKey = new Map<string, { id: string; name: string }>()
  for (const def of HIRING_COMPANY_DEFS) {
    const hiring = await tx.hiringCompany.create({
      data: {
        companyId: ybwCompanyId,
        name: def.name,
        normalizedName: def.name.trim().toLowerCase(),
        website: def.website,
        location: def.location,
        createdById: ybwAdminId,
        updatedById: ybwAdminId,
      },
    })
    hiringCompanyByKey.set(def.key, { id: hiring.id, name: hiring.name })
    for (const recruiterDef of def.recruiters) {
      const recruiter = await tx.recruiter.create({
        data: {
          companyId: ybwCompanyId,
          hiringCompanyId: hiring.id,
          name: recruiterDef.name,
          email: recruiterDef.email,
          phone: recruiterDef.phone,
          createdById: ybwAdminId,
        },
      })
      recruiterByHiringKey.set(def.key, { id: recruiter.id, name: recruiter.name })
    }
  }

  const externalCandidateDefs = [
    { code: 'YBW-DEMO-EXT-001', name: 'Kabir Malhotra', email: 'ext.candidate1@demo.unihr.local', phone: '+91 90031 00001', qualification: 'B.Com.', skillsSummary: 'SQL, Excel, Power BI dashboards' },
    { code: 'YBW-DEMO-EXT-002', name: 'Tara Kulkarni', email: 'ext.candidate2@demo.unihr.local', phone: '+91 90031 00002', qualification: 'B.Des.', skillsSummary: 'Figma, wireframes, visual design systems' },
  ]
  const externalCandidates: Array<{ id: string; code: string; name: string }> = []
  for (const def of externalCandidateDefs) {
    const candidate = await tx.externalCandidate.create({
      data: {
        companyId: ybwCompanyId,
        code: def.code,
        name: def.name,
        email: def.email,
        phone: def.phone,
        qualification: def.qualification,
        experienceType: 'FRESHER',
        skillsSummary: def.skillsSummary,
        source: 'Synthetic demo walk-in',
        status: 'ACTIVE',
        createdById: ybwAdminId,
        updatedById: ybwAdminId,
      },
    })
    const fileKey = `demo/external-candidates/${def.code.toLowerCase()}/resume.pdf`
    const size = writeSyntheticDocumentFile(fileKey, `Synthetic Demo Resume - ${def.name} (${def.code})`)
    const doc = await tx.document.create({
      data: {
        ownerType: 'EXTERNAL_CANDIDATE',
        ownerId: candidate.id,
        type: 'RESUME',
        fileKey,
        fileName: `${def.code}-resume.pdf`,
        mime: 'application/pdf',
        size,
        uploadedBy: ybwAdminId,
      },
    })
    await tx.externalCandidate.update({
      where: { id: candidate.id },
      data: { resumeDocumentId: doc.id },
    })
    externalCandidates.push({ id: candidate.id, code: candidate.code, name: candidate.name })
  }

  interface ReferralSeed {
    studentIdx?: number
    externalIdx?: number
    hiringKey: string
    role: string
    jobLocation: string
    status: string
    referredDaysAgo: number
    interview?: { round: number; name: string; offsetDays: number; mode: string; status: string; result: string; outcome: string; feedback: string }
    secondInterview?: { round: number; name: string; offsetDays: number; mode: string; status: string; result: string; outcome: string; feedback?: string }
    offer?: { ctc: string; offerOffsetDays: number; joiningOffsetDays: number; status: string; acceptedOffsetDays?: number; declinedReason?: string }
    followUpOffsetDays?: number
  }
  const REFERRAL_SEEDS: ReferralSeed[] = [
    { studentIdx: 0, hiringKey: 'technova', role: 'Junior Java Developer', jobLocation: 'Pune', status: 'JOINED', referredDaysAgo: 55, interview: { round: 1, name: 'Technical Round', offsetDays: -48, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Strong Java fundamentals and clear communication.' }, offer: { ctc: '480000.00', offerOffsetDays: -40, joiningOffsetDays: -18, status: PLACEMENT_OFFER_STATUSES[1], acceptedOffsetDays: -38 } },
    { studentIdx: 1, hiringKey: 'cloudpeak', role: 'Cloud Support Associate', jobLocation: 'Pune', status: 'JOINED', referredDaysAgo: 50, interview: { round: 1, name: 'Technical Screening', offsetDays: -44, mode: PLACEMENT_INTERVIEW_MODES[0], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Good troubleshooting approach and Linux basics.' }, offer: { ctc: '420000.00', offerOffsetDays: -36, joiningOffsetDays: -12, status: PLACEMENT_OFFER_STATUSES[1], acceptedOffsetDays: -34 } },
    { studentIdx: 2, hiringKey: 'technova', role: 'Cloud Engineer Trainee', jobLocation: 'Pune', status: 'JOINED', referredDaysAgo: 46, interview: { round: 1, name: 'Technical Round', offsetDays: -39, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Good cloud fundamentals and deployment awareness.' }, offer: { ctc: '450000.00', offerOffsetDays: -32, joiningOffsetDays: -5, status: PLACEMENT_OFFER_STATUSES[1], acceptedOffsetDays: -30 } },
    { studentIdx: 3, hiringKey: 'databridge', role: 'Data Analyst', jobLocation: 'Pune', status: 'OFFER_ACCEPTED', referredDaysAgo: 42, interview: { round: 1, name: 'Technical Round', offsetDays: -35, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Strong SQL and dashboard explanation.' }, offer: { ctc: '460000.00', offerOffsetDays: -28, joiningOffsetDays: 9, status: PLACEMENT_OFFER_STATUSES[1], acceptedOffsetDays: -26 } },
    { studentIdx: 4, hiringKey: 'technova', role: 'Java Developer Trainee', jobLocation: 'Pune', status: 'OFFER_ACCEPTED', referredDaysAgo: 38, interview: { round: 1, name: 'Technical Round', offsetDays: -31, mode: PLACEMENT_INTERVIEW_MODES[0], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Good problem solving and clean code habits.' }, offer: { ctc: '470000.00', offerOffsetDays: -24, joiningOffsetDays: 12, status: PLACEMENT_OFFER_STATUSES[1], acceptedOffsetDays: -22 } },
    { studentIdx: 5, hiringKey: 'cloudpeak', role: 'DevOps Trainee', jobLocation: 'Pune', status: 'OFFER_ACCEPTED', referredDaysAgo: 35, interview: { round: 1, name: 'Technical Round', offsetDays: -28, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Solid container and Linux basics.' }, offer: { ctc: '440000.00', offerOffsetDays: -21, joiningOffsetDays: 15, status: PLACEMENT_OFFER_STATUSES[1], acceptedOffsetDays: -19 } },
    { studentIdx: 6, hiringKey: 'pixelcraft', role: 'Frontend Developer Trainee', jobLocation: 'Pune', status: 'OFFER_ACCEPTED', referredDaysAgo: 18, interview: { round: 1, name: 'Technical Round', offsetDays: -12, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Good JavaScript and UI implementation skills.' }, offer: { ctc: '380000.00', offerOffsetDays: -9, joiningOffsetDays: 7, status: PLACEMENT_OFFER_STATUSES[1], acceptedOffsetDays: -7 } },
    { studentIdx: 7, hiringKey: 'databridge', role: 'Data Analyst Trainee', jobLocation: 'Pune', status: 'OFFER_RECEIVED', referredDaysAgo: 14, interview: { round: 1, name: 'Technical Round', offsetDays: -8, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Clear analytical thinking; selected for offer.' }, offer: { ctc: '400000.00', offerOffsetDays: -3, joiningOffsetDays: 20, status: PLACEMENT_OFFER_STATUSES[0] }, followUpOffsetDays: 2 },
    { studentIdx: 8, hiringKey: 'cloudpeak', role: 'DevOps Trainee', jobLocation: 'Pune', status: 'INTERVIEWING', referredDaysAgo: 10, interview: { round: 1, name: 'Technical Screening', offsetDays: -5, mode: PLACEMENT_INTERVIEW_MODES[2], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Cleared first screening round.' }, secondInterview: { round: 2, name: 'Manager Round', offsetDays: 3, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[0], result: PLACEMENT_INTERVIEW_RESULTS[0], outcome: PLACEMENT_INTERVIEW_OUTCOMES[0] }, followUpOffsetDays: 2 },
    { studentIdx: 9, hiringKey: 'technova', role: 'QA Automation Trainee', jobLocation: 'Pune', status: 'SHORTLISTED', referredDaysAgo: 5, followUpOffsetDays: 1 },
    { studentIdx: 23, hiringKey: 'pixelcraft', role: 'Junior Frontend Developer', jobLocation: 'Pune', status: 'REFERRED', referredDaysAgo: 2, followUpOffsetDays: 3 },
    { studentIdx: 13, hiringKey: 'databridge', role: 'MIS Trainee', jobLocation: 'Pune', status: 'REJECTED', referredDaysAgo: 25, interview: { round: 1, name: 'Technical Round', offsetDays: -18, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[2], outcome: PLACEMENT_INTERVIEW_OUTCOMES[2], feedback: 'Did not clear SQL practical round.' } },
    { studentIdx: 15, hiringKey: 'pixelcraft', role: 'UI Designer Trainee', jobLocation: 'Pune', status: 'WITHDRAWN', referredDaysAgo: 20 },
    { externalIdx: 0, hiringKey: 'databridge', role: 'Business Analyst Trainee', jobLocation: 'Pune', status: 'INTERVIEWING', referredDaysAgo: 9, interview: { round: 1, name: 'Case Discussion', offsetDays: -4, mode: PLACEMENT_INTERVIEW_MODES[1], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[3], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Good communication; panel requested a follow-up discussion.' }, followUpOffsetDays: 4 },
    { externalIdx: 1, hiringKey: 'pixelcraft', role: 'UI Designer', jobLocation: 'Pune', status: 'SELECTED', referredDaysAgo: 12, interview: { round: 1, name: 'Portfolio Review', offsetDays: -6, mode: PLACEMENT_INTERVIEW_MODES[0], status: PLACEMENT_INTERVIEW_STATUSES[1], result: PLACEMENT_INTERVIEW_RESULTS[1], outcome: PLACEMENT_INTERVIEW_OUTCOMES[1], feedback: 'Strong portfolio and clear design rationale.' }, followUpOffsetDays: 1 },
  ]
  const studentByIdx = new Map(studentRows.map((s) => [s.idx, s]))

  for (const seed of REFERRAL_SEEDS) {
    const hiring = hiringCompanyByKey.get(seed.hiringKey)
    if (!hiring) throw new Error(`Hiring company missing: ${seed.hiringKey}`)
    const recruiter = recruiterByHiringKey.get(seed.hiringKey)
    const student = seed.studentIdx !== undefined ? studentByIdx.get(seed.studentIdx) : undefined
    const external = seed.externalIdx !== undefined ? externalCandidates[seed.externalIdx] : undefined
    if (!student && !external) throw new Error('Referral seed needs a student or external candidate')
    const referredAt = daysAgo(seed.referredDaysAgo)
    const referral = await tx.placementReferral.create({
      data: {
        companyId: ybwCompanyId,
        studentId: student?.id ?? null,
        externalCandidateId: external?.id ?? null,
        hiringCompanyId: hiring.id,
        recruiterId: recruiter?.id ?? null,
        companyName: hiring.name,
        role: seed.role,
        jobLocation: seed.jobLocation,
        status: seed.status,
        referredAt,
        referredById: placementExecUserId,
        rejectionReason: seed.status === 'REJECTED' ? 'Not selected after technical round (synthetic demo)' : null,
        withdrawnReason: seed.status === 'WITHDRAWN' ? 'Candidate withdrew due to personal reasons (synthetic demo)' : null,
        nextFollowUpAt: seed.followUpOffsetDays !== undefined && !seed.offer ? daysFromNow(seed.followUpOffsetDays) : null,
        actualJoiningDate:
          seed.status === 'JOINED' && seed.offer ? daysFromNow(seed.offer.joiningOffsetDays) : null,
        confirmedBy: seed.status === 'JOINED' ? ybwAdminId : null,
        remarks: 'Synthetic demo placement referral.',
      },
    })

    const interviewRecords = [seed.interview, seed.secondInterview].filter(
      (item): item is NonNullable<typeof seed.interview> => Boolean(item)
    )
    for (const interview of interviewRecords) {
      await tx.placementInterview.create({
        data: {
          companyId: ybwCompanyId,
          referralId: referral.id,
          studentId: student?.id ?? null,
          externalCandidateId: external?.id ?? null,
          roundNumber: interview.round,
          roundName: interview.name,
          scheduledAt: daysFromNow(interview.offsetDays),
          mode: interview.mode,
          interviewerName: 'Synthetic Panel Member',
          status: interview.status,
          result: interview.result,
          outcome: interview.outcome,
          feedback: interview.feedback ?? null,
          recordedById: ybwAdminId,
        },
      })
    }

    if (seed.offer) {
      const offerStatus = seed.offer.status
      const offerDate = daysAgo(-seed.offer.offerOffsetDays)
      const joiningDate = daysFromNow(seed.offer.joiningOffsetDays)
      const offer = await tx.placementOffer.create({
        data: {
          companyId: ybwCompanyId,
          referralId: referral.id,
          studentId: student?.id ?? null,
          externalCandidateId: external?.id ?? null,
          annualCtcInr: dec(seed.offer.ctc),
          offerLetterRef: `DEMO-OFFER-${pad(student?.idx ?? 90, 3)}`,
          offerDate,
          joiningDate,
          status: offerStatus,
          acceptedAt: offerStatus === PLACEMENT_OFFER_STATUSES[1] ? daysAgo(-(seed.offer.acceptedOffsetDays ?? -1)) : null,
          declinedAt: offerStatus === PLACEMENT_OFFER_STATUSES[2] ? daysAgo(1) : null,
          declineReason: offerStatus === PLACEMENT_OFFER_STATUSES[2] ? 'Candidate accepted another offer (synthetic demo)' : null,
          actualJoiningDate: seed.status === 'JOINED' ? joiningDate : null,
          confirmedBy: seed.status === 'JOINED' ? ybwAdminId : null,
          remarks: 'Synthetic demo offer record.',
          createdById: ybwAdminId,
        },
      })
      void offer
    }

    if (seed.followUpOffsetDays !== undefined) {
      const followUpDone = seed.status === 'JOINED'
      await tx.placementFollowUp.create({
        data: {
          companyId: ybwCompanyId,
          referralId: referral.id,
          dueAt: daysFromNow(seed.followUpOffsetDays),
          note: 'Follow up with recruiter on interview/offer status (synthetic demo)',
          completedAt: followUpDone ? daysAgo(1) : null,
          remindedAt: null,
          createdById: placementExecUserId,
        },
      })
    }

    if (student && seed.status === 'JOINED') {
      await tx.placement.create({
        data: {
          companyId: ybwCompanyId,
          studentId: student.id,
          companyName: hiring.name,
          role: seed.role,
          salary: seed.offer ? dec(seed.offer.ctc) : null,
          placedAt: seed.offer ? daysAgo(-seed.offer.offerOffsetDays) : referredAt,
          status: PLACEMENT_STATUSES[1],
          actualJoiningDate: seed.offer ? daysFromNow(seed.offer.joiningOffsetDays) : daysAgo(10),
          confirmedBy: ybwAdminId,
          createdById: ybwAdminId,
          updatedById: ybwAdminId,
        },
      })
    } else if (student && seed.status === 'OFFER_ACCEPTED') {
      await tx.placement.create({
        data: {
          companyId: ybwCompanyId,
          studentId: student.id,
          companyName: hiring.name,
          role: seed.role,
          salary: seed.offer ? dec(seed.offer.ctc) : null,
          placedAt: daysAgo(4),
          status: PLACEMENT_STATUSES[0],
          actualJoiningDate: null,
          confirmedBy: null,
          createdById: ybwAdminId,
          updatedById: ybwAdminId,
        },
      })
    }
  }

  await tx.auditLog.create({
    data: {
      userId: superadminUserSeed.id,
      action: SEED_ACTION,
      entity: SEED_ENTITY,
      entityId: SEED_ENTITY_ID,
      meta: JSON.stringify({
        version: SEED_ENTITY_ID,
        seededAt: new Date().toISOString(),
        synthetic: true,
        note: 'Synthetic local demo dataset marker. Presence prevents automatic reseeding.',
      }),
    },
  })

  const scopeForAccount = (acc: AccountDef): string => {
    if (acc.role === ROLES.SUPER_ADMIN) return 'GLOBAL'
    const scopeCodes = acc.scopeCompanyCodes.length > 0 ? acc.scopeCompanyCodes : [acc.companyCode]
    return scopeCodes.join(' + ')
  }
  const credentials = ALL_ACCOUNTS.map((acc) => {
    const password = credentialsByEmail.get(acc.email)
    if (!password) throw new Error('Generated password missing')
    return {
      email: acc.email,
      role: acc.role,
      name: `${acc.element} ${acc.surname}`,
      password,
      label: acc.loginLabel ?? 'Additional synthetic employee login',
      scope: scopeForAccount(acc),
      active: acc.status === 'ACTIVE',
      primaryLogin: acc.primaryLogin,
    }
  })

  const summary: Record<string, number> = {
    Companies: await tx.company.count(),
    Departments: await tx.department.count(),
    Designations: await tx.designation.count(),
    OfficeLocations: await tx.officeLocation.count(),
    Shifts: await tx.shift.count(),
    Holidays: await tx.holiday.count(),
    CalendarOverrides: await tx.calendarOverride.count(),
    Users: await tx.user.count(),
    UserCompanyScopes: await tx.userCompanyScope.count(),
    Employees: await tx.employee.count(),
    EmployeeCompanyAssignments: await tx.employeeCompanyAssignment.count(),
    EmployeeEducations: await tx.employeeEducation.count(),
    EmployeeWorkExperiences: await tx.employeeWorkExperience.count(),
    ShiftAssignments: await tx.employeeShiftAssignment.count(),
    StatutoryProfiles: await tx.statutoryProfile.count(),
    CompanyPayRules: await tx.companyPayRule.count(),
    CompanyPayRuleVersions: await tx.companyPayRuleVersion.count(),
    LeaveTypes: await tx.leaveType.count(),
    LeaveBalances: await tx.leaveBalance.count(),
    LeaveAccrualLedger: await tx.leaveAccrualLedger.count(),
    LeaveRequests: await tx.leaveRequest.count(),
    Attendance: await tx.attendance.count(),
    AttendanceSummaries: await tx.attendanceSummary.count(),
    AttendanceRegularisations: await tx.attendanceRegularisation.count(),
    LatePunchQueue: await tx.latePunchQueue.count(),
    PayrollAdjustments: await tx.payrollAdjustment.count(),
    DailyWorkReports: await tx.dailyWorkReport.count(),
    WorkReportComments: await tx.workReportComment.count(),
    JobOpenings: await tx.jobOpening.count(),
    JobApplications: await tx.jobApplication.count(),
    PerformanceReviews: await tx.performanceReview.count(),
    KPIs: await tx.kPI.count(),
    Announcements: await tx.announcement.count(),
    Notifications: await tx.notification.count(),
    SalaryStructures: await tx.salaryStructure.count(),
    SalaryTemplates: await tx.salaryTemplate.count(),
    SalaryRevisions: await tx.employeeSalaryRevision.count(),
    PayrollRuns: await tx.payrollRun.count(),
    PayrollLines: await tx.payrollLine.count(),
    LegacyPayrollRows: await tx.payroll.count(),
    FullAndFinalCases: await tx.fullAndFinalCase.count(),
    FullAndFinalLineItems: await tx.fullAndFinalLineItem.count(),
    EmployeeResignationRequests: await tx.employeeResignationRequest.count(),
    EmployeeExitRecords: await tx.employeeExitRecord.count(),
    EmployeeProfileChangeRequests: await tx.employeeProfileChangeRequest.count(),
    EmployeeProbationHistory: await tx.employeeProbationHistory.count(),
    CompanyMailAccounts: await tx.companyMailAccount.count(),
    Assets: await tx.asset.count(),
    AssetAssignments: await tx.assetAssignment.count(),
    EmployeeTrainings: await tx.employeeTraining.count(),
    Courses: await tx.course.count(),
    Batches: await tx.batch.count(),
    Students: await tx.student.count(),
    StudentEducations: await tx.studentEducation.count(),
    StudentCareerPreferences: await tx.studentCareerPreference.count(),
    StudentSkills: await tx.studentSkill.count(),
    StudentCertifications: await tx.studentCertification.count(),
    StudentEnrollments: await tx.studentEnrollment.count(),
    StudentBatchAttendances: await tx.studentBatchAttendance.count(),
    Assessments: await tx.assessment.count(),
    AssessmentResults: await tx.assessmentResult.count(),
    StudentFeeAccounts: await tx.studentFeeAccount.count(),
    StudentFeeCharges: await tx.studentFeeCharge.count(),
    StudentFeeInstallments: await tx.studentFeeInstallment.count(),
    FeePayments: await tx.feePayment.count(),
    StudentFeeReminders: await tx.studentFeeReminder.count(),
    DocumentSequences: await tx.documentSequence.count(),
    HiringCompanies: await tx.hiringCompany.count(),
    Recruiters: await tx.recruiter.count(),
    ExternalCandidates: await tx.externalCandidate.count(),
    PlacementReferrals: await tx.placementReferral.count(),
    PlacementInterviews: await tx.placementInterview.count(),
    PlacementOffers: await tx.placementOffer.count(),
    PlacementFollowUps: await tx.placementFollowUp.count(),
    Placements: await tx.placement.count(),
    Documents: await tx.document.count(),
    AuditLogs: await tx.auditLog.count(),
  }

  return { credentials, summary }
}

function writeCredentialsFile(target: { host: string; port: string; database: string }, result: SeedResult): string {
  const backupDir = path.resolve(process.cwd(), 'local-backup')
  fs.mkdirSync(backupDir, { recursive: true })
  const credFile = path.resolve(process.cwd(), CREDENTIALS_RELATIVE_PATH)
  const activeCredentials = result.credentials.filter((c) => c.active)
  const primaryCredentials = activeCredentials.filter((c) => c.primaryLogin)
  const additionalCredentials = activeCredentials.filter((c) => !c.primaryLogin)
  const inactiveCredentials = result.credentials.filter((c) => !c.active)
  const lines = [
    '# LEAN CUBE HRMS - Local Demo Environment Credentials (PRIVATE - DO NOT COMMIT OR SHARE)',
    '',
    `Generated: ${new Date().toISOString()}`,
    `Target database: ${target.database} (${target.host}:${target.port})`,
    'App URL: http://localhost:3001/login',
    '',
    'All accounts, people, amounts and documents in this environment are synthetic demo data.',
    'Passwords below are stored only as scrypt hashes in the demo database. This file is Git-ignored.',
    '',
    '## Recommended demonstration logins',
    '',
    '| Label | Role | Scope | Name | Email | Password |',
    '|---|---|---|---|---|---|',
    ...primaryCredentials.map(
      (c) => `| ${c.label} | ${c.role} | ${c.scope} | ${c.name} | \`${c.email}\` | \`${c.password}\` |`
    ),
    '',
    '## Additional synthetic employee logins',
    '',
    '| Role | Scope | Name | Email | Password |',
    '|---|---|---|---|---|',
    ...additionalCredentials.map(
      (c) => `| ${c.role} | ${c.scope} | ${c.name} | \`${c.email}\` | \`${c.password}\` |`
    ),
    '',
    '## Inactive / exited synthetic account (login disabled)',
    '',
    '| Role | Scope | Name | Email | Password |',
    '|---|---|---|---|---|',
    ...inactiveCredentials.map(
      (c) => `| ${c.role} | ${c.scope} | ${c.name} | \`${c.email}\` | \`${c.password}\` |`
    ),
    '',
  ]
  fs.writeFileSync(credFile, lines.join('\n'), { encoding: 'utf8', mode: 0o600 })
  return credFile
}

async function truncateDemoTables(client: Prisma.TransactionClient): Promise<void> {
  const rows = await client.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  `
  const names = rows.map((r) => `"${r.tablename.replace(/"/g, '""')}"`)
  if (names.length > 0) {
    await client.$executeRawUnsafe(`TRUNCATE TABLE ${names.join(', ')} RESTART IDENTITY CASCADE`)
  }
}

function parseSeedArgs(argv: string[]): { refresh: boolean; confirmRefresh: boolean } {
  const refresh = argv.includes('--refresh')
  const confirmRefresh = argv.includes('--confirm-refresh-demo-data')
  if (confirmRefresh && !refresh) {
    throw new Error('FATAL: --confirm-refresh-demo-data requires --refresh.')
  }
  if (refresh && !confirmRefresh) {
    throw new Error(
      'FATAL: Refresh requires both --refresh and --confirm-refresh-demo-data. This wipes and rebuilds the demo data.'
    )
  }
  return { refresh, confirmRefresh }
}

async function main() {
  loadDemoEnv()
  const target = assertDemoTarget()
  const { refresh } = parseSeedArgs(process.argv.slice(2))

  const prisma = new PrismaClient()
  try {
    const identity = await prisma.$queryRaw<
      Array<{ db: string; port: number | null; usr: string }>
    >`SELECT current_database() AS db, inet_server_port() AS port, current_user AS usr`
    const connectedDb = identity[0]?.db ?? ''
    const connectedPort = String(identity[0]?.port ?? '')
    const connectedUser = identity[0]?.usr ?? ''
    if (
      connectedDb !== ALLOWED_DB ||
      connectedUser !== ALLOWED_USER ||
      (connectedPort !== '5432' && connectedPort !== ALLOWED_PORT)
    ) {
      throw new Error(
        `FATAL: Live database identity mismatch (db=${connectedDb}, user=${connectedUser}, serverPort=${connectedPort}). Expected demo database "${ALLOWED_DB}" as "${ALLOWED_USER}".`
      )
    }

    const markerExists = await hasSeedMarker(prisma)
    if (markerExists && !refresh) {
      console.log('Demo dataset already exists (seed marker present). No changes made; nothing was reseeded.')
      console.log('To intentionally rebuild the synthetic demo dataset, run the documented refresh command with explicit confirmation.')
      return
    }
    if (!markerExists && !refresh) {
      const existingData = await prisma.company.count()
      const existingUsers = await prisma.user.count()
      if (existingData > 0 || existingUsers > 0) {
        throw new Error(
          'FATAL: Demo database contains application data without a demo seed marker. Refusing to modify it. Use the explicit refresh command only after confirming it is safe to replace demo data.'
        )
      }
    }

    const credentialsByEmail = new Map<string, string>()
    for (const acc of ALL_ACCOUNTS) {
      credentialsByEmail.set(acc.email, generateDemoPassword())
    }

    const result = await prisma.$transaction(
      async (tx) => {
        if (refresh) {
          await truncateDemoTables(tx)
        }
        return seedAllData(tx, credentialsByEmail)
      },
      { timeout: 240000, maxWait: 30000 }
    )

    const credFile = writeCredentialsFile(target, result)

    console.log(refresh ? 'Demo dataset refreshed (previous synthetic demo data replaced).' : 'Demo dataset created.')
    console.log(`Target database verified: ${target.database} on ${target.host}:${target.port}`)
    console.log('Synthetic record counts:')
    for (const [label, count] of Object.entries(result.summary)) {
      console.log(`- ${label}: ${count}`)
    }
    console.log(`Credentials written to: ${path.relative(process.cwd(), credFile)} (Git-ignored; passwords not printed)`)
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
