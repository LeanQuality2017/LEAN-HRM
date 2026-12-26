import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma, PrismaClient } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { ROLES } from '@/lib/constants'
import { POST as resolveLatePunchPOST } from '@/app/api/attendance/late-punches/[id]/resolve/route'
import { PATCH as regularisationPATCH } from '@/app/api/attendance/regularisation/[id]/route'
import { POST as leavesPOST } from '@/app/api/leaves/route'
import { PATCH as leaveCancelPATCH, POST as leaveCancelPOST } from '@/app/api/leaves/[id]/cancel/route'
import { DELETE as adjustmentDELETE } from '@/app/api/payroll/adjustments/[id]/route'
import { PATCH as attendancePATCH } from '@/app/api/attendance/route'
import { PATCH as userStatusPATCH } from '@/app/api/users/[id]/status/route'

interface Deferred<T = void> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function waitUntilBlockedByPid(
  observer: PrismaClient,
  blockerPid: number,
  maxPolls = 300
): Promise<void> {
  for (let i = 0; i < maxPolls; i++) {
    const rows = await observer.$queryRaw<Array<{ pid: number }>>`
      SELECT pid
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
        AND ${blockerPid} = ANY(pg_blocking_pids(pid))
    `
    if (rows.length > 0) return
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for a query to block on PostgreSQL lock held by pid=${blockerPid}`)
}

describe('OPT-01F Deterministic Transaction-Interleaving Concurrency Suite (unihr_test)', () => {
  const locker = new PrismaClient({ datasources: { db: { url: testUrl } } })
  const observer = new PrismaClient({ datasources: { db: { url: testUrl } } })

  const suffix = `opt1f_${Date.now().toString(36)}`
  const compAId = `${suffix}_ca`
  const compBId = `${suffix}_cb`
  const adminAId = `${suffix}_adma`
  const adminBId = `${suffix}_admb`
  const empUserId = `${suffix}_empu`
  const empId = `${suffix}_emp`
  const leaveTypeId = `${suffix}_lt`
  const saPassword = 'SyntheticSaPass#2026!'

  const cleanupTestData = async () => {
    await observer.notification.deleteMany({ where: { userId: { in: [adminAId, adminBId, empUserId] } } })
    await observer.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: [adminAId, adminBId, empUserId] } },
          { entityId: { startsWith: suffix } },
        ],
      },
    })
    await observer.payrollAdjustment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.attendanceRegularisation.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.latePunchQueue.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.leaveRequest.deleteMany({ where: { employeeId: empId } })
    await observer.leaveBalance.deleteMany({ where: { employeeId: empId } })
    await observer.leaveType.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.shift.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.companyPayRuleVersion.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await observer.employeeCompanyAssignment.deleteMany({
      where: {
        OR: [
          { employeeId: empId },
          { companyId: { in: [compAId, compBId] } },
        ],
      },
    })
    await observer.employee.updateMany({ where: { id: empId }, data: { managerId: null } })
    await observer.employee.deleteMany({ where: { id: empId } })
    await observer.userCompanyScope.deleteMany({
      where: {
        OR: [
          { companyId: { in: [compAId, compBId] } },
          { userId: { in: [adminAId, adminBId, empUserId] } },
        ],
      },
    })
    await observer.user.deleteMany({ where: { id: { in: [adminAId, adminBId, empUserId] } } })
    await observer.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  }

  beforeAll(async () => {
    try {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const pwHash = await hashPassword(saPassword)

    await observer.company.createMany({
      data: [
        { id: compAId, code: `OFA${suffix.slice(-4)}`, name: `OPT1F Co A ${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, code: `OFB${suffix.slice(-4)}`, name: `OPT1F Co B ${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })
    await observer.companyPayRuleVersion.create({
      data: {
        companyId: compAId,
        effectiveFrom: new Date('2025-01-01T00:00:00Z'),
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: new Prisma.Decimal('0.00'),
        payrollCutoffDay: 31,
        regularisationWindowDays: 7,
        changeReason: 'OPT-01F test fixture',
      },
    })
    await observer.shift.create({
      data: {
        id: `${suffix}_sh`,
        companyId: compAId,
        name: 'General',
        startTime: '09:30',
        endTime: '18:30',
        graceMinutes: 15,
        isDefault: true,
      },
    })

    await observer.user.createMany({
      data: [
        {
          id: adminAId,
          email: `${adminAId}@test.local`,
          passwordHash: pwHash,
          name: 'OPT1F Admin A',
          role: ROLES.COMPANY_ADMIN,
          isActive: true,
        },
        {
          id: adminBId,
          email: `${adminBId}@test.local`,
          passwordHash: pwHash,
          name: 'OPT1F Admin B',
          role: ROLES.COMPANY_ADMIN,
          isActive: true,
        },
        {
          id: empUserId,
          email: `${empUserId}@test.local`,
          passwordHash: pwHash,
          name: 'OPT1F Employee',
          role: ROLES.EMPLOYEE,
          isActive: true,
        },
      ],
    })

    await observer.userCompanyScope.createMany({
      data: [
        { userId: adminAId, companyId: compAId },
        { userId: adminBId, companyId: compBId },
      ],
    })

    await observer.employee.create({
      data: {
        id: empId,
        userId: empUserId,
        employeeCode: `E${suffix.slice(-6)}`,
        firstName: 'Opt',
        lastName: 'Worker',
        designation: 'Engineer',
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
      },
    })

    await observer.employeeCompanyAssignment.create({
      data: {
        employeeId: empId,
        companyId: compAId,
        isPrimary: true,
        isActive: true,
      },
    })

    await observer.leaveType.create({
      data: {
        id: leaveTypeId,
        companyId: compAId,
        name: `CL ${suffix}`,
        daysPerYear: 12,
        isUnpaid: false,
      },
    })

    await observer.leaveBalance.create({
      data: {
        employeeId: empId,
        leaveTypeId,
        year: 2027,
        credited: new Prisma.Decimal('2.00'),
        used: new Prisma.Decimal('0.00'),
      },
    })
  } catch (err) {
      await cleanupTestData()
      throw err
    }
  })

  afterAll(async () => {
    try {
      await cleanupTestData()
    } finally {
      await locker.$disconnect()
      await observer.$disconnect()
    }
  }, 30_000)

  it('Domain 1 (Late-punch): FOR UPDATE interleaving blocks duplicate PayrollAdjustment on commit and allows recovery on rollback', async () => {
    const lpCommitId = `${suffix}_lp_commit`
    const lpRollbackId = `${suffix}_lp_rollback`

    await observer.latePunchQueue.createMany({
      data: [
        {
          id: lpCommitId,
          employeeId: empId,
          companyId: compAId,
          punchDate: new Date('2026-03-10T00:00:00Z'),
          punchTime: new Date('2026-03-10T04:00:00Z'),
          targetMonth: 3,
          targetYear: 2026,
          status: 'PENDING',
        },
        {
          id: lpRollbackId,
          employeeId: empId,
          companyId: compAId,
          punchDate: new Date('2026-03-11T00:00:00Z'),
          punchTime: new Date('2026-03-11T04:00:00Z'),
          targetMonth: 3,
          targetYear: 2026,
          status: 'PENDING',
        },
      ],
    })

    // Case A: tx1 locks row, marks APPROVED, creates 1 adjustment, and commits while route handler waits
    const lockedA = createDeferred<number>()
    const releaseA = createDeferred()

    const txA = locker.$transaction(async (tx) => {
      const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      await tx.$queryRaw`SELECT id FROM "LatePunchQueue" WHERE id = ${lpCommitId} FOR UPDATE`
      await tx.latePunchQueue.update({
        where: { id: lpCommitId },
        data: { status: 'APPROVED', resolvedById: adminAId, resolvedAt: new Date() },
      })
      await tx.payrollAdjustment.create({
        data: {
          companyId: compAId,
          employeeId: empId,
          creditDays: new Prisma.Decimal('1.00'),
          amount: new Prisma.Decimal('500.00'),
          type: 'ADDITION',
          reason: 'Locked tx1 approve',
          status: 'PENDING',
          targetMonth: 3,
          targetYear: 2026,
          sourceLatePunchId: lpCommitId,
        },
      })
      lockedA.resolve(pidRows[0].pid)
      await releaseA.promise
    })

    const blockerPidA = await lockedA.promise
    currentSession = { user: { id: adminAId } }
    const routePromiseA = resolveLatePunchPOST(
      new Request(`http://localhost/api/attendance/late-punches/${lpCommitId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', creditDays: 1, reason: 'Competing route approve' }),
      }),
      { params: Promise.resolve({ id: lpCommitId }) }
    )

    await waitUntilBlockedByPid(observer, blockerPidA)
    releaseA.resolve()

    const [, resA] = await Promise.all([txA, routePromiseA])
    expect(resA.status).toBe(409)
    expect(await observer.payrollAdjustment.count({ where: { sourceLatePunchId: lpCommitId } })).toBe(1)

    // Case B: tx1 locks row, marks REJECTED, then rolls back -> route handler must succeed (200) with 1 adjustment
    const lockedB = createDeferred<number>()
    const releaseB = createDeferred()

    const txB = locker
      .$transaction(async (tx) => {
        const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
        await tx.$queryRaw`SELECT id FROM "LatePunchQueue" WHERE id = ${lpRollbackId} FOR UPDATE`
        await tx.latePunchQueue.update({
          where: { id: lpRollbackId },
          data: { status: 'REJECTED', resolvedById: adminAId, resolvedAt: new Date() },
        })
        lockedB.resolve(pidRows[0].pid)
        await releaseB.promise
        throw new Error('INTENTIONAL_ROLLBACK')
      })
      .catch((err: unknown) => {
        if (!(err instanceof Error) || !err.message.includes('INTENTIONAL_ROLLBACK')) throw err
      })

    const blockerPidB = await lockedB.promise
    const routePromiseB = resolveLatePunchPOST(
      new Request(`http://localhost/api/attendance/late-punches/${lpRollbackId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', creditDays: 0.5, reason: 'Approve after rollback' }),
      }),
      { params: Promise.resolve({ id: lpRollbackId }) }
    )

    await waitUntilBlockedByPid(observer, blockerPidB)
    releaseB.resolve()

    const [, resB] = await Promise.all([txB, routePromiseB])
    expect(resB.status).toBe(200)
    expect(await observer.payrollAdjustment.count({ where: { sourceLatePunchId: lpRollbackId } })).toBe(1)
    expect((await observer.latePunchQueue.findUniqueOrThrow({ where: { id: lpRollbackId } })).status).toBe('APPROVED')
  })

  it('Domain 2 (Regularisation): payroll lock interleaving returns 409 on LOCKED commit and 200 on rollback', async () => {
    const regId = `${suffix}_reg_lock`
    const runId = `${suffix}_run_reg`
    const attDate = new Date('2026-08-12T00:00:00Z')

    await observer.payrollRun.create({
      data: { id: runId, companyId: compAId, month: 8, year: 2026, status: 'DRAFT', runById: adminAId },
    })
    await observer.attendance.create({
      data: {
        id: `${suffix}_att_reg`,
        employeeId: empId,
        companyId: compAId,
        date: attDate,
        status: 'ABSENT',
        isLop: true,
        source: 'WEB',
      },
    })
    await observer.attendanceRegularisation.create({
      data: {
        id: regId,
        employeeId: empId,
        companyId: compAId,
        date: attDate,
        requestedCheckIn: new Date('2026-08-12T04:00:00Z'),
        requestedCheckOut: new Date('2026-08-12T13:00:00Z'),
        reason: 'Missed punch',
        requestedStatus: 'PRESENT',
        status: 'PENDING',
      },
    })

    // Case A: tx1 locks PayrollRun FOR UPDATE, sets LOCKED, and commits -> regularisationPATCH must return 409
    const lockedA = createDeferred<number>()
    const releaseA = createDeferred()

    const txA = locker.$transaction(async (tx) => {
      const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      await tx.$queryRaw`SELECT id FROM "PayrollRun" WHERE id = ${runId} FOR UPDATE`
      await tx.payrollRun.update({ where: { id: runId }, data: { status: 'LOCKED' } })
      lockedA.resolve(pidRows[0].pid)
      await releaseA.promise
    })

    const blockerPidA = await lockedA.promise
    currentSession = { user: { id: adminAId } }
    const regPromiseA = regularisationPATCH(
      new Request(`http://localhost/api/attendance/regularisation/${regId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', reviewComment: 'Should fail on lock' }),
      }),
      { params: Promise.resolve({ id: regId }) }
    )

    await waitUntilBlockedByPid(observer, blockerPidA)
    releaseA.resolve()

    const [, resA] = await Promise.all([txA, regPromiseA])
    expect(resA.status).toBe(409)
    expect((await observer.attendanceRegularisation.findUniqueOrThrow({ where: { id: regId } })).status).toBe('PENDING')
    expect((await observer.attendance.findUniqueOrThrow({ where: { id: `${suffix}_att_reg` } })).status).toBe('ABSENT')

    // Reset run to DRAFT and test Case B: tx1 locks PayrollRun, sets LOCKED, then rolls back -> regularisationPATCH succeeds (200)
    await observer.payrollRun.update({ where: { id: runId }, data: { status: 'DRAFT' } })
    const lockedB = createDeferred<number>()
    const releaseB = createDeferred()

    const txB = locker
      .$transaction(async (tx) => {
        const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
        await tx.$queryRaw`SELECT id FROM "PayrollRun" WHERE id = ${runId} FOR UPDATE`
        await tx.payrollRun.update({ where: { id: runId }, data: { status: 'LOCKED' } })
        lockedB.resolve(pidRows[0].pid)
        await releaseB.promise
        throw new Error('INTENTIONAL_ROLLBACK')
      })
      .catch((err: unknown) => {
        if (!(err instanceof Error) || !err.message.includes('INTENTIONAL_ROLLBACK')) throw err
      })

    const blockerPidB = await lockedB.promise
    const regPromiseB = regularisationPATCH(
      new Request(`http://localhost/api/attendance/regularisation/${regId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', reviewComment: 'Succeeds after rollback' }),
      }),
      { params: Promise.resolve({ id: regId }) }
    )

    await waitUntilBlockedByPid(observer, blockerPidB)
    releaseB.resolve()

    const [, resB] = await Promise.all([txB, regPromiseB])
    expect(resB.status).toBe(200)
    expect((await observer.attendanceRegularisation.findUniqueOrThrow({ where: { id: regId } })).status).toBe('APPROVED')
    expect((await observer.attendance.findUniqueOrThrow({ where: { id: `${suffix}_att_reg` } })).status).toBe('PRESENT')
    expect(await observer.auditLog.count({ where: { entityId: regId } })).toBe(1)
  })

  it('Domain 3 (Leave & Cancel Lock): advisory lock balance protection, leave cancel vs payroll lock interleaving, and cross-company isolation', async () => {
    // 3a. Advisory lock interleaving on POST /api/leaves: tx1 consumes remaining 2.00d balance under advisory lock
    const lockKey = `leave_emp_${empId}_${compAId}`
    const lockedBal = createDeferred<number>()
    const releaseBal = createDeferred()

    const txBal = locker.$transaction(async (tx) => {
      const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`
      await tx.leaveBalance.update({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId, year: 2027 } },
        data: { used: new Prisma.Decimal('2.00') },
      })
      lockedBal.resolve(pidRows[0].pid)
      await releaseBal.promise
    })

    const blockerPidBal = await lockedBal.promise
    currentSession = { user: { id: empUserId } }
    const leavePostPromise = leavesPOST(
      new Request('http://localhost/api/leaves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leaveTypeId,
          startDate: '2027-07-05',
          endDate: '2027-07-05',
          reason: 'Should fail after advisory lock sees 0 balance',
        }),
      })
    )

    await waitUntilBlockedByPid(observer, blockerPidBal)
    releaseBal.resolve()

    const [, postRes] = await Promise.all([txBal, leavePostPromise])
    expect(postRes.status).toBe(400)
    expect(await observer.leaveRequest.count({ where: { employeeId: empId } })).toBe(0)

    // 3b. OpenCode lockPayrollRunForDate verification in POST & PATCH /api/leaves/[id]/cancel
    const runCancelId = `${suffix}_run_cancel`
    const leaveCancelId = `${suffix}_lv_cancel`
    const leaveDate = new Date('2026-09-14T00:00:00Z')

    await observer.payrollRun.create({
      data: { id: runCancelId, companyId: compAId, month: 9, year: 2026, status: 'DRAFT', runById: adminAId },
    })
    await observer.leaveBalance.upsert({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId, year: 2026 } },
      update: { credited: new Prisma.Decimal('5.00'), used: new Prisma.Decimal('1.00') },
      create: { employeeId: empId, leaveTypeId, year: 2026, credited: new Prisma.Decimal('5.00'), used: new Prisma.Decimal('1.00') },
    })
    await observer.leaveRequest.create({
      data: {
        id: leaveCancelId,
        employeeId: empId,
        leaveTypeId,
        startDate: leaveDate,
        endDate: leaveDate,
        deductibleDays: new Prisma.Decimal('1.00'),
        reason: 'Approved leave for cancel lock test',
        status: 'APPROVED',
        cancellationStatus: 'PENDING_CANCEL',
        cancellationReason: 'Plans changed',
        cancellationRequestedAt: new Date(),
      },
    })

    // Cross-company isolation: Admin B (Company B) cannot approve/reject Company A leave cancellation
    currentSession = { user: { id: adminBId } }
    const crossCompanyRes = await leaveCancelPATCH(
      new Request(`http://localhost/api/leaves/${leaveCancelId}/cancel`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', comment: 'Cross-company attempt' }),
      }),
      { params: Promise.resolve({ id: leaveCancelId }) }
    )
    expect(crossCompanyRes.status).toBe(403)

    // Interleaving: tx1 locks PayrollRun FOR UPDATE, sets LOCKED, commits -> leaveCancelPATCH returns 409 and does NOT refund balance
    const lockedCancel = createDeferred<number>()
    const releaseCancel = createDeferred()

    const txCancel = locker.$transaction(async (tx) => {
      const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      await tx.$queryRaw`SELECT id FROM "PayrollRun" WHERE id = ${runCancelId} FOR UPDATE`
      await tx.payrollRun.update({ where: { id: runCancelId }, data: { status: 'LOCKED' } })
      lockedCancel.resolve(pidRows[0].pid)
      await releaseCancel.promise
    })

    const blockerPidCancel = await lockedCancel.promise
    currentSession = { user: { id: adminAId } }
    const cancelApprovePromise = leaveCancelPATCH(
      new Request(`http://localhost/api/leaves/${leaveCancelId}/cancel`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', comment: 'Blocked by concurrent payroll lock' }),
      }),
      { params: Promise.resolve({ id: leaveCancelId }) }
    )

    await waitUntilBlockedByPid(observer, blockerPidCancel)
    releaseCancel.resolve()

    const [, cancelLockRes] = await Promise.all([txCancel, cancelApprovePromise])
    expect(cancelLockRes.status).toBe(409)
    expect((await observer.leaveRequest.findUniqueOrThrow({ where: { id: leaveCancelId } })).status).toBe('APPROVED')
    const balAfterLock = await observer.leaveBalance.findUniqueOrThrow({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId, year: 2026 } },
    })
    expect(balAfterLock.used.toFixed(2)).toBe('1.00')

    // Unlock run back to DRAFT -> competing PATCH APPROVE + REJECT produces 200 + 409 and refunds balance at most once
    await observer.payrollRun.update({ where: { id: runCancelId }, data: { status: 'DRAFT' } })
    const [c1, c2] = await Promise.all([
      leaveCancelPATCH(
        new Request(`http://localhost/api/leaves/${leaveCancelId}/cancel`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'APPROVE', comment: 'Winner or loser' }),
        }),
        { params: Promise.resolve({ id: leaveCancelId }) }
      ),
      leaveCancelPATCH(
        new Request(`http://localhost/api/leaves/${leaveCancelId}/cancel`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'REJECT', comment: 'Competing reject' }),
        }),
        { params: Promise.resolve({ id: leaveCancelId }) }
      ),
    ])
    expect([c1.status, c2.status].sort((a, b) => a - b)).toEqual([200, 409])

    const finalLeave = await observer.leaveRequest.findUniqueOrThrow({ where: { id: leaveCancelId } })
    const finalBal = await observer.leaveBalance.findUniqueOrThrow({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId, year: 2026 } },
    })
    if (finalLeave.status === 'CANCELLED') {
      expect(finalBal.used.toFixed(2)).toBe('0.00')
    } else {
      expect(finalLeave.cancellationStatus).toBe('REJECTED_CANCEL')
      expect(finalBal.used.toFixed(2)).toBe('1.00')
    }

    // Also verify POST /api/leaves/[id]/cancel respects LOCKED payroll run (409)
    const leavePostCancelId = `${suffix}_lv_post_cancel`
    await observer.leaveRequest.create({
      data: {
        id: leavePostCancelId,
        employeeId: empId,
        leaveTypeId,
        startDate: leaveDate,
        endDate: leaveDate,
        deductibleDays: new Prisma.Decimal('1.00'),
        reason: 'Approved leave for POST cancel lock test',
        status: 'APPROVED',
      },
    })
    await observer.payrollRun.update({ where: { id: runCancelId }, data: { status: 'LOCKED' } })
    currentSession = { user: { id: empUserId } }
    const postCancelLockedRes = await leaveCancelPOST(
      new Request(`http://localhost/api/leaves/${leavePostCancelId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Blocked by locked payroll' }),
      }),
      { params: Promise.resolve({ id: leavePostCancelId }) }
    )
    expect(postCancelLockedRes.status).toBe(409)
  })

  it('Domain 4 (Payroll Adjustment Delete): FOR UPDATE interleaving blocks DELETE after APPLIED commit and allows DELETE on rollback', async () => {
    const prevDemoFlag = process.env.ENABLE_DEMO_MODULES
    process.env.ENABLE_DEMO_MODULES = 'true'
    try {
      const runId = `${suffix}_run_adj`
      const adjCommitId = `${suffix}_adj_commit`
      const adjRollbackId = `${suffix}_adj_rollback`

      await observer.payrollRun.create({
        data: { id: runId, companyId: compAId, month: 10, year: 2026, status: 'LOCKED', runById: adminAId },
      })
      await observer.payrollAdjustment.createMany({
        data: [
          {
            id: adjCommitId,
            companyId: compAId,
            employeeId: empId,
            creditDays: new Prisma.Decimal('1.00'),
            amount: new Prisma.Decimal('600.00'),
            type: 'ADDITION',
            reason: 'Adj commit test',
            status: 'PENDING',
            targetMonth: 10,
            targetYear: 2026,
          },
          {
            id: adjRollbackId,
            companyId: compAId,
            employeeId: empId,
            creditDays: new Prisma.Decimal('1.00'),
            amount: new Prisma.Decimal('600.00'),
            type: 'ADDITION',
            reason: 'Adj rollback test',
            status: 'PENDING',
            targetMonth: 10,
            targetYear: 2026,
          },
        ],
      })

      // Case A: tx1 locks PayrollAdjustment, marks APPLIED to LOCKED run, commits -> DELETE returns 409
      const lockedA = createDeferred<number>()
      const releaseA = createDeferred()

      const txA = locker.$transaction(async (tx) => {
        const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
        await tx.$queryRaw`SELECT id FROM "PayrollAdjustment" WHERE id = ${adjCommitId} FOR UPDATE`
        await tx.payrollAdjustment.update({
          where: { id: adjCommitId },
          data: { status: 'APPLIED', appliedRunId: runId },
        })
        lockedA.resolve(pidRows[0].pid)
        await releaseA.promise
      })

      const blockerPidA = await lockedA.promise
      currentSession = { user: { id: adminAId } }
      const delPromiseA = adjustmentDELETE(
        new Request(`http://localhost/api/payroll/adjustments/${adjCommitId}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Competing delete' }),
        }),
        { params: Promise.resolve({ id: adjCommitId }) }
      )

      await waitUntilBlockedByPid(observer, blockerPidA)
      releaseA.resolve()

      const [, resA] = await Promise.all([txA, delPromiseA])
      expect(resA.status).toBe(409)
      expect((await observer.payrollAdjustment.findUniqueOrThrow({ where: { id: adjCommitId } })).status).toBe('APPLIED')
      expect(await observer.auditLog.count({ where: { entityId: adjCommitId } })).toBe(0)

      // Case B: tx1 locks PayrollAdjustment, marks APPLIED, then rolls back -> DELETE succeeds (200)
      const lockedB = createDeferred<number>()
      const releaseB = createDeferred()

      const txB = locker
        .$transaction(async (tx) => {
          const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
          await tx.$queryRaw`SELECT id FROM "PayrollAdjustment" WHERE id = ${adjRollbackId} FOR UPDATE`
          await tx.payrollAdjustment.update({
            where: { id: adjRollbackId },
            data: { status: 'APPLIED', appliedRunId: runId },
          })
          lockedB.resolve(pidRows[0].pid)
          await releaseB.promise
          throw new Error('INTENTIONAL_ROLLBACK')
        })
        .catch((err: unknown) => {
          if (!(err instanceof Error) || !err.message.includes('INTENTIONAL_ROLLBACK')) throw err
        })

      const blockerPidB = await lockedB.promise
      const delPromiseB = adjustmentDELETE(
        new Request(`http://localhost/api/payroll/adjustments/${adjRollbackId}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Delete after rollback' }),
        }),
        { params: Promise.resolve({ id: adjRollbackId }) }
      )

      await waitUntilBlockedByPid(observer, blockerPidB)
      releaseB.resolve()

      const [, resB] = await Promise.all([txB, delPromiseB])
      expect(resB.status).toBe(200)
      expect((await observer.payrollAdjustment.findUniqueOrThrow({ where: { id: adjRollbackId } })).status).toBe('DROPPED')
      expect(await observer.auditLog.count({ where: { entityId: adjRollbackId } })).toBe(1)
    } finally {
      process.env.ENABLE_DEMO_MODULES = prevDemoFlag
    }
  })

  it('Domain 5 (Attendance vs Payroll Lock): lockPayrollRunForDate interleaving blocks PATCH /api/attendance on LOCKED commit and allows on rollback', async () => {
    const runId = `${suffix}_run_att`
    const attId = `${suffix}_att_lock`

    await observer.payrollRun.create({
      data: { id: runId, companyId: compAId, month: 11, year: 2026, status: 'DRAFT', runById: adminAId },
    })
    await observer.attendance.create({
      data: {
        id: attId,
        employeeId: empId,
        companyId: compAId,
        date: new Date('2026-11-10T00:00:00Z'),
        status: 'PRESENT',
        otMinutes: 90,
        source: 'WEB',
      },
    })

    // Case A: tx1 locks PayrollRun FOR UPDATE, sets LOCKED, commits -> PATCH /api/attendance returns 409 and preserves status & otMinutes
    const lockedA = createDeferred<number>()
    const releaseA = createDeferred()

    const txA = locker.$transaction(async (tx) => {
      const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      await tx.$queryRaw`SELECT id FROM "PayrollRun" WHERE id = ${runId} FOR UPDATE`
      await tx.payrollRun.update({ where: { id: runId }, data: { status: 'LOCKED' } })
      lockedA.resolve(pidRows[0].pid)
      await releaseA.promise
    })

    const blockerPidA = await lockedA.promise
    currentSession = { user: { id: adminAId } }
    const attPromiseA = attendancePATCH(
      new Request(`http://localhost/api/attendance?id=${attId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'ABSENT', reason: 'Should fail on concurrent lock' }),
      })
    )

    await waitUntilBlockedByPid(observer, blockerPidA)
    releaseA.resolve()

    const [, resA] = await Promise.all([txA, attPromiseA])
    expect(resA.status).toBe(409)
    const afterA = await observer.attendance.findUniqueOrThrow({ where: { id: attId } })
    expect(afterA.status).toBe('PRESENT')
    expect(afterA.otMinutes).toBe(90)

    // Case B: reset to DRAFT, tx1 locks & sets LOCKED then rolls back -> PATCH /api/attendance returns 200 and zeroes otMinutes
    await observer.payrollRun.update({ where: { id: runId }, data: { status: 'DRAFT' } })
    const lockedB = createDeferred<number>()
    const releaseB = createDeferred()

    const txB = locker
      .$transaction(async (tx) => {
        const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
        await tx.$queryRaw`SELECT id FROM "PayrollRun" WHERE id = ${runId} FOR UPDATE`
        await tx.payrollRun.update({ where: { id: runId }, data: { status: 'LOCKED' } })
        lockedB.resolve(pidRows[0].pid)
        await releaseB.promise
        throw new Error('INTENTIONAL_ROLLBACK')
      })
      .catch((err: unknown) => {
        if (!(err instanceof Error) || !err.message.includes('INTENTIONAL_ROLLBACK')) throw err
      })

    const blockerPidB = await lockedB.promise
    const attPromiseB = attendancePATCH(
      new Request(`http://localhost/api/attendance?id=${attId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'ABSENT', reason: 'Allowed after rollback' }),
      })
    )

    await waitUntilBlockedByPid(observer, blockerPidB)
    releaseB.resolve()

    const [, resB] = await Promise.all([txB, attPromiseB])
    expect(resB.status).toBe(200)
    const afterB = await observer.attendance.findUniqueOrThrow({ where: { id: attId } })
    expect(afterB.status).toBe('ABSENT')
    expect(afterB.otMinutes).toBe(0)
  })

  it('Domain 6 (Last-active Super Admin): deterministic FOR UPDATE interleaving prevents disabling the last surviving Super Admin', async () => {
    const sa1Id = `${suffix}_sa1`
    const sa2Id = `${suffix}_sa2`
    const pwHash = await hashPassword(saPassword)

    const preExistingActiveSAs = await observer.user.findMany({
      where: { role: ROLES.SUPER_ADMIN, isActive: true },
      select: { id: true },
    })
    const preExistingIds = preExistingActiveSAs.map((u) => u.id)

    await observer.user.createMany({
      data: [
        {
          id: sa1Id,
          email: `${sa1Id}@test.local`,
          passwordHash: pwHash,
          name: 'OPT1F SA 1',
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
        {
          id: sa2Id,
          email: `${sa2Id}@test.local`,
          passwordHash: pwHash,
          name: 'OPT1F SA 2',
          role: ROLES.SUPER_ADMIN,
          isActive: true,
        },
      ],
    })

    try {
      // Isolate active SUPER_ADMIN set to strictly {sa1Id, sa2Id}
      if (preExistingIds.length > 0) {
        await observer.user.updateMany({
          where: { id: { in: preExistingIds } },
          data: { isActive: false },
        })
      }

      // tx1 locks all active SUPER_ADMIN rows in deterministic ORDER BY id ASC, disables sa1Id, and commits.
      // Meanwhile sa1Id (having already passed requireAuth) tries to disable sa2Id.
      // Once tx1 commits, sa2Id is the ONLY active SUPER_ADMIN left -> userStatusPATCH must return 409!
      const lockedSa = createDeferred<number>()
      const releaseSa = createDeferred()

      const txSa = locker.$transaction(async (tx) => {
        const pidRows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
        await tx.$queryRaw`
          SELECT "id" FROM "User"
          WHERE "role" = 'SUPER_ADMIN' AND "isActive" = true
          ORDER BY "id" ASC
          FOR UPDATE
        `
        await tx.user.update({
          where: { id: sa1Id },
          data: { isActive: false, tokenVersion: { increment: 1 } },
        })
        lockedSa.resolve(pidRows[0].pid)
        await releaseSa.promise
      })

      const blockerPidSa = await lockedSa.promise
      currentSession = { user: { id: sa1Id } }
      const patchPromise = userStatusPATCH(
        new Request(`http://localhost/api/users/${sa2Id}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive: false, currentPassword: saPassword, reason: 'Competing disable' }),
        }),
        { params: Promise.resolve({ id: sa2Id }) }
      )

      await waitUntilBlockedByPid(observer, blockerPidSa)
      releaseSa.resolve()

      const [, patchRes] = await Promise.all([txSa, patchPromise])
      expect(patchRes.status).toBe(409)
      const sa2Row = await observer.user.findUniqueOrThrow({ where: { id: sa2Id } })
      expect(sa2Row.isActive).toBe(true)
    } finally {
      if (preExistingIds.length > 0) {
        await observer.user.updateMany({
          where: { id: { in: preExistingIds } },
          data: { isActive: true },
        })
      }
      await observer.auditLog.deleteMany({ where: { entityId: { in: [sa1Id, sa2Id] } } })
      await observer.user.deleteMany({ where: { id: { in: [sa1Id, sa2Id] } } })
    }
  })
})
