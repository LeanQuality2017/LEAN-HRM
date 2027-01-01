import * as audit from '@/lib/audit'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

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
import { DELETE as adjustmentDELETE } from '@/app/api/payroll/adjustments/[id]/route'
import { PATCH as attendancePATCH } from '@/app/api/attendance/route'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'

describe('OPT-01B Business Logic, Concurrency & Data Integrity Hardening (unihr_test)', () => {
  const suffix = `opt1b_${Date.now().toString().slice(-6)}`
  const compId = `${suffix}_c`
  const adminId = `${suffix}_adm`
  const empUserId = `${suffix}_emp_u`
  const empId = `${suffix}_emp`
  const shiftId = `${suffix}_sh`
  const lpApproveId = `${suffix}_lp1`
  const lpCompeteId = `${suffix}_lp2`
  const regApproveId = `${suffix}_reg1`
  const regCompeteId = `${suffix}_reg2`
  const leaveTypeId = `${suffix}_lt`
  const adjRaceId = `${suffix}_adj1`
  const attId = `${suffix}_att1`

  const cleanupTestData = async () => {
    await db.notification.deleteMany({ where: { userId: { in: [adminId, empUserId] } } })
    await db.auditLog.deleteMany({ where: { userId: { in: [adminId, empUserId] } } })
    await db.payrollLine.deleteMany({ where: { employeeId: empId } })
    await db.payroll.deleteMany({ where: { employeeId: empId } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compId } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: compId } })
    await db.payrollRun.deleteMany({ where: { companyId: compId } })
    await db.leaveRequest.deleteMany({ where: { employeeId: empId } })
    await db.leaveBalance.deleteMany({ where: { employeeId: empId } })
    await db.leaveType.deleteMany({ where: { companyId: compId } })
    await db.attendanceRegularisation.deleteMany({ where: { companyId: compId } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
    await db.latePunchQueue.deleteMany({ where: { companyId: compId } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: empId } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: empId } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: empId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.updateMany({ where: { id: empId }, data: { managerId: null } })
    await db.employee.deleteMany({ where: { id: empId } })
    await db.userCompanyScope.deleteMany({ where: { companyId: compId } })
    await db.user.deleteMany({ where: { id: { in: [adminId, empUserId] } } })
    await db.shift.deleteMany({ where: { companyId: compId } })
    await db.companyPayRule.deleteMany({ where: { companyId: compId } })
    await db.companyPayRuleVersion.deleteMany({ where: { companyId: compId } })
    await db.company.deleteMany({ where: { id: compId } })
  }

  beforeAll(async () => {
    try {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    const hashed = hashPassword('Opt1bStrongPassword!')
    await db.company.create({
      data: {
        id: compId,
        name: `OPT1B Co ${suffix}`,
        code: `O1B_${suffix}`,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })
    await db.companyPayRuleVersion.create({
      data: {
        companyId: compId,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: new Prisma.Decimal('0.00'),
        payrollCutoffDay: 31,
        regularisationWindowDays: 7,
        changeReason: 'OPT-01B test fixture',
      },
    })
    await db.shift.create({
      data: {
        id: shiftId,
        companyId: compId,
        name: 'General',
        startTime: '09:30',
        endTime: '18:30',
        graceMinutes: 15,
        isDefault: true,
      },
    })
    await db.user.create({
      data: {
        id: adminId,
        email: `${adminId}@test.local`,
        name: 'OPT1B Admin',
        passwordHash: hashed,
        role: ROLES.SUPER_ADMIN,
        isActive: true,
      },
    })
    await db.user.create({
      data: {
        id: empUserId,
        email: `${empUserId}@test.local`,
        name: 'OPT1B Employee',
        passwordHash: hashed,
        role: ROLES.EMPLOYEE,
        isActive: true,
      },
    })
    await db.employee.create({
      data: {
        id: empId,
        userId: empUserId,
        employeeCode: `E-${suffix}`,
        firstName: 'Opt',
        lastName: 'Worker',
        status: 'ACTIVE',
        joinedAt: new Date('2026-01-01T00:00:00Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: { companyId: compId, isPrimary: true, isActive: true },
        },
      },
    })
    await db.latePunchQueue.createMany({
      data: [
        {
          id: lpApproveId,
          companyId: compId,
          employeeId: empId,
          punchDate: new Date('2026-06-15T00:00:00Z'),
          punchTime: new Date('2026-06-15T06:00:00Z'),
          targetMonth: 6,
          targetYear: 2026,
          status: 'PENDING',
        },
        {
          id: lpCompeteId,
          companyId: compId,
          employeeId: empId,
          punchDate: new Date('2026-06-16T00:00:00Z'),
          punchTime: new Date('2026-06-16T06:00:00Z'),
          targetMonth: 6,
          targetYear: 2026,
          status: 'PENDING',
        },
      ],
    })
    await db.attendanceRegularisation.createMany({
      data: [
        {
          id: regApproveId,
          companyId: compId,
          employeeId: empId,
          date: new Date('2026-06-17T00:00:00Z'),
          requestedCheckIn: new Date('2026-06-17T04:00:00Z'),
          requestedCheckOut: new Date('2026-06-17T13:00:00Z'),
          requestedStatus: 'PRESENT',
          reason: 'Forgot punch',
          status: 'PENDING',
        },
        {
          id: regCompeteId,
          companyId: compId,
          employeeId: empId,
          date: new Date('2026-06-18T00:00:00Z'),
          requestedCheckIn: new Date('2026-06-18T04:00:00Z'),
          requestedCheckOut: new Date('2026-06-18T13:00:00Z'),
          requestedStatus: 'PRESENT',
          reason: 'System down',
          status: 'PENDING',
        },
      ],
    })
    await db.leaveType.create({
      data: {
        id: leaveTypeId,
        companyId: compId,
        name: `CL ${suffix}`,
        daysPerYear: 12,
        isUnpaid: false,
      },
    })
    await db.leaveBalance.create({
      data: {
        employeeId: empId,
        leaveTypeId,
        year: 2027,
        credited: new Prisma.Decimal('10.00'),
      },
    })
    await db.payrollAdjustment.create({
      data: {
        id: adjRaceId,
        companyId: compId,
        employeeId: empId,
        creditDays: new Prisma.Decimal('1.00'),
        amount: new Prisma.Decimal('500.00'),
        type: 'ADDITION',
        reason: 'Race test adjustment',
        status: 'PENDING',
        targetMonth: 6,
        targetYear: 2026,
      },
    })
    } catch (err) {
      await cleanupTestData()
      throw err
    }
  })

  afterAll(async () => {
    await cleanupTestData()
  }, 30_000)

  it('FIN-38 records a scoped rejection without free text or a second event on retry', async () => {
    currentSession = { user: { id: adminId } }
    const { id } = await db.latePunchQueue.create({ data: {
      companyId: compId, employeeId: empId, punchDate: new Date('2026-06-22T00:00:00Z'),
      punchTime: new Date('2026-06-22T06:00:00Z'), targetMonth: 6, targetYear: 2026, status: 'PENDING',
    } })
    const reject = () => resolveLatePunchPOST(new Request('http://localhost/api/attendance/late-punches/' + id + '/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REJECT', reason: 'Private reason for rejection' }),
    }), { params: Promise.resolve({ id }) })
    expect((await reject()).status).toBe(200)
    expect((await reject()).status).toBe(400)
    const logs = await db.auditLog.findMany({ where: { entityId: id } })
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ companyId: compId, userId: adminId, action: 'LATE_PUNCH_REJECT' })
    expect(logs[0].meta).not.toContain('Private reason')
  })

  it('LOGIC-01: concurrent late-punch approvals produce exactly one 200, one 409, and one PayrollAdjustment', async () => {
    currentSession = { user: { id: adminId } }
    const makeReq = () =>
      new Request(`http://localhost/api/attendance/late-punches/${lpApproveId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', creditDays: 1, reason: 'Verified punch' }),
      })

    const spy = vi.spyOn(audit, 'logAudit').mockRejectedValueOnce(new Error('FIN38_INJECTED_ROLLBACK'))
    try {
      const failed = await resolveLatePunchPOST(makeReq(), { params: Promise.resolve({ id: lpApproveId }) })
      expect(failed.status).toBe(500)
    } finally {
      spy.mockRestore()
    }
    expect((await db.latePunchQueue.findUniqueOrThrow({ where: { id: lpApproveId } })).status).toBe('PENDING')
    expect(await db.payrollAdjustment.count({ where: { sourceLatePunchId: lpApproveId } })).toBe(0)

    const [r1, r2] = await Promise.all([
      resolveLatePunchPOST(makeReq(), { params: Promise.resolve({ id: lpApproveId }) }),
      resolveLatePunchPOST(makeReq(), { params: Promise.resolve({ id: lpApproveId }) }),
    ])

    const statuses = [r1.status, r2.status].sort((a, b) => a - b)
    expect(statuses).toEqual([200, 409])

    const adjs = await db.payrollAdjustment.findMany({ where: { sourceLatePunchId: lpApproveId } })
    expect(adjs).toHaveLength(1)
    const logs = await db.auditLog.findMany({ where: { entityId: lpApproveId } })
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ action: 'LATE_PUNCH_APPROVE', userId: adminId, companyId: compId })
    expect(JSON.parse(logs[0].meta!)).toMatchObject({ adjustmentId: adjs[0].id, creditDays: '1.00' })
    expect(logs[0].meta).not.toMatch(/Verified punch|amount|salary/i)
  })

  it('LOGIC-01: competing APPROVE and REJECT on late-punch produce one 200, one 409, and consistent DB state', async () => {
    currentSession = { user: { id: adminId } }
    const reqApprove = new Request(`http://localhost/api/attendance/late-punches/${lpCompeteId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', creditDays: 0.5, reason: 'Half day' }),
    })
    const reqReject = new Request(`http://localhost/api/attendance/late-punches/${lpCompeteId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REJECT', reason: 'Duplicate punch' }),
    })

    const [r1, r2] = await Promise.all([
      resolveLatePunchPOST(reqApprove, { params: Promise.resolve({ id: lpCompeteId }) }),
      resolveLatePunchPOST(reqReject, { params: Promise.resolve({ id: lpCompeteId }) }),
    ])

    const statuses = [r1.status, r2.status].sort((a, b) => a - b)
    expect(statuses).toEqual([200, 409])

    const row = await db.latePunchQueue.findUniqueOrThrow({ where: { id: lpCompeteId } })
    const adjs = await db.payrollAdjustment.findMany({ where: { sourceLatePunchId: lpCompeteId } })
    if (row.status === 'APPROVED') {
      expect(adjs).toHaveLength(1)
    } else {
      expect(row.status).toBe('REJECTED')
      expect(adjs).toHaveLength(0)
    }
  })

  it('LOGIC-02: concurrent regularisation reviews produce one 200, one 409, and one AuditLog', async () => {
    currentSession = { user: { id: adminId } }
    const makeReq = () =>
      new Request(`http://localhost/api/attendance/regularisation/${regApproveId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE', reviewComment: 'Approved' }),
      })
    const [r1, r2] = await Promise.all([
      regularisationPATCH(makeReq(), { params: Promise.resolve({ id: regApproveId }) }),
      regularisationPATCH(makeReq(), { params: Promise.resolve({ id: regApproveId }) }),
    ])
    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 409])
    const logs = await db.auditLog.findMany({ where: { entityId: regApproveId } })
    expect(logs).toHaveLength(1)

    // Competing APPROVE + REJECT
    const reqApp = new Request(`http://localhost/api/attendance/regularisation/${regCompeteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'APPROVE', reviewComment: 'Approve race' }),
    })
    const reqRej = new Request(`http://localhost/api/attendance/regularisation/${regCompeteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'REJECT', reviewComment: 'Reject race' }),
    })
    const [c1, c2] = await Promise.all([
      regularisationPATCH(reqApp, { params: Promise.resolve({ id: regCompeteId }) }),
      regularisationPATCH(reqRej, { params: Promise.resolve({ id: regCompeteId }) }),
    ])
    expect([c1.status, c2.status].sort((a, b) => a - b)).toEqual([200, 409])
    const competeLogs = await db.auditLog.findMany({ where: { entityId: regCompeteId } })
    expect(competeLogs).toHaveLength(1)
  })

  it('LOGIC-03: concurrent POST /api/leaves serialize via advisory lock and enforce IST midnight cutoff', async () => {
    currentSession = { user: { id: empUserId } }

    // Anchor clock to 2027-06-15T18:35:00Z == 2027-06-16 00:05 IST
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-06-15T18:35:00Z'))
    try {
      const pastIstReq = new Request('http://localhost/api/leaves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leaveTypeId,
          startDate: '2027-06-15',
          endDate: '2027-06-15',
          reason: 'Should fail after IST midnight',
        }),
      })
      const pastRes = await leavesPOST(pastIstReq)
      expect(pastRes.status).toBe(400)

      // Concurrent overlapping leave submissions on 2027-06-21 (Monday)
      const makeFutureReq = () =>
        new Request('http://localhost/api/leaves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            leaveTypeId,
            startDate: '2027-06-21',
            endDate: '2027-06-21',
            reason: 'Concurrent leave race test',
          }),
        })
      const [l1, l2] = await Promise.all([leavesPOST(makeFutureReq()), leavesPOST(makeFutureReq())])
      expect([l1.status, l2.status].sort((a, b) => a - b)).toEqual([201, 409])
    } finally {
      vi.useRealTimers()
    }
  })

  it('LOGIC-04: concurrent DELETE /api/payroll/adjustments/[id] produces one 200, one 409, and one AuditLog', async () => {
    currentSession = { user: { id: adminId } }
    const prevDemoFlag = process.env.ENABLE_DEMO_MODULES
    process.env.ENABLE_DEMO_MODULES = 'true'
    try {
      const makeDelReq = () =>
        new Request(`http://localhost/api/payroll/adjustments/${adjRaceId}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Drop duplicate adjustment' }),
        })
      const [d1, d2] = await Promise.all([
        adjustmentDELETE(makeDelReq(), { params: Promise.resolve({ id: adjRaceId }) }),
        adjustmentDELETE(makeDelReq(), { params: Promise.resolve({ id: adjRaceId }) }),
      ])
      expect([d1.status, d2.status].sort((a, b) => a - b)).toEqual([200, 409])
      const adj = await db.payrollAdjustment.findUniqueOrThrow({ where: { id: adjRaceId } })
      expect(adj.status).toBe('DROPPED')
      const logs = await db.auditLog.findMany({ where: { entityId: adjRaceId } })
      expect(logs).toHaveLength(1)
    } finally {
      process.env.ENABLE_DEMO_MODULES = prevDemoFlag
    }
  })

  it('LOGIC-05: PATCH /api/attendance resets otMinutes on non-working overrides, preserves OT on PRESENT, and blocks locked payroll month', async () => {
    currentSession = { user: { id: adminId } }
    await db.attendance.create({
      data: {
        id: attId,
        employeeId: empId,
        companyId: compId,
        date: new Date('2026-06-10T00:00:00Z'),
        status: 'PRESENT',
        otMinutes: 90,
        source: 'WEB',
      },
    })

    // PRESENT override preserves otMinutes
    const resPresent = await attendancePATCH(
      new Request(`http://localhost/api/attendance?id=${attId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PRESENT', reason: 'Confirm present' }),
      })
    )
    expect(resPresent.status).toBe(200)
    expect((await db.attendance.findUniqueOrThrow({ where: { id: attId } })).otMinutes).toBe(90)

    // ABSENT override zeroes stale otMinutes
    const resAbsent = await attendancePATCH(
      new Request(`http://localhost/api/attendance?id=${attId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'ABSENT', reason: 'Mark absent' }),
      })
    )
    expect(resAbsent.status).toBe(200)
    const afterAbsent = await db.attendance.findUniqueOrThrow({ where: { id: attId } })
    expect(afterAbsent.otMinutes).toBe(0)
    expect(afterAbsent.isLop).toBe(true)

    // LOCKED payroll run blocks PATCH /api/attendance with 409
    const run = await db.payrollRun.create({
      data: {
        companyId: compId,
        month: 6,
        year: 2026,
        status: 'LOCKED',
        runById: adminId,
      },
    })
    try {
      const resLocked = await attendancePATCH(
        new Request(`http://localhost/api/attendance?id=${attId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'PRESENT', reason: 'Blocked by lock' }),
        })
      )
      expect(resLocked.status).toBe(409)
    } finally {
      await db.payrollRun.delete({ where: { id: run.id } })
    }
  })

  it('OPT-01B.1 Item 2: DELETE adjustment competing with POST /api/payroll and PATCH finalization preserves consistency and audit', async () => {
    currentSession = { user: { id: adminId } }
    const prevDemoFlag = process.env.ENABLE_DEMO_MODULES
    process.env.ENABLE_DEMO_MODULES = 'true'
    try {
      const adjPostId = `${suffix}_adj_post`
      await db.payrollAdjustment.create({
        data: {
          id: adjPostId,
          companyId: compId,
          employeeId: empId,
          creditDays: new Prisma.Decimal('1.00'),
          amount: new Prisma.Decimal('750.00'),
          type: 'ADDITION',
          reason: 'Concurrent POST vs DELETE race',
          status: 'PENDING',
          targetMonth: 4,
          targetYear: 2026,
        },
      })

      await db.statutoryProfile.create({
        data: {
          employeeId: empId,
          pfApplicable: false,
          esiApplicable: false,
          ptState: 'TN',
          tdsRegime: 'NEW',
        },
      })

      // Ensure an active salary structure exists for April 2026
      await db.salaryStructure.create({
        data: {
          companyId: compId,
          employeeId: empId,
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          components: {
            create: [
              {
                name: 'BASIC',
                code: 'BASIC',
                type: 'EARNING',
                amount: new Prisma.Decimal('30000.00'),
              },
            ],
          },
        },
      })

      // Seed full-month PRESENT attendance for April 2026 (non-Sundays)
      const aprilDays: Array<{
        employeeId: string
        companyId: string
        date: Date
        status: string
        source: string
      }> = []
      for (let d = 1; d <= 30; d++) {
        const dt = new Date(Date.UTC(2026, 3, d))
        if (dt.getUTCDay() !== 0) {
          aprilDays.push({
            employeeId: empId,
            companyId: compId,
            date: dt,
            status: 'PRESENT',
            source: 'WEB',
          })
        }
      }
      await db.attendance.createMany({ data: aprilDays })

      const delReq = new Request(`http://localhost/api/payroll/adjustments/${adjPostId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Drop concurrently with payroll run' }),
      })
      const postReq = new Request('http://localhost/api/payroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: compId, month: 4, year: 2026 }),
      })

      const [delRes, postRes] = await Promise.all([
        adjustmentDELETE(delReq, { params: Promise.resolve({ id: adjPostId }) }),
        payrollPOST(postReq),
      ])

      const adjAfter = await db.payrollAdjustment.findUniqueOrThrow({ where: { id: adjPostId } })
      const dropAudits = await db.auditLog.findMany({
        where: { entityId: adjPostId, action: 'ADJUSTMENT_DROP' },
      })
      const aprilRun = await db.payrollRun.findUnique({
        where: { companyId_month_year: { companyId: compId, month: 4, year: 2026 } },
        include: { lines: true },
      })

      if (delRes.status === 200) {
        // DELETE won: dropped adjustment must NEVER be marked APPLIED or included in a committed PayrollLine
        expect([200, 409]).toContain(postRes.status)
        expect(adjAfter.status).toBe('DROPPED')
        expect(adjAfter.appliedRunId).toBeNull()
        expect(dropAudits).toHaveLength(1)
        if (aprilRun) {
          const line = aprilRun.lines.find((l) => l.employeeId === empId)
          expect(line).toBeDefined()
          expect(new Prisma.Decimal(line!.gross.toString()).toFixed(2)).toBe('30000.00')
        }
      } else {
        // POST won: DELETE must fail, adjustment stays APPLIED to the run, and zero DROP audit is written
        expect(postRes.status).toBe(200)
        expect([400, 409]).toContain(delRes.status)
        expect(adjAfter.status).toBe('APPLIED')
        expect(adjAfter.appliedRunId).toBe(aprilRun!.id)
        expect(dropAudits).toHaveLength(0)
        const line = aprilRun!.lines.find((l) => l.employeeId === empId)
        expect(new Prisma.Decimal(line!.gross.toString()).toFixed(2)).toBe('30750.00')
      }

      // Now verify finalized (LOCKED -> PROCESSED) payroll cannot lose applied adjustments
      let finalRun = aprilRun
      let finalAdjId = adjPostId
      if (delRes.status === 200) {
        if (finalRun) {
          await db.payrollLine.deleteMany({ where: { runId: finalRun.id } })
          await db.payroll.deleteMany({ where: { employeeId: empId, month: 4, year: 2026 } })
          await db.payrollRun.delete({ where: { id: finalRun.id } })
        }
        finalAdjId = `${suffix}_adj_final`
        await db.payrollAdjustment.create({
          data: {
            id: finalAdjId,
            companyId: compId,
            employeeId: empId,
            creditDays: new Prisma.Decimal('1.00'),
            amount: new Prisma.Decimal('500.00'),
            type: 'ADDITION',
            reason: 'Finalization protection test',
            status: 'PENDING',
            targetMonth: 4,
            targetYear: 2026,
          },
        })
        const retryPost = await payrollPOST(
          new Request('http://localhost/api/payroll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ companyId: compId, month: 4, year: 2026 }),
          })
        )
        expect(retryPost.status).toBe(200)
        finalRun = await db.payrollRun.findUniqueOrThrow({
          where: { companyId_month_year: { companyId: compId, month: 4, year: 2026 } },
          include: { lines: true },
        })
      }

      const lockRes = await payrollPATCH(
        new Request(`http://localhost/api/payroll?runId=${finalRun!.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'LOCKED' }),
        })
      )
      expect(lockRes.status).toBe(200)

      // Compete DELETE on finalAdjId against LOCKED -> PROCESSED finalization
      const [delFinalRes, procRes] = await Promise.all([
        adjustmentDELETE(
          new Request(`http://localhost/api/payroll/adjustments/${finalAdjId}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: 'Attempt drop during finalization' }),
          }),
          { params: Promise.resolve({ id: finalAdjId }) }
        ),
        payrollPATCH(
          new Request(`http://localhost/api/payroll?runId=${finalRun!.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'PROCESSED' }),
          })
        ),
      ])

      expect([400, 409]).toContain(delFinalRes.status)
      expect(procRes.status).toBe(200)
      const adjFinalAfter = await db.payrollAdjustment.findUniqueOrThrow({ where: { id: finalAdjId } })
      expect(adjFinalAfter.status).toBe('APPLIED')
      expect(adjFinalAfter.appliedRunId).toBe(finalRun!.id)
      expect(
        await db.auditLog.count({ where: { entityId: finalAdjId, action: 'ADJUSTMENT_DROP' } })
      ).toBe(0)
    } finally {
      process.env.ENABLE_DEMO_MODULES = prevDemoFlag
    }
  })

  it('OPT-01B.1 Item 3: verifies all 5 non-working overrides zero OT, working overrides preserve OT, leave balance revalidation after lock, and IST boundaries', async () => {
    currentSession = { user: { id: adminId } }

    // 1. All 5 non-working overrides zero stale otMinutes; working statuses preserve legitimate OT
    for (const workingStatus of ['PRESENT', 'WFH', 'HALF_DAY'] as const) {
      await db.attendance.update({ where: { id: attId }, data: { otMinutes: 90 } })
      const resWork = await attendancePATCH(
        new Request(`http://localhost/api/attendance?id=${attId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: workingStatus, reason: `Verify ${workingStatus} preserves OT` }),
        })
      )
      expect(resWork.status).toBe(200)
      expect((await db.attendance.findUniqueOrThrow({ where: { id: attId } })).otMinutes).toBe(90)
    }

    for (const nonWorkingStatus of ['ABSENT', 'LOP', 'LEAVE', 'HOLIDAY', 'WEEK_OFF'] as const) {
      await db.attendance.update({ where: { id: attId }, data: { otMinutes: 90 } })
      const resNonWork = await attendancePATCH(
        new Request(`http://localhost/api/attendance?id=${attId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nonWorkingStatus, reason: `Verify ${nonWorkingStatus} zeroes OT` }),
        })
      )
      expect(resNonWork.status).toBe(200)
      expect((await db.attendance.findUniqueOrThrow({ where: { id: attId } })).otMinutes).toBe(0)
    }

    // 2. IST month boundary on attendance lock: 2026-06-30T18:35:00Z == 2026-07-01 00:05 IST (July)
    //    while June (6/2026) is LOCKED and July (7/2026) is unlocked.
    const julyBoundaryAttId = `${suffix}_att_ist`
    await db.attendance.create({
      data: {
        id: julyBoundaryAttId,
        employeeId: empId,
        companyId: compId,
        date: new Date('2026-06-30T18:35:00Z'),
        status: 'PRESENT',
        otMinutes: 30,
        source: 'WEB',
      },
    })
    const juneRun = await db.payrollRun.create({
      data: {
        companyId: compId,
        month: 6,
        year: 2026,
        status: 'LOCKED',
        runById: adminId,
      },
    })
    try {
      const juneRes = await attendancePATCH(
        new Request(`http://localhost/api/attendance?id=${attId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'PRESENT', reason: 'June locked' }),
        })
      )
      expect(juneRes.status).toBe(409)

      const julyRes = await attendancePATCH(
        new Request(`http://localhost/api/attendance?id=${julyBoundaryAttId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'WFH', reason: 'July IST unlocked' }),
        })
      )
      expect(julyRes.status).toBe(200)
    } finally {
      await db.payrollRun.delete({ where: { id: juneRun.id } })
    }

    // 3. Leave eligibility & balance revalidation after advisory lock + IST pre-midnight boundary
    currentSession = { user: { id: empUserId } }
    const tightLtId = `${suffix}_lt_tight`
    await db.leaveType.create({
      data: {
        id: tightLtId,
        companyId: compId,
        name: `Tight ${suffix}`,
        daysPerYear: 1,
        isUnpaid: false,
      },
    })
    await db.leaveBalance.create({
      data: {
        employeeId: empId,
        leaveTypeId: tightLtId,
        year: 2027,
        credited: new Prisma.Decimal('1.00'),
      },
    })

    vi.useFakeTimers({ toFake: ['Date'] })
    // 2027-06-15T18:25:00Z == 2027-06-15 23:55 IST (still same IST day)
    vi.setSystemTime(new Date('2027-06-15T18:25:00Z'))
    try {
      const preMidnightRes = await leavesPOST(
        new Request('http://localhost/api/leaves', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            leaveTypeId,
            startDate: '2027-06-15',
            endDate: '2027-06-15',
            reason: 'Allowed before IST midnight',
          }),
        })
      )
      expect(preMidnightRes.status).toBe(201)

      // Two concurrent non-overlapping 1-day requests against a 1.00-day balance:
      // advisory lock serializes them so balance revalidation rejects the second with 400.
      const [bal1, bal2] = await Promise.all([
        leavesPOST(
          new Request('http://localhost/api/leaves', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              leaveTypeId: tightLtId,
              startDate: '2027-06-22',
              endDate: '2027-06-22',
              reason: 'Concurrent balance test 1',
            }),
          })
        ),
        leavesPOST(
          new Request('http://localhost/api/leaves', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              leaveTypeId: tightLtId,
              startDate: '2027-06-23',
              endDate: '2027-06-23',
              reason: 'Concurrent balance test 2',
            }),
          })
        ),
      ])
      expect([bal1.status, bal2.status].sort((a, b) => a - b)).toEqual([201, 400])
      const tightReqs = await db.leaveRequest.findMany({
        where: { employeeId: empId, leaveTypeId: tightLtId },
      })
      expect(tightReqs).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
