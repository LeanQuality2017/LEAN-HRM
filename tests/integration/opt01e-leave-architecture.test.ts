import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma, PrismaClient } from '@prisma/client'

const authState = vi.hoisted(() => ({
  current: {
    userId: '',
    role: 'SUPER_ADMIN',
    employeeId: null as string | null,
    email: 'admin@unihr.test',
    name: 'Test Admin',
  },
}))

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({
    user: {
      id: authState.current.userId,
      role: authState.current.role,
      employeeId: authState.current.employeeId,
      email: authState.current.email,
      name: authState.current.name,
    },
  })),
}))

vi.mock('@/lib/api-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-auth')>('@/lib/api-auth')
  return {
    ...actual,
    requireAuth: async (allowedRoles?: string[]) => {
      if (allowedRoles && !allowedRoles.includes(authState.current.role)) {
        throw new actual.ApiError(403, 'Forbidden')
      }
      return authState.current
    },
  }
})

import { POST as postLeave } from '@/app/api/leaves/route'
import { PATCH as patchLeave } from '@/app/api/leaves/[id]/route'
import { executeLeaveReviewTransition } from '@/lib/leave'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)(
  'OPT-01E Leave Review Architecture & Characterization (unihr_test)',
  () => {
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
    const suffix = `opt1e_lv_${Date.now().toString().slice(-6)}`
    const createdCompanyIds: string[] = []
    const createdUserIds: string[] = []
    const createdEmployeeIds: string[] = []

    let compId = ''
    let saUserId = ''
    let caUserId = ''
    let empUserId = ''
    let empId = ''
    let clId = ''
    let slId = ''

    const makeReq = (url: string, method: string, body?: unknown) =>
      new Request(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })

    async function applyLeave(leaveTypeId: string, startDate: string, endDate: string, reason: string) {
      authState.current = {
        userId: empUserId,
        role: 'EMPLOYEE',
        employeeId: empId,
        email: `emp_${suffix}@test.local`,
        name: 'Emp OPT1E',
      }
      const res = await postLeave(
        makeReq('http://localhost/api/leaves', 'POST', { leaveTypeId, startDate, endDate, reason })
      )
      expect(res.status).toBe(201)
      return (await res.json()).data.id as string
    }

    const cleanupTestData = async () => {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
      await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
      await prisma.attendance.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
      await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
      await prisma.leaveType.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.calendarOverride.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.payrollRun.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.userCompanyScope.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
      await prisma.employee.updateMany({
        where: { id: { in: createdEmployeeIds } },
        data: { managerId: null },
      })
      await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    }

    beforeAll(async () => {
      try {
      const comp = await prisma.company.create({
        data: {
          name: `OPT1E Leave Comp ${suffix}`,
          code: `O1EL_${suffix}`,
          timezone: 'Asia/Kolkata',
          weeklyOffDays: [0],
          mixedLeaveSandwichPolicy: 'PRECEDING',
        },
      })
      compId = comp.id
      createdCompanyIds.push(compId)

      const sa = await prisma.user.create({
        data: {
          email: `sa_${suffix}@test.local`,
          name: 'SA OPT1E',
          passwordHash: 'hashed',
          role: 'SUPER_ADMIN',
          isActive: true,
        },
      })
      saUserId = sa.id
      createdUserIds.push(sa.id)

      const ca = await prisma.user.create({
        data: {
          email: `ca_${suffix}@test.local`,
          name: 'CA OPT1E',
          passwordHash: 'hashed',
          role: 'COMPANY_ADMIN',
          isActive: true,
          companyScopes: { create: [{ companyId: compId }] },
        },
      })
      caUserId = ca.id
      createdUserIds.push(ca.id)

      const empU = await prisma.user.create({
        data: {
          email: `emp_${suffix}@test.local`,
          name: 'Emp OPT1E',
          passwordHash: 'hashed',
          role: 'EMPLOYEE',
          isActive: true,
        },
      })
      empUserId = empU.id
      createdUserIds.push(empU.id)

      const emp = await prisma.employee.create({
        data: {
          userId: empU.id,
          employeeCode: `ELV-${suffix}`,
          designation: 'Engineer',
          status: 'ACTIVE',
          assignments: { create: { companyId: compId, isPrimary: true, isActive: true } },
        },
      })
      empId = emp.id
      createdEmployeeIds.push(emp.id)

      const cl = await prisma.leaveType.create({
        data: { companyId: compId, name: `CL ${suffix}`, daysPerYear: 40, isUnpaid: false },
      })
      const sl = await prisma.leaveType.create({
        data: { companyId: compId, name: `SL ${suffix}`, daysPerYear: 40, isUnpaid: false },
      })
      clId = cl.id
      slId = sl.id

      await prisma.leaveBalance.createMany({
        data: [
          {
            employeeId: empId,
            leaveTypeId: clId,
            year: 2027,
            credited: new Prisma.Decimal('40.00'),
            used: new Prisma.Decimal('0.00'),
          },
          {
            employeeId: empId,
            leaveTypeId: slId,
            year: 2027,
            credited: new Prisma.Decimal('40.00'),
            used: new Prisma.Decimal('0.00'),
          },
        ],
      })

      // Configure Saturdays as HOLIDAY for May/June/July/August 2027 so no UNCONFIGURED_SATURDAYS block
      await prisma.calendarOverride.createMany({
        data: [
          { companyId: compId, date: new Date('2027-05-08T00:00:00Z'), type: 'HOLIDAY' },
          { companyId: compId, date: new Date('2027-06-05T00:00:00Z'), type: 'HOLIDAY' },
          { companyId: compId, date: new Date('2027-06-12T00:00:00Z'), type: 'HOLIDAY' },
          { companyId: compId, date: new Date('2027-07-03T00:00:00Z'), type: 'HOLIDAY' },
          { companyId: compId, date: new Date('2027-08-07T00:00:00Z'), type: 'HOLIDAY' },
        ],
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
        await prisma.$disconnect()
      }
    }, 30_000)

    it('1) PENDING -> APPROVED handles deduction drift 409 -> confirmed 200 with snapshots, balances, attendance, notification & audit', async () => {
      // Submit Monday SL first (no Friday leave yet), then submit & approve Friday CL
      const monId = await applyLeave(slId, '2027-05-10', '2027-05-10', 'Monday SL')
      const friId = await applyLeave(clId, '2027-05-07', '2027-05-07', 'Friday CL')

      const punches = {
        checkIn: new Date('2027-05-10T04:00:00Z'),
        checkOut: new Date('2027-05-10T08:00:00Z'),
      }
      await prisma.attendance.createMany({
        data: [
          { employeeId: empId, companyId: compId, date: new Date('2027-05-07T00:00:00Z'), status: 'ABSENT', isLop: true, source: 'MANUAL' },
          { employeeId: empId, companyId: compId, date: new Date('2027-05-10T00:00:00Z'), status: 'HALF_DAY', isLop: true,
            lateMinutes: 20, earlyExitMinutes: 15, otMinutes: 5, source: 'MANUAL', ...punches },
        ],
      })

      // Approve Friday first (1.00d CL)
      authState.current = {
        userId: caUserId,
        role: 'COMPANY_ADMIN',
        employeeId: null,
        email: `ca_${suffix}@test.local`,
        name: 'CA OPT1E',
      }
      let friApprove = await patchLeave(
        makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'APPROVED' }),
        { params: Promise.resolve({ id: friId }) }
      )
      if (friApprove.status === 409) {
        const friDrift = await friApprove.json()
        friApprove = await patchLeave(
          makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', {
            status: 'APPROVED',
            confirmRevisedDeduction: true,
            expectedBreakdownHash: friDrift.revised.breakdownHash,
          }),
          { params: Promise.resolve({ id: friId }) }
        )
      }
      expect(friApprove.status).toBe(200)

      // Approve Monday without confirmation -> 409 DEDUCTION_DRIFT_CONFIRMATION_REQUIRED
      // (At submission Friday was PENDING, now Friday is APPROVED so PRECEDING charges 2 sandwich days to CL)
      const monDrift = await patchLeave(
        makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'APPROVED' }),
        { params: Promise.resolve({ id: monId }) }
      )
      expect(monDrift.status).toBe(409)
      const driftBody = await monDrift.json()
      expect(driftBody.code).toBe('DEDUCTION_DRIFT_CONFIRMATION_REQUIRED')
      expect(driftBody.revised.externalDeductions.length).toBe(1)
      expect(driftBody.revised.externalDeductions[0].days).toBe('2.00')

      // Confirm with expectedBreakdownHash -> 200
      const monConfirm = await patchLeave(
        makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', {
          status: 'APPROVED',
          confirmRevisedDeduction: true,
          expectedBreakdownHash: driftBody.revised.breakdownHash,
          comment: 'Confirmed sandwich',
        }),
        { params: Promise.resolve({ id: monId }) }
      )
      expect(monConfirm.status).toBe(200)
      const monJson = await monConfirm.json()
      expect(monJson.ok).toBe(true)
      expect(monJson.data.status).toBe('APPROVED')
      expect(monJson.data.deductibleDays).toBe('1.00')

      const storedMon = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: monId } })
      expect(storedMon.mixedPolicySnapshot).toBe('PRECEDING')
      expect(storedMon.sandwichAttributedDates).toEqual(['2027-05-08', '2027-05-09'])
      expect(storedMon.deductionBreakdown).toBeTruthy()

      const clBal = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
      })
      const slBal = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: slId, year: 2027 } },
      })
      expect(clBal.used.toFixed(2)).toBe('3.00') // 1.00 own + 2.00 external sandwich
      expect(slBal.used.toFixed(2)).toBe('1.00')

      const attMon = await prisma.attendance.findUniqueOrThrow({
        where: {
          employeeId_companyId_date: {
            employeeId: empId,
            companyId: compId,
            date: new Date('2027-05-10T00:00:00Z'),
          },
        },
      })
      expect(attMon).toMatchObject({
        status: 'LEAVE', isLop: false, lateMinutes: 0, earlyExitMinutes: 0, otMinutes: 0, ...punches,
      })
      expect(await prisma.attendance.findFirstOrThrow({
        where: { employeeId: empId, companyId: compId, date: new Date('2027-05-07T00:00:00Z') },
      })).toMatchObject({ status: 'LEAVE', isLop: false })

      const notif = await prisma.notification.findFirst({
        where: { userId: empUserId, title: 'Leave approved' },
        orderBy: { createdAt: 'desc' },
      })
      expect(notif).toBeTruthy()

      const audit = await prisma.auditLog.findFirst({
        where: { entity: 'LeaveRequest', entityId: monId, action: 'LEAVE_APPROVE' },
      })
      expect(audit).toBeTruthy()
      const meta = audit?.meta ? (JSON.parse(audit.meta) as Record<string, unknown>) : null
      expect(meta?.driftConfirmed).toBe(true)
    })

    it('2) PENDING -> REJECTED leaves balances & attendance untouched and records notification + audit', async () => {
      const reqId = await applyLeave(clId, '2027-06-07', '2027-06-07', 'Reject test')
      const beforeCl = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
      })

      authState.current = {
        userId: caUserId,
        role: 'COMPANY_ADMIN',
        employeeId: null,
        email: `ca_${suffix}@test.local`,
        name: 'CA OPT1E',
      }
      const res = await patchLeave(
        makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', {
          status: 'REJECTED',
          comment: 'Project deadline',
        }),
        { params: Promise.resolve({ id: reqId }) }
      )
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.data.status).toBe('REJECTED')

      const afterCl = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
      })
      expect(afterCl.used.toFixed(2)).toBe(beforeCl.used.toFixed(2))

      const att = await prisma.attendance.findUnique({
        where: {
          employeeId_companyId_date: {
            employeeId: empId,
            companyId: compId,
            date: new Date('2027-06-07T00:00:00Z'),
          },
        },
      })
      expect(att).toBeNull()

      const notif = await prisma.notification.findFirst({
        where: { userId: empUserId, title: 'Leave rejected' },
        orderBy: { createdAt: 'desc' },
      })
      expect(notif?.message).toContain('Project deadline')

      const audit = await prisma.auditLog.findFirst({
        where: { entity: 'LeaveRequest', entityId: reqId, action: 'LEAVE_REJECT' },
      })
      expect(audit).toBeTruthy()
    })

    it('3) APPROVED -> CANCELLED reconciles via cancellation-runner & blocks when payroll is LOCKED (409)', async () => {
      const reqId = await applyLeave(clId, '2027-07-05', '2027-07-05', 'Cancel after approve')
      authState.current = {
        userId: caUserId,
        role: 'COMPANY_ADMIN',
        employeeId: null,
        email: `ca_${suffix}@test.local`,
        name: 'CA OPT1E',
      }
      const appRes = await patchLeave(
        makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', { status: 'APPROVED' }),
        { params: Promise.resolve({ id: reqId }) }
      )
      expect(appRes.status).toBe(200)

      // Lock July 2027 payroll -> cancellation must fail 409
      const lockRun = await prisma.payrollRun.create({
        data: {
          companyId: compId,
          month: 7,
          year: 2027,
          status: 'LOCKED',
          runById: saUserId,
        },
      })

      const lockedCancel = await patchLeave(
        makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', {
          status: 'CANCELLED',
          reason: 'Locked month cancel',
        }),
        { params: Promise.resolve({ id: reqId }) }
      )
      expect(lockedCancel.status).toBe(409)

      // Remove lock -> cancellation succeeds and cleans attendance + refunds balance
      await prisma.payrollRun.delete({ where: { id: lockRun.id } })

      const beforeCl = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
      })
      const cancelRes = await patchLeave(
        makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', {
          status: 'CANCELLED',
          reason: 'Plans changed',
        }),
        { params: Promise.resolve({ id: reqId }) }
      )
      expect(cancelRes.status).toBe(200)
      const cancelJson = await cancelRes.json()
      expect(cancelJson.data.status).toBe('CANCELLED')

      const afterCl = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
      })
      expect(afterCl.used.toFixed(2)).toBe(beforeCl.used.sub(1).toFixed(2))

      const att = await prisma.attendance.findUnique({
        where: {
          employeeId_companyId_date: {
            employeeId: empId,
            companyId: compId,
            date: new Date('2027-07-05T00:00:00Z'),
          },
        },
      })
      expect(att).toBeNull()

      const audit = await prisma.auditLog.findFirst({
        where: { entity: 'LeaveRequest', entityId: reqId, action: 'LEAVE_REJECT' },
      })
      expect(audit).toBeTruthy()
    })

    it('4) Concurrent APPROVE+APPROVE and APPROVE+REJECT yield 200+409 and single balance mutation', async () => {
      const req1 = await applyLeave(slId, '2027-08-09', '2027-08-09', 'Race approve+approve')
      const req2 = await applyLeave(slId, '2027-08-10', '2027-08-10', 'Race approve+reject')

      const beforeSl = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: slId, year: 2027 } },
      })

      authState.current = {
        userId: caUserId,
        role: 'COMPANY_ADMIN',
        employeeId: null,
        email: `ca_${suffix}@test.local`,
        name: 'CA OPT1E',
      }

      const [r1a, r1b] = await Promise.all([
        patchLeave(
          makeReq(`http://localhost/api/leaves/${req1}`, 'PATCH', { status: 'APPROVED' }),
          { params: Promise.resolve({ id: req1 }) }
        ),
        patchLeave(
          makeReq(`http://localhost/api/leaves/${req1}`, 'PATCH', { status: 'APPROVED' }),
          { params: Promise.resolve({ id: req1 }) }
        ),
      ])
      expect([r1a.status, r1b.status].sort()).toEqual([200, 409])

      const [r2a, r2b] = await Promise.all([
        patchLeave(
          makeReq(`http://localhost/api/leaves/${req2}`, 'PATCH', { status: 'APPROVED' }),
          { params: Promise.resolve({ id: req2 }) }
        ),
        patchLeave(
          makeReq(`http://localhost/api/leaves/${req2}`, 'PATCH', {
            status: 'REJECTED',
            comment: 'Competing reject',
          }),
          { params: Promise.resolve({ id: req2 }) }
        ),
      ])
      // If APPROVE runs first (200), REJECT can still transition APPROVED -> REJECTED (200) via cancellation reconciliation.
      // If REJECT runs first (200), APPROVE is blocked with 409. Either way, final status is REJECTED and net SL used is +1.00 (from req1 only).
      expect(r2b.status).toBe(200)
      expect([200, 409]).toContain(r2a.status)

      const afterSl = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: slId, year: 2027 } },
      })
      const req2Final = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: req2 } })
      expect(req2Final.status).toBe('REJECTED')
      expect(afterSl.used.toFixed(2)).toBe(beforeSl.used.add(1).toFixed(2))
    })

    it('5) Malformed JSON returns 400 Invalid JSON body via parseJsonBody', async () => {
      authState.current = {
        userId: caUserId,
        role: 'COMPANY_ADMIN',
        employeeId: null,
        email: `ca_${suffix}@test.local`,
        name: 'CA OPT1E',
      }
      const badReq = new Request('http://localhost/api/leaves/nonexistent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      })
      const res = await patchLeave(badReq, { params: Promise.resolve({ id: 'nonexistent' }) })
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toBe('Invalid JSON body')
    })

    it('rolls back the LOP correction, approval and paid balance together', async () => {
      const reqId = await applyLeave(clId, '2027-09-08', '2027-09-08', 'Rollback test')
      const date = new Date('2027-09-08T00:00:00Z')
      const row = await prisma.attendance.create({
        data: { employeeId: empId, companyId: compId, date, status: 'LOP', isLop: true, source: 'MANUAL' },
      })
      const balance = () => prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
      })
      const before = await balance()
      await expect(prisma.$transaction(async (tx) => {
        await executeLeaveReviewTransition(tx, {
          leaveId: reqId, employeeId: empId, leaveCompanyId: compId, actorUserId: caUserId,
          status: 'APPROVED', comment: 'Rollback test', cancelReason: '',
        })
        expect(await tx.attendance.findUniqueOrThrow({ where: { id: row.id } }))
          .toMatchObject({ status: 'LEAVE', isLop: false })
        throw new Error('abort FIN-04 approval')
      })).rejects.toThrow('abort FIN-04 approval')
      expect(await prisma.attendance.findUniqueOrThrow({ where: { id: row.id } })).toEqual(row)
      expect((await balance()).used.toFixed(2)).toBe(before.used.toFixed(2))
      expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: reqId } })).status).toBe('PENDING')
    })

    it('6) executeLeaveReviewTransition runs directly inside a Prisma transaction', async () => {
      const reqId = await applyLeave(clId, '2027-08-11', '2027-08-11', 'Direct runner test')
      const beforeCl = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
      })

      const result = await prisma.$transaction((tx) =>
        executeLeaveReviewTransition(tx, {
          leaveId: reqId,
          employeeId: empId,
          leaveCompanyId: compId,
          actorUserId: caUserId,
          status: 'APPROVED',
          comment: 'Direct runner approval',
          cancelReason: '',
        })
      )
      expect(result?.status).toBe('APPROVED')
      expect(result?.deductibleDays.toFixed(2)).toBe('1.00')

      const afterCl = await prisma.leaveBalance.findUniqueOrThrow({
        where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
      })
      expect(afterCl.used.toFixed(2)).toBe(beforeCl.used.add(1).toFixed(2))
    })
  }
)
