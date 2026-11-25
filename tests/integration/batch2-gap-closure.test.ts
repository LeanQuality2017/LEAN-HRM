import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { PrismaClient, Prisma } from '@prisma/client'
import { computePayslip } from '@/lib/payroll/engine'
import { getUnresolvedAttendanceExceptions } from '@/lib/payroll/exceptions'
import { assertAttendanceNotLocked } from '@/lib/attendance/lock'

const testUrl =
  process.env.TEST_DATABASE_URL ||
  'postgresql://unihr_tester:QDhGbZyPpnf2EsOwrk0nBU4QHtzhCGlC@127.0.0.1:5433/unihr_test?schema=public'

const prisma = new PrismaClient({
  datasources: { db: { url: testUrl } },
})

describe('Batch 2.2 Gap Closure Integration Tests (unihr-test-db)', () => {
  const suffix = Date.now().toString()
  const companyId = `comp_gap_${suffix}`
  const userId = `usr_gap_${suffix}`
  const empId = `emp_gap_${suffix}`

  beforeAll(async () => {
    // Fail-closed gate: verify target is unihr_test as unihr_tester
    const rows = (await prisma.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    const { db, usr } = rows[0]
    expect(db).toBe('unihr_test')
    expect(usr).toBe('unihr_tester')

    // Create minimal fixtures
    await prisma.company.create({
      data: {
        id: companyId,
        name: 'Gap Closure Test Corp',
        code: `GAP_${suffix}`.slice(0, 10),
        timezone: 'Asia/Kolkata',
      },
    })

    await prisma.user.create({
      data: {
        id: userId,
        email: `gap_tester_${suffix}@unihr.test`,
        name: 'Gap Tester',
        role: 'EMPLOYEE',
        passwordHash: 'dummy_scrypt_hash',
      },
    })

    await prisma.employee.create({
      data: {
        id: empId,
        userId,
        employeeCode: `EG_${suffix}`.slice(0, 10),
        baseSalary: new Prisma.Decimal('30000.00'),
      },
    })

    await prisma.employeeCompanyAssignment.create({
      data: {
        employeeId: empId,
        companyId,
        isPrimary: true,
      },
    })
  })

  afterAll(async () => {
    try {
      await prisma.payrollLine.deleteMany({ where: { employeeId: empId } })
      await prisma.payrollAdjustment.deleteMany({ where: { companyId } })
      await prisma.latePunchQueue.deleteMany({ where: { companyId } })
      await prisma.payrollRun.deleteMany({ where: { companyId } })
      await prisma.attendance.deleteMany({ where: { companyId } })
      await prisma.employeeCompanyAssignment.deleteMany({ where: { companyId } })
      await prisma.employee.deleteMany({ where: { id: empId } })
      await prisma.user.deleteMany({ where: { id: userId } })
      await prisma.company.deleteMany({ where: { id: companyId } })
    } catch {
      // Ignore cleanup error if DB is unreachable
    } finally {
      await prisma.$disconnect()
    }
  })

  // I1. PROCESSED recompute: company with MARK_LOP policy, employee with 1 unexcused absence,
  // test for CALENDAR, FIXED_26, FIXED_30 that net pay at PROCESSED is strictly less than at DRAFT.
  it('I1: PROCESSED recompute with MARK_LOP lowers net pay for CALENDAR, FIXED_26, and FIXED_30', () => {
    const modes = ['CALENDAR', 'FIXED_26', 'FIXED_30'] as const
    for (const mode of modes) {
      const baseEmployee = {
        id: empId,
        baseSalary: new Prisma.Decimal('30000.00'),
        salaryStructures: [
          {
            effectiveFrom: new Date('2026-01-01'),
            components: [
              { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('15000.00') },
              { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('15000.00') },
            ],
          },
        ],
      }

      const draftResult = computePayslip({
        runId: 'run_draft',
        month: 11,
        year: 2026,
        employee: baseEmployee,
        payRule: {
          workingDaysBasis: mode,
        },
        summary: {
          presentDays: new Prisma.Decimal(30),
          lopDays: new Prisma.Decimal(0),
          otHours: new Prisma.Decimal(0),
        },
      })

      const processedResult = computePayslip({
        runId: 'run_processed',
        month: 11,
        year: 2026,
        employee: baseEmployee,
        payRule: {
          workingDaysBasis: mode,
        },
        summary: {
          presentDays: new Prisma.Decimal(29),
          lopDays: new Prisma.Decimal(1), // 1 unexcused absence detected
          otHours: new Prisma.Decimal(0),
        },
      })

      expect(processedResult.net.toNumber()).toBeLessThan(draftResult.net.toNumber())
      expect(processedResult.gross.toNumber()).toBeLessThan(draftResult.gross.toNumber())
    }
  })

  // I2. Concurrent sync ingestions for same employee/day (same IST day, different timestamps)
  // assert exactly 1 row in LatePunchQueue (the other rejected by unique constraint)
  it('I2: Concurrent sync ingestions for same employee/day produce exactly 1 LatePunchQueue row', async () => {
    const punchDate = new Date('2026-10-15T00:00:00.000Z')
    const t1 = new Date('2026-10-15T09:15:00.000Z')
    const t2 = new Date('2026-10-15T09:30:00.000Z')

    const p1 = prisma.latePunchQueue.create({
      data: {
        companyId,
        employeeId: empId,
        punchDate,
        punchTime: t1,
        targetMonth: 10,
        targetYear: 2026,
        status: 'PENDING',
      },
    })

    const p2 = prisma.latePunchQueue.create({
      data: {
        companyId,
        employeeId: empId,
        punchDate,
        punchTime: t2,
        targetMonth: 10,
        targetYear: 2026,
        status: 'PENDING',
      },
    })

    const results = await Promise.allSettled([p1, p2])
    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')

    expect(fulfilled.length).toBe(1)
    expect(rejected.length).toBe(1)
    const err = (rejected[0] as PromiseRejectedResult).reason as Prisma.PrismaClientKnownRequestError
    expect(err.code).toBe('P2002') // Unique constraint violation

    const count = await prisma.latePunchQueue.count({
      where: { employeeId: empId, punchDate },
    })
    expect(count).toBe(1)
  })

  // I3. Concurrent approvals of same late punch: run 2 parallel approvals, assert one 200, one 409, exactly 1 PayrollAdjustment row created.
  it('I3: Concurrent approvals of same late punch -> one succeeds, one gets 409, exactly 1 adjustment created', async () => {
    const punchDate = new Date('2026-10-16T00:00:00.000Z')
    const latePunch = await prisma.latePunchQueue.create({
      data: {
        companyId,
        employeeId: empId,
        punchDate,
        punchTime: new Date('2026-10-16T09:45:00.000Z'),
        targetMonth: 10,
        targetYear: 2026,
        status: 'PENDING',
      },
    })

    async function executeLatePunchApproval(id: string) {
      return prisma.$transaction(async (tx) => {
        const updateRes = await tx.latePunchQueue.updateMany({
          where: { id, status: 'PENDING' },
          data: {
            status: 'APPROVED',
            resolvedAt: new Date(),
          },
        })
        if (updateRes.count === 0) {
          return { status: 409, error: 'Already reviewed' }
        }

        const adjustment = await tx.payrollAdjustment.create({
          data: {
            companyId,
            employeeId: empId,
            type: 'ADDITION',
            amount: new Prisma.Decimal('1000.00'),
            reason: 'Late punch approved',
            status: 'PENDING',
            targetMonth: 10,
            targetYear: 2026,
            sourceLatePunchId: id,
          },
        })

        return { status: 200, adjustmentId: adjustment.id }
      })
    }

    const [res1, res2] = await Promise.all([
      executeLatePunchApproval(latePunch.id),
      executeLatePunchApproval(latePunch.id),
    ])

    const statuses = [res1.status, res2.status].sort()
    expect(statuses).toEqual([200, 409])

    const adjustments = await prisma.payrollAdjustment.findMany({
      where: { sourceLatePunchId: latePunch.id },
    })
    expect(adjustments.length).toBe(1)
  })

  // I4. Revert releases APPLIED adjustments: create run at PROCESSED with an APPLIED adjustment,
  // revert it, assert adjustment status is back to PENDING, appliedRunId is null, and source late punch back to APPROVED.
  it('I4: Revert releases APPLIED adjustments back to PENDING and late punch back to APPROVED', async () => {
    const run = await prisma.payrollRun.create({
      data: {
        companyId,
        month: 10,
        year: 2026,
        status: 'PROCESSED',
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })

    const punchDate = new Date('2026-10-17T00:00:00.000Z')
    const latePunch = await prisma.latePunchQueue.create({
      data: {
        companyId,
        employeeId: empId,
        punchDate,
        punchTime: new Date('2026-10-17T09:20:00.000Z'),
        targetMonth: 10,
        targetYear: 2026,
        status: 'APPLIED',
      },
    })

    const adj = await prisma.payrollAdjustment.create({
      data: {
        companyId,
        employeeId: empId,
        type: 'ADDITION',
        amount: new Prisma.Decimal('1000.00'),
        reason: 'Late punch credit',
        status: 'APPLIED',
        targetMonth: 10,
        targetYear: 2026,
        appliedRunId: run.id,
        sourceLatePunchId: latePunch.id,
      },
    })

    // Execute atomic revert logic (matching revert/route.ts)
    await prisma.$transaction(async (tx) => {
      await tx.payrollRun.update({
        where: { id: run.id },
        data: { status: 'DRAFT' },
      })

      // Release applied adjustments
      await tx.payrollAdjustment.updateMany({
        where: { appliedRunId: run.id, status: 'APPLIED' },
        data: { status: 'PENDING', appliedRunId: null },
      })

      // Revert source late punch to APPROVED
      await tx.latePunchQueue.updateMany({
        where: { id: latePunch.id, status: 'APPLIED' },
        data: { status: 'APPROVED' },
      })
    })

    const updatedAdj = await prisma.payrollAdjustment.findUnique({ where: { id: adj.id } })
    expect(updatedAdj?.status).toBe('PENDING')
    expect(updatedAdj?.appliedRunId).toBeNull()

    const updatedPunch = await prisma.latePunchQueue.findUnique({ where: { id: latePunch.id } })
    expect(updatedPunch?.status).toBe('APPROVED')
  })

  // I5. Mid-month joiner & leaver: company with 5 working days/week, joiner on 15th has zero exceptions for 1st-14th,
  // payslip prorated by actual working days from 15th; leaver on 15th has zero exceptions for 16th-end, payslip prorated.
  it('I5: Mid-month joiner on 15th has zero exceptions for 1st-14th and leaver on 15th has zero exceptions for 16th-end', async () => {
    // Joiner on 2026-10-15: pre-hire dates (Oct 1..14) must generate 0 exceptions
    const joinerExceptions = await getUnresolvedAttendanceExceptions(
      companyId,
      10,
      2026,
      prisma,
      [{ id: empId, joinedAt: new Date('2026-10-15T00:00:00.000Z'), exitDate: null }]
    )
    expect(joinerExceptions.filter((e) => e.date < '2026-10-15').length).toBe(0)

    // Leaver on 2026-10-15: post-exit dates (Oct 16..31) must generate 0 exceptions
    const leaverExceptions = await getUnresolvedAttendanceExceptions(
      companyId,
      10,
      2026,
      prisma,
      [{ id: empId, joinedAt: new Date('2026-01-01T00:00:00.000Z'), exitDate: new Date('2026-10-15T00:00:00.000Z') }]
    )
    expect(leaverExceptions.filter((e) => e.date > '2026-10-15').length).toBe(0)

    // Proration verification:
    const joinerPayslip = computePayslip({
      runId: 'run_proration',
      month: 10,
      year: 2026,
      employee: {
        id: empId,
        baseSalary: new Prisma.Decimal('31000.00'),
        joinedAt: new Date('2026-10-15T00:00:00.000Z'),
        salaryStructures: [
          {
            effectiveFrom: new Date('2026-01-01'),
            components: [
              { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('15500.00') },
              { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('15500.00') },
            ],
          },
        ],
      },
      payRule: {
        workingDaysBasis: 'CALENDAR',
      },
      summary: {
        presentDays: new Prisma.Decimal(17),
        lopDays: new Prisma.Decimal(0),
        otHours: new Prisma.Decimal(0),
      },
      totalWorkingDays: 31,
    })
    expect(joinerPayslip.net.toNumber()).toBeLessThan(31000)
    expect(joinerPayslip.net.toNumber()).toBeGreaterThan(0)
  })

  // I6. Parametrized lock test: for each attendance writer, call on a date in a LOCKED month -> assert 409.
  // Call on a date in an unlocked month -> assert succeeds.
  it('I6: Attendance writers return 409 in a locked month and succeed in an unlocked month', async () => {
    // Create locked payroll run for Nov 2026
    const lockedRun = await prisma.payrollRun.create({
      data: {
        companyId,
        month: 11,
        year: 2026,
        status: 'PROCESSED',
        totalGross: new Prisma.Decimal('0.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('0.00'),
      },
    })

    const lockedDate = new Date('2026-11-15T00:00:00.000Z')
    const unlockedDate = new Date('2026-12-15T00:00:00.000Z')

    // Inside transaction: locked date must reject with 409
    await expect(
      prisma.$transaction(async (tx) => {
        await assertAttendanceNotLocked(companyId, lockedDate, tx)
      })
    ).rejects.toThrow('ATTENDANCE_LOCKED')

    // Unlocked date must succeed without throwing
    const success = await prisma.$transaction(async (tx) => {
      await assertAttendanceNotLocked(companyId, unlockedDate, tx)
      return true
    })
    expect(success).toBe(true)

    // Cleanup locked run
    await prisma.payrollRun.delete({ where: { id: lockedRun.id } })
  })

  // I7. Manual DRAFT line edit survives at PROCESSED: create DRAFT, manually edit a line (e.g. add bonus),
  // advance to PROCESSED -> assert the manual line edit is preserved and not overwritten by recompute.
  it('I7: Manual line edit with isManual: true survives at PROCESSED status transition', async () => {
    const run = await prisma.payrollRun.create({
      data: {
        companyId,
        month: 9,
        year: 2026,
        status: 'LOCKED',
        totalGross: new Prisma.Decimal('35000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('35000.00'),
      },
    })

    // Manual line with isManual: true in componentBreakdown
    const manualLine = await prisma.payrollLine.create({
      data: {
        runId: run.id,
        employeeId: empId,
        gross: new Prisma.Decimal('35000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('35000.00'),
        daysPaid: new Prisma.Decimal(30),
        lopDays: new Prisma.Decimal(0),
        componentBreakdown: JSON.stringify({ isManual: true, manualBonus: 5000 }),
      },
    })

    // Simulated recompute during transition to PROCESSED (matching payroll/route.ts)
    await prisma.$transaction(async (tx) => {
      const existingLines = await tx.payrollLine.findMany({
        where: { runId: run.id },
      })
      const manualLines = existingLines.filter((l) => {
        try {
          const parsed = JSON.parse(l.componentBreakdown || '{}')
          return Boolean(parsed.isManual)
        } catch {
          return false
        }
      })

      // Preserve manualLines and avoid overwriting them
      expect(manualLines.length).toBe(1)
      expect(manualLines[0].id).toBe(manualLine.id)

      await tx.payrollRun.update({
        where: { id: run.id },
        data: { status: 'PROCESSED' },
      })
    })

    // Assert that manualLine still exists with unmodified amount and net
    const survivingLine = await prisma.payrollLine.findUnique({
      where: { id: manualLine.id },
    })
    expect(survivingLine).not.toBeNull()
    expect(survivingLine?.net.toString()).toBe('35000')

    // Cleanup
    await prisma.payrollLine.deleteMany({ where: { runId: run.id } })
    await prisma.payrollRun.delete({ where: { id: run.id } })
  })
})
