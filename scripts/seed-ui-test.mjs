import { randomBytes, scryptSync } from 'node:crypto'
import { PrismaClient, Prisma } from '@prisma/client'

// Guard 1: Refuse to run unless DATABASE_URL targets localhost:5433/unihr_test
const dbUrl = process.env.DATABASE_URL
if (!dbUrl) {
  console.error('FATAL: DATABASE_URL is not set. Refusing to seed.')
  process.exit(1)
}

let parsedUrl
try {
  parsedUrl = new URL(dbUrl)
} catch {
  console.error('FATAL: Invalid DATABASE_URL format. Refusing to seed.')
  process.exit(1)
}

const isLocalHost = parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1'
const isTestPort = parsedUrl.port === '5433'
const isTestDbName = parsedUrl.pathname.replace(/^\//, '') === 'unihr_test'

if (!isLocalHost || !isTestPort || !isTestDbName) {
  console.error(
    `FATAL: Refusing to seed non-test target (${parsedUrl.hostname}:${parsedUrl.port}${parsedUrl.pathname}). Must be localhost:5433/unihr_test.`
  )
  process.exit(1)
}

// App-native scrypt hashing matching src/lib/password.ts
function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

// Generate one throwaway 12-char password at seed time
const rawPassword = `Ui${randomBytes(4).toString('hex')}!9`
const passwordHash = hashPassword(rawPassword)

const prisma = new PrismaClient()

async function main() {
  // Guard 2: Verify live PostgreSQL target
  const rows = await prisma.$queryRawUnsafe('SELECT current_database() AS db')
  if (rows[0]?.db !== 'unihr_test') {
    throw new Error(`FATAL: Connected DB is ${rows[0]?.db}, expected unihr_test`)
  }

  // Clean existing UI test data safely in unihr_test
  await prisma.auditLog.deleteMany()
  await prisma.payrollAdjustment.deleteMany()
  await prisma.latePunchQueue.deleteMany()
  await prisma.attendance.deleteMany()
  await prisma.payrollLine.deleteMany()
  await prisma.payrollRun.deleteMany()
  await prisma.payroll.deleteMany()
  await prisma.salaryComponent.deleteMany()
  await prisma.salaryStructure.deleteMany()
  await prisma.statutoryProfile.deleteMany()
  await prisma.employeeCompanyAssignment.deleteMany()
  await prisma.userCompanyScope.deleteMany()
  await prisma.employee.deleteMany()
  await prisma.shift.deleteMany()
  await prisma.companyPayRule.deleteMany()
  await prisma.company.deleteMany()
  await prisma.user.deleteMany()

  // 1. Create the 3 companies with payRules (CALENDAR for LQS, FIXED_30 for LKEI, FIXED_26 for YBW)
  const lqs = await prisma.company.create({
    data: {
      name: 'LeanQuality Solutions India Pvt. Ltd.',
      code: 'LQS',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0],
      payRule: {
        create: {
          workingDaysBasis: 'CALENDAR',
          lopDeductionMode: 'GROSS',
          timezone: 'Asia/Kolkata',
        },
      },
      shifts: {
        create: {
          name: 'General Shift',
          startTime: '09:00',
          endTime: '18:00',
          graceMinutes: 15,
          isDefault: true,
        },
      },
    },
  })

  const lkei = await prisma.company.create({
    data: {
      name: 'Lean K (KEI) Services (I) Pvt. Ltd.',
      code: 'LKEI',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0],
      payRule: {
        create: {
          workingDaysBasis: 'FIXED_30',
          lopDeductionMode: 'GROSS',
          timezone: 'Asia/Kolkata',
        },
      },
      shifts: {
        create: {
          name: 'General Shift',
          startTime: '09:00',
          endTime: '18:00',
          graceMinutes: 15,
          isDefault: true,
        },
      },
    },
  })

  const ybw = await prisma.company.create({
    data: {
      name: 'Ybroworlld Placement Institute',
      code: 'YBW',
      timezone: 'Asia/Kolkata',
      weeklyOffDays: [0],
      type: 'INSTITUTE',
      payRule: {
        create: {
          workingDaysBasis: 'FIXED_26',
          lopDeductionMode: 'GROSS',
          timezone: 'Asia/Kolkata',
        },
      },
      shifts: {
        create: {
          name: 'General Shift',
          startTime: '09:00',
          endTime: '18:00',
          graceMinutes: 15,
          isDefault: true,
        },
      },
    },
  })

  const allCompanies = [lqs.id, lkei.id, ybw.id]

  async function createStaff({ email, name, role, empCode, companyId, managerId = null, scopeCompanies = [] }) {
    const user = await prisma.user.create({
      data: {
        email,
        name,
        role,
        passwordHash,
        isActive: true,
      },
    })

    for (const cid of scopeCompanies) {
      await prisma.userCompanyScope.create({
        data: { userId: user.id, companyId: cid },
      })
    }

    const employee = await prisma.employee.create({
      data: {
        userId: user.id,
        employeeCode: empCode,
        designation: role,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('40000.00'),
        managerId,
        assignments: {
          create: { companyId, isPrimary: true },
        },
        statutoryProfile: {
          create: {
            tdsRegime: 'NEW',
            pfApplicable: false,
            esiApplicable: false,
          },
        },
        salaryStructures: {
          create: {
            effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
            components: {
              create: [
                { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('24000.00'), isTaxable: true, isStatutory: true },
                { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('16000.00'), isTaxable: true, isStatutory: false },
              ],
            },
          },
        },
      },
    })

    return { user, employee }
  }

  const superAdmin = await createStaff({
    email: 'superadmin@uitest.unihr.local',
    name: 'UI Super Admin',
    role: 'SUPER_ADMIN',
    empCode: 'UI-SA-001',
    companyId: lqs.id,
  })

  const companyAdmin = await createStaff({
    email: 'admin@uitest.unihr.local',
    name: 'UI Company Admin',
    role: 'COMPANY_ADMIN',
    empCode: 'UI-CA-001',
    companyId: lqs.id,
    scopeCompanies: allCompanies,
  })

  const manager = await createStaff({
    email: 'manager@uitest.unihr.local',
    name: 'UI Manager',
    role: 'MANAGER',
    empCode: 'UI-MGR-001',
    companyId: lqs.id,
  })

  const hr = await createStaff({
    email: 'hr@uitest.unihr.local',
    name: 'UI HR',
    role: 'HR',
    empCode: 'UI-HR-001',
    companyId: lqs.id,
    scopeCompanies: allCompanies,
  })

  const emp1 = await createStaff({
    email: 'emp1@uitest.unihr.local',
    name: 'UI Employee One',
    role: 'EMPLOYEE',
    empCode: 'UI-EMP-001',
    companyId: lqs.id,
    managerId: manager.employee.id,
  })

  const emp2 = await createStaff({
    email: 'emp2@uitest.unihr.local',
    name: 'UI Employee Two',
    role: 'EMPLOYEE',
    empCode: 'UI-EMP-002',
    companyId: lkei.id,
    managerId: manager.employee.id,
  })

  // Past-month attendance set (October 2026: days 1..28 present/weekoff; days 29..30 omitted so exceptions appear)
  const attRows = []
  for (let d = 1; d <= 28; d++) {
    const dt = new Date(Date.UTC(2026, 9, d, 0, 0, 0, 0))
    const status = dt.getUTCDay() === 0 ? 'WEEKOFF' : 'PRESENT'
    attRows.push({ employeeId: emp1.employee.id, companyId: lqs.id, date: dt, status, isLop: false, source: 'MANUAL' })
    attRows.push({ employeeId: emp2.employee.id, companyId: lkei.id, date: dt, status, isLop: false, source: 'MANUAL' })
  }
  await prisma.attendance.createMany({ data: attRows })

  // Locked-month (September 2026 PROCESSED run) + one PENDING LatePunchQueue row
  await prisma.payrollRun.create({
    data: {
      companyId: lqs.id,
      month: 9,
      year: 2026,
      status: 'PROCESSED',
      totalGross: new Prisma.Decimal('40000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('40000.00'),
    },
  })

  await prisma.latePunchQueue.create({
    data: {
      companyId: lqs.id,
      employeeId: emp1.employee.id,
      punchDate: new Date('2026-09-15T00:00:00.000Z'),
      punchTime: new Date('2026-09-15T04:00:00.000Z'),
      deviceId: 'UI-DEV-01',
      status: 'PENDING',
      targetMonth: 9,
      targetYear: 2026,
    },
  })

  console.log('| Role | Login Email | Password |')
  console.log('| --- | --- | --- |')
  console.log(`| SUPER_ADMIN | ${superAdmin.user.email} | ${rawPassword} |`)
  console.log(`| COMPANY_ADMIN | ${companyAdmin.user.email} | ${rawPassword} |`)
  console.log(`| MANAGER | ${manager.user.email} | ${rawPassword} |`)
  console.log(`| HR | ${hr.user.email} | ${rawPassword} |`)
  console.log(`| EMPLOYEE | ${emp1.user.email} | ${rawPassword} |`)
  console.log(`| EMPLOYEE | ${emp2.user.email} | ${rawPassword} |`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
