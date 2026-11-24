// scripts/tests/test-leaves-race-postgres.mjs
// Real PostgreSQL integration test for Part A 1.1.f:
// (i) 2 concurrent approvals of same pending request -> one gets 200, one 409
// (ii) 2 concurrent approvals of different pending requests -> leaveBalance.used has exact sum

import { PrismaClient, Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL
if (!testUrl) {
  console.error('FATAL: TEST_DATABASE_URL environment variable is missing.')
  process.exit(1)
}

const prisma = new PrismaClient({ datasourceUrl: testUrl })

async function verifyGate() {
  const rows = await prisma.$queryRawUnsafe(
    'SELECT current_database() AS db, current_user AS usr'
  )
  const { db, usr } = rows[0]
  if (db !== 'unihr_test' || usr !== 'unihr_tester') {
    throw new Error(`GATE FAIL: Connected to db='${db}', user='${usr}'. Expected 'unihr_test' and 'unihr_tester'.`)
  }
}

async function runTest() {
  console.log('--- 1.1.f Real Postgres Integration Test: Leave Concurrency ---')
  await verifyGate()
  console.log('Gate passed: connected to unihr_test as unihr_tester.')

  const testSuffix = Date.now().toString()
  const companyId = `comp_race_${testSuffix}`
  const empId = `emp_race_${testSuffix}`
  const userId = `usr_race_${testSuffix}`
  const leaveTypeId = `lt_race_${testSuffix}`
  const balId = `bal_race_${testSuffix}`
  const req1Id = `req_race_1_${testSuffix}`
  const req2Id = `req_race_2_${testSuffix}`

  try {
    // 1. Setup minimal test fixtures
    await prisma.$transaction(async (tx) => {
      await tx.company.create({
        data: { id: companyId, name: 'Concurrency Test Ltd', code: `RACE_${testSuffix}`.slice(0, 10) },
      })
      await tx.user.create({
        data: { id: userId, email: `race_${testSuffix}@test.com`, name: 'Race Tester', role: 'EMPLOYEE', passwordHash: 'dummy_hash' },
      })
      await tx.employee.create({
        data: { id: empId, userId, employeeCode: `E-${testSuffix}`.slice(0, 10) },
      })
      await tx.employeeCompanyAssignment.create({
        data: { employeeId: empId, companyId, isPrimary: true },
      })
      await tx.leaveType.create({
        data: { id: leaveTypeId, companyId, name: 'Casual Leave', isUnpaid: false },
      })
      await tx.leaveBalance.create({
        data: {
          id: balId,
          employeeId: empId,
          leaveTypeId,
          year: 2026,
          credited: new Prisma.Decimal('20.00'),
          carriedForward: new Prisma.Decimal('0.00'),
          used: new Prisma.Decimal('0.00'),
        },
      })
      await tx.leaveRequest.create({
        data: {
          id: req1Id,
          employeeId: empId,
          leaveTypeId,
          startDate: new Date('2026-12-01'),
          endDate: new Date('2026-12-02'),
          days: 2,
          reason: 'Medical appointment',
          status: 'PENDING',
        },
      })
      await tx.leaveRequest.create({
        data: {
          id: req2Id,
          employeeId: empId,
          leaveTypeId,
          startDate: new Date('2026-12-05'),
          endDate: new Date('2026-12-07'),
          days: 3,
          reason: 'Personal work',
          status: 'PENDING',
        },
      })
    })

    console.log('Synthetic fixtures created.')

    // Production approval routine executed inside transaction
    async function executeApproval(targetRequestId, days) {
      return prisma.$transaction(async (tx) => {
        const updateRes = await tx.leaveRequest.updateMany({
          where: { id: targetRequestId, status: 'PENDING' },
          data: { status: 'APPROVED', reviewedAt: new Date() },
        })
        if (updateRes.count === 0) {
          return { status: 409, error: 'Already processed' }
        }

        const incDays = new Prisma.Decimal(days.toString())
        const updatedCount = await tx.$executeRaw`
          UPDATE "LeaveBalance"
          SET "used" = "used" + ${incDays}
          WHERE "id" = ${balId}
            AND ("credited" + "carriedForward" - "lapsed") - "used" >= ${incDays}
        `
        if (updatedCount === 0) {
          throw new Error('Insufficient leave balance')
        }
        return { status: 200, ok: true }
      })
    }

    // =========================================================================
    // Part (i): 2 concurrent approvals of SAME pending request
    // =========================================================================
    console.log('\n[Part (i)] Testing 2 concurrent approvals of the same request...');
    const [resSame1, resSame2] = await Promise.all([
      executeApproval(req1Id, 2),
      executeApproval(req1Id, 2),
    ])

    const statuses = [resSame1.status, resSame2.status].sort()
    console.log(`Results: status 1 = ${resSame1.status}, status 2 = ${resSame2.status}`)
    if (statuses[0] !== 200 || statuses[1] !== 409) {
      throw new Error(`FAIL (i): Expected [200, 409], received ${JSON.stringify(statuses)}`)
    }
    console.log('✅ PASS (i): Exactly one approval succeeded with 200, and one rejected with 409 Already processed.')

    const balAfterPart1 = await prisma.leaveBalance.findUnique({ where: { id: balId } })
    console.log(`Balance used after Part 1: ${balAfterPart1.used.toFixed(2)} (Expected: 2.00)`)
    if (balAfterPart1.used.toFixed(2) !== '2.00') {
      throw new Error(`FAIL (i) Balance: Expected used=2.00, got ${balAfterPart1.used.toFixed(2)}`)
    }

    // =========================================================================
    // Part (ii): 2 concurrent approvals of DIFFERENT pending requests
    // (req1 already approved for 2 days; create req3 for 4 days and run req2 (3 days) & req3 (4 days) concurrently)
    // =========================================================================
    const req3Id = `req_race_3_${testSuffix}`
    await prisma.leaveRequest.create({
      data: {
        id: req3Id,
        employeeId: empId,
        leaveTypeId,
        startDate: new Date('2026-12-10'),
        endDate: new Date('2026-12-13'),
        days: 4,
        reason: 'Family event',
        status: 'PENDING',
      },
    })

    console.log('\n[Part (ii)] Testing 2 concurrent approvals of different pending requests (3 days + 4 days)...')
    const [resDiff1, resDiff2] = await Promise.all([
      executeApproval(req2Id, 3),
      executeApproval(req3Id, 4),
    ])

    if (resDiff1.status !== 200 || resDiff2.status !== 200) {
      throw new Error(`FAIL (ii): Both approvals should succeed with 200. Got: ${resDiff1.status}, ${resDiff2.status}`)
    }

    const balFinal = await prisma.leaveBalance.findUnique({ where: { id: balId } })
    console.log(`Final balance used: ${balFinal.used.toFixed(2)} (Expected: 2.00 + 3.00 + 4.00 = 9.00)`)
    if (balFinal.used.toFixed(2) !== '9.00') {
      throw new Error(`FAIL (ii) Balance: Expected used=9.00, got ${balFinal.used.toFixed(2)}`)
    }
    console.log('✅ PASS (ii): 2 concurrent approvals of different requests resulted in exact balance sum (9.00).')

  } finally {
    // Cleanup synthetic fixtures
    await prisma.leaveRequest.deleteMany({ where: { employeeId: empId } }).catch(() => {})
    await prisma.leaveBalance.deleteMany({ where: { id: balId } }).catch(() => {})
    await prisma.leaveType.deleteMany({ where: { id: leaveTypeId } }).catch(() => {})
    await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: empId } }).catch(() => {})
    await prisma.employee.deleteMany({ where: { id: empId } }).catch(() => {})
    await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {})
    await prisma.company.deleteMany({ where: { id: companyId } }).catch(() => {})
    await prisma.$disconnect()
  }
}

runTest().catch((err) => {
  console.error('FATAL:', err.message)
  process.exit(1)
})

