import { execSync } from 'node:child_process'
import { scryptSync, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { FullConfig } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { resolveAndEnforceTestDbEnv, verifyLiveIsolatedTestDb } from './test-env'

const REQUIRED_ROLE_EMAILS = [
  'superadmin@unihr.test',
  'cadmin@unihr.test',
  'hr.alpha@unihr.test',
  'hr.beta@unihr.test',
  'hr.ybw@unihr.test',
  'manager@unihr.test',
  'employee@unihr.test',
  'employee2@unihr.test',
] as const

function verifyScryptPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  try {
    const hashBuf = Buffer.from(hash, 'hex')
    const testBuf = scryptSync(password, salt, 64)
    return hashBuf.length === testBuf.length && timingSafeEqual(hashBuf, testBuf)
  } catch {
    return false
  }
}

function runCommand(command: string, env: NodeJS.ProcessEnv): void {
  if (process.env.E2E_REQUIRE_EXISTING_FIXTURES === '1') {
    throw new Error('E2E requires existing migrations and fixtures. Automatic setup writes disabled.')
  }
  execSync(command, {
    stdio: 'inherit',
    env,
  })
}

async function ensureMigrationsApplied(prisma: PrismaClient, testDbUrl: string): Promise<void> {
  const migrationsDir = path.resolve(process.cwd(), 'prisma/migrations')
  const expectedMigrations = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)

  let needsDeploy = false
  try {
    const applied = await prisma.$queryRawUnsafe<
      Array<{ migration_name: string; finished_at: Date | null }>
    >('SELECT migration_name, finished_at FROM "_prisma_migrations"')
    const finishedSet = new Set(
      applied.filter((m) => m.finished_at !== null).map((m) => m.migration_name)
    )
    needsDeploy = expectedMigrations.some((name) => !finishedSet.has(name))
  } catch {
    needsDeploy = true
  }

  if (needsDeploy) {
    console.log('[e2e-setup] Applying pending Prisma migrations to unihr_test...')
    runCommand('npx prisma migrate deploy', {
      ...process.env,
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
    })
  }
}

async function ensureBaselineFixtures(prisma: PrismaClient, testDbUrl: string): Promise<void> {
  const [companyCount, instituteCount, courseCount, studentCount, feeCount, payrollCount, payrollRunCount] =
    await Promise.all([
      prisma.company.count({ where: { code: { in: ['LQS', 'LKE', 'YBW'] } } }),
      prisma.company.count({ where: { type: 'INSTITUTE', isActive: true } }),
      prisma.course.count(),
      prisma.student.count({ where: { archivedAt: null } }),
      prisma.feePayment.count(),
      prisma.payroll.count(),
      prisma.payrollRun.count(),
    ])

  if (
    companyCount < 3 ||
    instituteCount < 1 ||
    courseCount < 1 ||
    studentCount < 1 ||
    feeCount < 1 ||
    payrollCount + payrollRunCount < 1
  ) {
    console.log('[e2e-setup] Seeding isolated baseline fixtures into unihr_test...')
    runCommand('npx --yes tsx prisma/seed.ts', {
      ...process.env,
      NODE_ENV: 'test',
      ALLOW_DEMO_SEED: 'true',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
    })
  }
}

async function ensureRoleAccounts(prisma: PrismaClient, testDbUrl: string): Promise<void> {
  const rolePassword = process.env.E2E_ROLE_PASSWORD || 'UniHR@2026'
  const users = await prisma.user.findMany({
    where: { email: { in: [...REQUIRED_ROLE_EMAILS] } },
    select: { email: true, isActive: true, passwordHash: true },
  })
  const byEmail = new Map(users.map((u) => [u.email, u]))
  const allReady = REQUIRED_ROLE_EMAILS.every((email) => {
    const u = byEmail.get(email)
    return !!u && u.isActive && verifyScryptPassword(rolePassword, u.passwordHash)
  })

  if (!allReady) {
    console.log('[e2e-setup] Seeding idempotent E2E role accounts in unihr_test...')
    runCommand('npx --yes tsx scripts/seed-role-accounts.ts', {
      ...process.env,
      NODE_ENV: 'test',
      ALLOW_DEMO_SEED: 'true',
      SEED_ROLE_ACCOUNTS: 'true',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
    })
  }
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseUrl = config.projects[0]?.use?.baseURL || ''
  if (!baseUrl || new URL(baseUrl).port === '3001') {
    throw new Error(
      `FATAL: Playwright E2E must not use port 3001 (got baseURL="${baseUrl}").`
    )
  }

  const testDb = resolveAndEnforceTestDbEnv()
  const prisma = new PrismaClient({ datasourceUrl: testDb.url })

  try {
    const live = await verifyLiveIsolatedTestDb(prisma)
    console.log(
      `[e2e-setup] Confirmed isolated test DB: ${live.usr}@${testDb.host}:${testDb.port}/${live.db} (app=${baseUrl})`
    )

    await ensureMigrationsApplied(prisma, testDb.url)
    await ensureBaselineFixtures(prisma, testDb.url)
    await ensureRoleAccounts(prisma, testDb.url)

    const legacyStudentLogins = await prisma.user.count({ where: { role: 'STUDENT' } })
    if (legacyStudentLogins > 0) {
      throw new Error(
        `FATAL: Found ${legacyStudentLogins} legacy STUDENT User row(s) in unihr_test; expected 0.`
      )
    }
  } finally {
    await prisma.$disconnect()
  }
}
