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

const ALLOWED_TEST_DBS = new Set(['unihr_test', 'unihr_ui'])
const isLocalHost = parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1'
const isTestPort = parsedUrl.port === '5433'
const isTestDbName = ALLOWED_TEST_DBS.has(parsedUrl.pathname.replace(/^\//, ''))

if (!isLocalHost || !isTestPort || !isTestDbName) {
  console.error(
    `FATAL: Refusing to seed non-test target (${parsedUrl.hostname}:${parsedUrl.port}${parsedUrl.pathname}). Must be localhost:5433/{unihr_test|unihr_ui}.`
  )
  process.exit(1)
}

// App-native scrypt hashing matching src/lib/password.ts
function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

// Allow explicit UI_TEST_PASSWORD override or generate one throwaway 12-char password at seed time
const rawPassword = process.env.UI_TEST_PASSWORD?.trim() || `Ui${randomBytes(4).toString('hex')}!9`
const passwordHash = hashPassword(rawPassword)

const prisma = new PrismaClient()

async function main() {
  // Guard 2: Verify live PostgreSQL target
  const rows = await prisma.$queryRawUnsafe('SELECT current_database() AS db')
  if (!ALLOWED_TEST_DBS.has(rows[0]?.db)) {
    throw new Error(`FATAL: Connected DB is ${rows[0]?.db}, expected unihr_test or unihr_ui`)
  }

  // Clean existing UI test data safely in target test DB
  await prisma.auditLog.deleteMany()
  await prisma.notification.deleteMany()
  await prisma.assessmentResult.deleteMany()
  await prisma.assessment.deleteMany()
  await prisma.placement.deleteMany()
  await prisma.feePayment.deleteMany()
  await prisma.studentEnrollment.deleteMany()
  await prisma.batch.deleteMany()
  await prisma.course.deleteMany()
  await prisma.student.deleteMany()
  await prisma.payrollAdjustment.deleteMany()
  await prisma.latePunchQueue.deleteMany()
  await prisma.attendanceRegularisation.deleteMany()
  await prisma.attendance.deleteMany()
  await prisma.holiday.deleteMany()
  await prisma.employeeShiftAssignment.deleteMany()
  await prisma.calendarOverride.deleteMany()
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

  // 1. Create the 3 companies with payRules (CALENDAR for LQS, FIXED_30 for LKE, FIXED_26 for YBW)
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

  const lke = await prisma.company.create({
    data: {
      name: 'Lean K (KEI) Services (I) Pvt. Ltd.',
      code: 'LKE',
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

  const allCompanies = [lqs.id, lke.id, ybw.id]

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

  const superAdminUser = await prisma.user.create({
    data: {
      email: 'superadmin@uitest.unihr.local',
      name: 'UI Super Admin',
      role: 'SUPER_ADMIN',
      passwordHash,
      isActive: true,
    },
  })
  const superAdmin = { user: superAdminUser }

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
    role: 'COMPANY_ADMIN',
    scopeCompanies: [lqs.id],
    empCode: 'UI-MGR-001',
    companyId: lqs.id,
  })

  const hr = await createStaff({
    email: 'hr@uitest.unihr.local',
    name: 'UI HR',
    role: 'HR',
    empCode: 'UI-HR-001',
    companyId: lqs.id,
    scopeCompanies: [lqs.id, lke.id],
  })

  const hrYbw = await createStaff({
    email: 'hrybw@uitest.unihr.local',
    name: 'UI Institute HR',
    role: 'HR',
    empCode: 'UI-HR-YBW-001',
    companyId: ybw.id,
    scopeCompanies: [ybw.id],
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
    companyId: lke.id,
    managerId: manager.employee.id,
  })

  // Past-month attendance set (October 2026):
  // All LQS/LKE staff present for all 31 days EXCEPT emp1 on 29-30 Oct 2026 so ONLY 2 exceptions appear.
  const attRows = []
  const lqsFullStaff = [companyAdmin.employee.id, manager.employee.id, hr.employee.id]
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(2026, 9, d, 0, 0, 0, 0))
    const status = dt.getUTCDay() === 0 ? 'WEEKOFF' : 'PRESENT'
    for (const eid of lqsFullStaff) {
      attRows.push({ employeeId: eid, companyId: lqs.id, date: dt, status, isLop: false, source: 'MANUAL' })
    }
    if (d !== 29 && d !== 30) {
      attRows.push({ employeeId: emp1.employee.id, companyId: lqs.id, date: dt, status, isLop: false, source: 'MANUAL' })
    }
    attRows.push({ employeeId: emp2.employee.id, companyId: lke.id, date: dt, status, isLop: false, source: 'MANUAL' })
  }
  await prisma.attendance.createMany({ data: attRows })

  // Prior PAID run (August 2026, LQS) with PayrollLine for emp1 so PAID payslip visibility & dashboard check work immediately
  const augRunLqs = await prisma.payrollRun.create({
    data: {
      companyId: lqs.id,
      month: 8,
      year: 2026,
      status: 'PAID',
      totalGross: new Prisma.Decimal('40000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('40000.00'),
      processedAt: new Date('2026-09-01T09:00:00.000Z'),
      paidAt: new Date('2026-09-01T10:00:00.000Z'),
    },
  })

  await prisma.payrollLine.create({
    data: {
      runId: augRunLqs.id,
      employeeId: emp1.employee.id,
      gross: new Prisma.Decimal('40000.00'),
      deductions: new Prisma.Decimal('0.00'),
      statutory: new Prisma.Decimal('0.00'),
      tds: new Prisma.Decimal('0.00'),
      net: new Prisma.Decimal('40000.00'),
      daysPaid: new Prisma.Decimal('31.00'),
      lopDays: new Prisma.Decimal('0.00'),
      componentBreakdown: JSON.stringify({
        earnings: [
          { name: 'BASIC', amount: '24000.00' },
          { name: 'HRA', amount: '16000.00' },
        ],
        deductions: [],
      }),
    },
  })

  // Locked-month (September 2026 PROCESSED runs + lines for U8) + one PENDING LatePunchQueue row
  const septRunLqs = await prisma.payrollRun.create({
    data: {
      companyId: lqs.id,
      month: 9,
      year: 2026,
      status: 'PROCESSED',
      totalGross: new Prisma.Decimal('40000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('40000.00'),
      processedAt: new Date('2026-10-01T10:00:00.000Z'),
    },
  })

  await prisma.payrollLine.create({
    data: {
      runId: septRunLqs.id,
      employeeId: emp1.employee.id,
      gross: new Prisma.Decimal('40000.00'),
      deductions: new Prisma.Decimal('0.00'),
      statutory: new Prisma.Decimal('0.00'),
      tds: new Prisma.Decimal('0.00'),
      net: new Prisma.Decimal('40000.00'),
      daysPaid: new Prisma.Decimal('30.00'),
      lopDays: new Prisma.Decimal('0.00'),
      componentBreakdown: JSON.stringify({
        earnings: [
          { name: 'BASIC', amount: '24000.00' },
          { name: 'HRA', amount: '16000.00' },
        ],
        deductions: [],
      }),
    },
  })

  const septRunLke = await prisma.payrollRun.create({
    data: {
      companyId: lke.id,
      month: 9,
      year: 2026,
      status: 'PROCESSED',
      totalGross: new Prisma.Decimal('40000.00'),
      totalDeductions: new Prisma.Decimal('0.00'),
      totalStatutory: new Prisma.Decimal('0.00'),
      totalNet: new Prisma.Decimal('40000.00'),
      processedAt: new Date('2026-10-01T10:00:00.000Z'),
    },
  })

  await prisma.payrollLine.create({
    data: {
      runId: septRunLke.id,
      employeeId: emp2.employee.id,
      gross: new Prisma.Decimal('40000.00'),
      deductions: new Prisma.Decimal('0.00'),
      statutory: new Prisma.Decimal('0.00'),
      tds: new Prisma.Decimal('0.00'),
      net: new Prisma.Decimal('40000.00'),
      daysPaid: new Prisma.Decimal('30.00'),
      lopDays: new Prisma.Decimal('0.00'),
      componentBreakdown: JSON.stringify({
        earnings: [
          { name: 'BASIC', amount: '24000.00' },
          { name: 'HRA', amount: '16000.00' },
        ],
        deductions: [],
      }),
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

  // Institute data for YBW (Step 1.4 & U7)
  const instCourse = await prisma.course.create({
    data: {
      companyId: ybw.id,
      name: 'Full Stack UI Test Bootcamp',
      code: 'UI-FSB-101',
      durationWeeks: 12,
      fee: new Prisma.Decimal('25000.00'),
    },
  })

  const instBatch = await prisma.batch.create({
    data: {
      companyId: ybw.id,
      courseId: instCourse.id,
      name: 'UI-Batch-2026-A',
      startDate: new Date('2026-08-01T00:00:00.000Z'),
      capacity: 30,
      status: 'ONGOING',
    },
  })

  const instStudent = await prisma.student.create({
    data: {
      companyId: ybw.id,
      code: 'UI-STU-001',
      name: 'UI Institute Student',
      email: 'student1@uitest.unihr.local',
      qualification: 'B.Tech',
      status: 'ENROLLED',
    },
  })

  await prisma.studentEnrollment.create({
    data: {
      companyId: ybw.id,
      studentId: instStudent.id,
      batchId: instBatch.id,
      status: 'ACTIVE',
    },
  })

  await prisma.feePayment.create({
    data: {
      companyId: ybw.id,
      studentId: instStudent.id,
      amount: new Prisma.Decimal('15000.00'),
      method: 'UPI',
      invoiceNo: 'INV-UI-2026-0001',
      note: 'Initial UI test fee installment',
      paidAt: new Date('2026-08-05T10:00:00.000Z'),
      receivedById: hrYbw.user.id,
    },
  })

  console.log('| Role | Login Email | Password |')
  console.log('| --- | --- | --- |')
  console.log(`| SUPER_ADMIN | ${superAdmin.user.email} | ${rawPassword} |`)
  console.log(`| COMPANY_ADMIN | ${companyAdmin.user.email} | ${rawPassword} |`)
  console.log(`| COMPANY_ADMIN | ${manager.user.email} | ${rawPassword} |`)
  console.log(`| HR | ${hr.user.email} | ${rawPassword} |`)
  console.log(`| HR (INSTITUTE) | ${hrYbw.user.email} | ${rawPassword} |`)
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
