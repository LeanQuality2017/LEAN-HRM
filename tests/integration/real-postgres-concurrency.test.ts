import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PrismaClient, Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}

const prisma = new PrismaClient({
  datasources: { db: { url: testUrl } },
})

describe('V2 Real-Postgres Integration Tests (unihr-test-db)', () => {
  const suffix = Date.now().toString()
  const companyId = `comp_int_${suffix}`
  const userId = `usr_int_${suffix}`
  const empId = `emp_int_${suffix}`
  const leaveTypeId = `lt_int_${suffix}`
  const balId = `bal_int_${suffix}`

  beforeAll(async () => {
    // Verify database gate: must be unihr_test as unihr_tester
    const rows: any = await prisma.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )
    const { db, usr } = rows[0]
    expect(db).toBe('unihr_test')
    expect(usr).toBe('unihr_tester')

    // Create synthetic tenant fixtures
    await prisma.company.create({
      data: {
        id: companyId,
        name: 'Integration Test Corp',
        code: `INT_${suffix}`.slice(0, 10),
      },
    })

    await prisma.user.create({
      data: {
        id: userId,
        email: `tester_${suffix}@unihr.test`,
        name: 'Integration Tester',
        role: 'EMPLOYEE',
        passwordHash: 'dummy_scrypt_hash',
      },
    })

    await prisma.employee.create({
      data: {
        id: empId,
        userId,
        employeeCode: `E_${suffix}`.slice(0, 10),
      },
    })

    await prisma.employeeCompanyAssignment.create({
      data: {
        employeeId: empId,
        companyId,
        isPrimary: true,
      },
    })

    await prisma.leaveType.create({
      data: {
        id: leaveTypeId,
        companyId,
        name: 'Casual Leave',
        isUnpaid: false,
      },
    })

    await prisma.leaveBalance.create({
      data: {
        id: balId,
        employeeId: empId,
        leaveTypeId,
        year: 2026,
        credited: new Prisma.Decimal('20.00'),
        carriedForward: new Prisma.Decimal('0.00'),
        lapsed: new Prisma.Decimal('0.00'),
        used: new Prisma.Decimal('0.00'),
      },
    })
  })

  afterAll(async () => {
    try {
      await prisma.payrollRun.deleteMany({ where: { companyId } })
      await prisma.leaveRequest.deleteMany({ where: { employeeId: empId } })
      await prisma.leaveBalance.deleteMany({ where: { employeeId: empId } })
      await prisma.leaveType.deleteMany({ where: { companyId } })
      await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: empId } })
      await prisma.employee.deleteMany({ where: { id: empId } })
      await prisma.user.deleteMany({ where: { id: userId } })
      await prisma.company.deleteMany({ where: { id: companyId } })
    } finally {
      await prisma.$disconnect()
    }
  })

  // Production approval helper reproducing atomic conditional update + atomic balance increment
  async function executeApproval(targetRequestId: string, days: number) {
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

  // V2.a: Same leave request approved twice concurrently -> one 200, one 409
  it('V2.a: Same leave request approved twice concurrently -> one 200, one 409', async () => {
    const req1Id = `req1_${suffix}`
    await prisma.leaveRequest.create({
      data: {
        id: req1Id,
        employeeId: empId,
        leaveTypeId,
        startDate: new Date('2026-12-01'),
        endDate: new Date('2026-12-02'),
        deductibleDays: 2,
        reason: 'Medical checkup',
        status: 'PENDING',
      },
    })

    const [res1, res2] = await Promise.all([
      executeApproval(req1Id, 2),
      executeApproval(req1Id, 2),
    ])

    const statuses = [res1.status, res2.status].sort((a, b) => a - b)
    expect(statuses).toEqual([200, 409])

    const bal = await prisma.leaveBalance.findUnique({ where: { id: balId } })
    expect(bal?.used.toString()).toBe('2')
  })

  // V2.b: Two different PENDING requests, same employee+leaveType, approved concurrently
  // -> leaveBalance.used = exact sum, and sufficiency check works
  it('V2.b: Two different PENDING requests approved concurrently -> leaveBalance.used = exact sum, sufficiency check works', async () => {
    const req2Id = `req2_${suffix}`
    const req3Id = `req3_${suffix}`

    await prisma.leaveRequest.create({
      data: {
        id: req2Id,
        employeeId: empId,
        leaveTypeId,
        startDate: new Date('2026-12-05'),
        endDate: new Date('2026-12-07'),
        deductibleDays: 3,
        reason: 'Personal work',
        status: 'PENDING',
      },
    })

    await prisma.leaveRequest.create({
      data: {
        id: req3Id,
        employeeId: empId,
        leaveTypeId,
        startDate: new Date('2026-12-10'),
        endDate: new Date('2026-12-13'),
        deductibleDays: 4,
        reason: 'Family visit',
        status: 'PENDING',
      },
    })

    // Both requests approved concurrently
    const [resA, resB] = await Promise.all([
      executeApproval(req2Id, 3),
      executeApproval(req3Id, 4),
    ])

    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    // Current balance should be 2.00 (from V2.a) + 3.00 + 4.00 = 9.00
    const bal = await prisma.leaveBalance.findUnique({ where: { id: balId } })
    expect(bal?.used.toString()).toBe('9')

    // Test sufficiency check: Available is credited(20) - used(9) = 11.
    // A request for 12 days should fail the atomic balance sufficiency condition.
    const reqExceedId = `req_exceed_${suffix}`
    await prisma.leaveRequest.create({
      data: {
        id: reqExceedId,
        employeeId: empId,
        leaveTypeId,
        startDate: new Date('2026-12-15'),
        endDate: new Date('2026-12-28'),
        deductibleDays: 12,
        reason: 'Long trip',
        status: 'PENDING',
      },
    })

    await expect(executeApproval(reqExceedId, 12)).rejects.toThrow('Insufficient leave balance')

    // Balance must remain unchanged at 9
    const balAfterExceed = await prisma.leaveBalance.findUnique({ where: { id: balId } })
    expect(balAfterExceed?.used.toString()).toBe('9')
  })

  // V2.c: Exercise the raw SQL (increment + GREATEST decrement) directly; confirm table/column names and Decimal params work
  it('V2.c: Exercise raw SQL (increment + GREATEST decrement) directly on PostgreSQL', async () => {
    // 1. Raw increment
    const incAmount = new Prisma.Decimal('5.50')
    const incResult = await prisma.$executeRaw`
      UPDATE "LeaveBalance"
      SET "used" = "used" + ${incAmount}
      WHERE "id" = ${balId}
        AND ("credited" + "carriedForward" - "lapsed") - "used" >= ${incAmount}
    `
    expect(incResult).toBe(1)

    const balAfterInc = await prisma.leaveBalance.findUnique({ where: { id: balId } })
    // Previous used was 9 + 5.50 = 14.50
    expect(balAfterInc?.used.toString()).toBe('14.5')

    // 2. Raw decrement using GREATEST
    const decAmount = new Prisma.Decimal('4.25')
    const decResult = await prisma.$executeRaw`
      UPDATE "LeaveBalance"
      SET "used" = GREATEST("used" - ${decAmount}, 0)
      WHERE "id" = ${balId}
    `
    expect(decResult).toBe(1)

    const balAfterDec = await prisma.leaveBalance.findUnique({ where: { id: balId } })
    // 14.50 - 4.25 = 10.25
    expect(balAfterDec?.used.toString()).toBe('10.25')

    // 3. Raw decrement exceeding used -> floors at 0 via GREATEST
    const hugeDecAmount = new Prisma.Decimal('999.00')
    const floorResult = await prisma.$executeRaw`
      UPDATE "LeaveBalance"
      SET "used" = GREATEST("used" - ${hugeDecAmount}, 0)
      WHERE "id" = ${balId}
    `
    expect(floorResult).toBe(1)

    const balAfterFloor = await prisma.leaveBalance.findUnique({ where: { id: balId } })
    expect(balAfterFloor?.used.toString()).toBe('0')
  })

  // V2.d: Create two payroll runs for same company/month -> idempotent / unique
  it('V2.d: Create two payroll runs for same company/month -> unique constraint enforced', async () => {
    const month = 11
    const year = 2026

    // First payroll run succeeds
    const run1 = await prisma.payrollRun.create({
      data: {
        companyId,
        month,
        year,
        status: 'DRAFT',
        totalGross: new Prisma.Decimal('0.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('0.00'),
      },
    })
    expect(run1.id).toBeDefined()

    // Second payroll run creation with duplicate (companyId, month, year) throws P2002
    await expect(
      prisma.payrollRun.create({
        data: {
          companyId,
          month,
          year,
          status: 'DRAFT',
          totalGross: new Prisma.Decimal('0.00'),
          totalDeductions: new Prisma.Decimal('0.00'),
          totalStatutory: new Prisma.Decimal('0.00'),
          totalNet: new Prisma.Decimal('0.00'),
        },
      })
    ).rejects.toThrowError(Prisma.PrismaClientKnownRequestError)

    // Verify error code is P2002 (Unique constraint failed)
    try {
      await prisma.payrollRun.create({
        data: {
          companyId,
          month,
          year,
          status: 'DRAFT',
          totalGross: new Prisma.Decimal('0.00'),
          totalDeductions: new Prisma.Decimal('0.00'),
          totalStatutory: new Prisma.Decimal('0.00'),
          totalNet: new Prisma.Decimal('0.00'),
        },
      })
    } catch (err: any) {
      expect(err.code).toBe('P2002')
    }

    // Idempotency pattern check: querying existing run returns the same run1
    const existing = await prisma.payrollRun.findUnique({
      where: {
        companyId_month_year: {
          companyId,
          month,
          year,
        },
      },
    })
    expect(existing?.id).toBe(run1.id)
  })
})
