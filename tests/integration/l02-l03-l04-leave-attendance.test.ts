import * as audit from '@/lib/audit'
import { POST as previewLeave } from '@/app/api/leaves/preview/route'
import { contend } from './opt04j-contention'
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

import { GET as getLateMarks } from '@/app/api/attendance/late-marks/route'
import { PATCH as patchAttendance } from '@/app/api/attendance/route'
import { POST as postLeave } from '@/app/api/leaves/route'
import { PATCH as patchLeave } from '@/app/api/leaves/[id]/route'
import { POST as requestCancelLeave, PATCH as reviewCancelLeave } from '@/app/api/leaves/[id]/cancel/route'
import { LEAVE_ACCRUAL_ENTRY_TYPE } from '@/lib/constants'
import { PATCH as patchLeaveType } from '@/app/api/leave-types/[id]/route'
import { GET as getLeaveBalance } from '@/app/api/leaves/balance/route'
import { POST as runCarryForward } from '@/app/api/leave/carry-forward/route'
import { POST as postEncashment } from '@/app/api/leave/encashment/route'
import { PATCH as patchEncashment } from '@/app/api/leave/encashment/[id]/route'
import { reconcileLeaveBalanceLedger } from '@/lib/leave/accrual-runner'
import { loadAttendanceSummary } from '@/lib/payroll/inputs'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('L02 + L03 + L04 Integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `l234_${Date.now().toString().slice(-6)}`
  const createdCompanyIds: string[] = []
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []

  let compId = ''
  let saUserId = ''
  let caUserId = ''
  let empUserId = ''
  let empId = ''
  let clId = ''
  let shiftId = ''

  const makeReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  beforeAll(async () => {
    const comp = await prisma.company.create({
      data: { name: `L234 Comp ${suffix}`, code: `L234_${suffix}`, weeklyOffDays: [0] },
    })
    compId = comp.id
    createdCompanyIds.push(compId)

    const shift = await prisma.shift.create({
      data: {
        companyId: compId,
        name: `General ${suffix}`,
        startTime: '09:30',
        endTime: '18:30',
        breakMinutes: 60,
        graceMinutes: 15,
        halfDayThresholdMinutes: 240,
        isDefault: true,
      },
    })
    shiftId = shift.id

    const sa = await prisma.user.create({
      data: { email: `sa_${suffix}@test.local`, name: 'SA L234', passwordHash: 'h', role: 'SUPER_ADMIN', isActive: true },
    })
    saUserId = sa.id
    createdUserIds.push(sa.id)

    const ca = await prisma.user.create({
      data: {
        email: `ca_${suffix}@test.local`,
        name: 'CA L234',
        passwordHash: 'h',
        role: 'COMPANY_ADMIN',
        isActive: true,
        companyScopes: { create: [{ companyId: compId }] },
      },
    })
    caUserId = ca.id
    createdUserIds.push(ca.id)

    const empU = await prisma.user.create({
      data: { email: `emp_${suffix}@test.local`, name: 'Emp L234', passwordHash: 'h', role: 'EMPLOYEE', isActive: true },
    })
    empUserId = empU.id
    createdUserIds.push(empU.id)

    const emp = await prisma.employee.create({
      data: {
        userId: empU.id,
        employeeCode: `E234-${suffix}`,
        designation: 'Engineer',
        status: 'ACTIVE',
        assignments: { create: { companyId: compId, isPrimary: true, isActive: true } },
      },
    })
    empId = emp.id
    createdEmployeeIds.push(emp.id)

    const cl = await prisma.leaveType.create({
      data: { companyId: compId, name: `CL ${suffix}`, daysPerYear: 18, isUnpaid: false },
    })
    clId = cl.id

    await prisma.leaveBalance.create({
      data: {
        employeeId: empId,
        leaveTypeId: clId,
        year: 2026,
        credited: new Prisma.Decimal('12.00'),
        used: new Prisma.Decimal('0.00'),
      },
    })
    await prisma.leaveBalance.create({
      data: {
        employeeId: empId,
        leaveTypeId: clId,
        year: 2027,
        credited: new Prisma.Decimal('12.00'),
        used: new Prisma.Decimal('0.00'),
      },
    })
  })

  afterAll(async () => {
    await prisma.leaveAccrualLedger.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.leaveEncashmentRequest.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.attendance.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.calendarOverride.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.leaveType.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.shift.deleteMany({ where: { id: shiftId } })
    await prisma.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.userCompanyScope.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    await prisma.$disconnect()
  })

  it('L02: tracks 3 late marks -> 0.50 LOP, recalculates on attendance correction, and respects payroll locks', async () => {
    // Seed 3 LATE rows + 1 HALF_DAY in March 2026
    const a1 = await prisma.attendance.create({
      data: { employeeId: empId, companyId: compId, date: new Date('2026-03-02T00:00:00Z'), status: 'LATE', lateMinutes: 15 },
    })
    await prisma.attendance.create({
      data: { employeeId: empId, companyId: compId, date: new Date('2026-03-03T00:00:00Z'), status: 'LATE', lateMinutes: 20 },
    })
    await prisma.attendance.create({
      data: { employeeId: empId, companyId: compId, date: new Date('2026-03-04T00:00:00Z'), status: 'LATE', lateMinutes: 10 },
    })
    await prisma.attendance.create({
      data: { employeeId: empId, companyId: compId, date: new Date('2026-03-05T00:00:00Z'), status: 'HALF_DAY', isLop: true },
    })

    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const lmRes = await getLateMarks(makeReq(`http://localhost/api/attendance/late-marks?companyId=${compId}&year=2026&month=3`, 'GET'))
    expect(lmRes.status).toBe(200)
    const lmJson = await lmRes.json()
    expect(lmJson.data.eligibleLateCount).toBe(3)
    expect(lmJson.data.halfDayDeductionsCount).toBe(1)
    expect(lmJson.data.lateMarkLopDays).toBe('0.50')

    // Verify loadAttendanceSummary includes 0.50 (HALF_DAY) + 0.50 (3 late marks) = 1.00 LOP
    const summary1 = await prisma.$transaction((tx) =>
      loadAttendanceSummary(tx, {
        employeeId: empId,
        companyId: compId,
        monthStart: new Date('2026-03-01T00:00:00Z'),
        monthEnd: new Date('2026-03-31T23:59:59Z'),
        timeZone: 'Asia/Kolkata',
      })
    )
    expect(summary1.lopDays.toFixed(2)).toBe('1.00')

    // Authorized correction of one LATE row to PRESENT -> recalculates to 2 late marks -> 0.00 late-mark LOP
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const fixRes = await patchAttendance(
      makeReq(`http://localhost/api/attendance?id=${a1.id}`, 'PATCH', { status: 'PRESENT', note: 'Approved late waiver' })
    )
    expect(fixRes.status).toBe(200)

    const summary2 = await prisma.$transaction((tx) =>
      loadAttendanceSummary(tx, {
        employeeId: empId,
        companyId: compId,
        monthStart: new Date('2026-03-01T00:00:00Z'),
        monthEnd: new Date('2026-03-31T23:59:59Z'),
        timeZone: 'Asia/Kolkata',
      })
    )
    expect(summary2.lopDays.toFixed(2)).toBe('0.50')

    // Locked payroll period blocks attendance correction
    await prisma.payrollRun.create({
      data: {
        companyId: compId,
        month: 3,
        year: 2026,
        status: 'PROCESSED',
      },
    })
    const lockedRes = await patchAttendance(
      makeReq(`http://localhost/api/attendance?id=${a1.id}`, 'PATCH', { status: 'LATE' })
    )
    expect(lockedRes.status).toBe(409)
  })

  it('L03: employee cancels pending leave, requests approved cancellation, and preserves genuine punches on reconciliation', async () => {
    // 1. Pending leave cancellation
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const pendRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clId,
        startDate: '2027-07-05',
        endDate: '2027-07-05',
        reason: 'Personal',
      })
    )
    expect(pendRes.status).toBe(201)
    const pendId = (await pendRes.json()).data.id as string

    const cancelPend = await requestCancelLeave(
      makeReq(`http://localhost/api/leaves/${pendId}/cancel`, 'POST', { reason: 'Plans changed' }),
      { params: Promise.resolve({ id: pendId }) }
    )
    expect(cancelPend.status).toBe(200)
    const pendDb = await prisma.leaveRequest.findUnique({ where: { id: pendId } })
    expect(pendDb?.status).toBe('CANCELLED')
    expect(pendDb?.cancellationReason).toBe('Plans changed')

    // 2. Approved leave cancellation + attendance reconciliation preserving genuine punches
    const appLeaveRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clId,
        startDate: '2027-07-07',
        endDate: '2027-07-08',
        reason: 'Two day leave',
      })
    )
    expect(appLeaveRes.status).toBe(201)
    const appId = (await appLeaveRes.json()).data.id as string

    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    expect(
      (
        await patchLeave(
          makeReq(`http://localhost/api/leaves/${appId}`, 'PATCH', { status: 'APPROVED' }),
          { params: Promise.resolve({ id: appId }) }
        )
      ).status
    ).toBe(200)

    // Simulate a genuine biometric punch on 2027-07-08 (e.g. employee came in on day 2)
    await prisma.attendance.update({
      where: {
        employeeId_companyId_date: {
          employeeId: empId,
          companyId: compId,
          date: new Date('2027-07-08T00:00:00Z'),
        },
      },
      data: {
        checkIn: new Date('2027-07-08T04:00:00.000Z'),
        checkOut: new Date('2027-07-08T13:00:00.000Z'),
        source: 'BIOMETRIC',
      },
    })

    // Employee requests cancellation
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const reqCancel = await requestCancelLeave(
      makeReq(`http://localhost/api/leaves/${appId}/cancel`, 'POST', { reason: 'Returned to work' }),
      { params: Promise.resolve({ id: appId }) }
    )
    expect(reqCancel.status).toBe(200)

    // Concurrent approval of cancellation -> one 200, one 409
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const [r1, r2] = await Promise.all([
      reviewCancelLeave(
        makeReq(`http://localhost/api/leaves/${appId}/cancel`, 'PATCH', { action: 'APPROVE' }),
        { params: Promise.resolve({ id: appId }) }
      ),
      reviewCancelLeave(
        makeReq(`http://localhost/api/leaves/${appId}/cancel`, 'PATCH', { action: 'APPROVE' }),
        { params: Promise.resolve({ id: appId }) }
      ),
    ])
    expect([r1.status, r2.status].sort()).toEqual([200, 409])

    // Balance restored to 0.00 used
    const bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('0.00')

    // 2027-07-07 (no punches) deleted; 2027-07-08 (genuine punches) preserved & reclassified to PRESENT!
    const attDay1 = await prisma.attendance.findUnique({
      where: { employeeId_companyId_date: { employeeId: empId, companyId: compId, date: new Date('2027-07-07T00:00:00Z') } },
    })
    const attDay2 = await prisma.attendance.findUnique({
      where: { employeeId_companyId_date: { employeeId: empId, companyId: compId, date: new Date('2027-07-08T00:00:00Z') } },
    })
    expect(attDay1).toBeNull()
    expect(attDay2?.status).toBe('PRESENT')
    expect(attDay2?.checkIn).not.toBeNull()
  })

  it('L04: Super Admin controls eligibility, carry-forward is idempotent (1/mo, max 6/yr), and encashment deducts safely', async () => {
    // Company Admin blocked from setting carry-forward/encashment eligibility
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const caDeny = await patchLeaveType(
      makeReq(`http://localhost/api/leave-types/${clId}`, 'PATCH', { isCarryForwardEligible: true, isEncashable: true }),
      { params: Promise.resolve({ id: clId }) }
    )
    expect(caDeny.status).toBe(403)

    // Super Admin enables both
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const saAllow = await patchLeaveType(
      makeReq(`http://localhost/api/leave-types/${clId}`, 'PATCH', { isCarryForwardEligible: true, isEncashable: true }),
      { params: Promise.resolve({ id: clId }) }
    )
    expect(saAllow.status).toBe(200)

    // Run carry forward for 2026-04 twice -> credits 1.00 once, repeat skips!
    const cf1 = await runCarryForward(
      makeReq('http://localhost/api/leave/carry-forward', 'POST', { companyId: compId, year: 2026, month: 4 })
    )
    expect(cf1.status).toBe(200)
    expect((await cf1.json()).data.totalDaysCredited).toBe('1.00')

    const cf2 = await runCarryForward(
      makeReq('http://localhost/api/leave/carry-forward', 'POST', { companyId: compId, year: 2026, month: 4 })
    )
    expect(cf2.status).toBe(200)
    expect((await cf2.json()).data.totalDaysCredited).toBe('0.00')

    // Run 6 more months in 2026 leave year -> total carriedForward caps at 6.00!
    for (const m of [5, 6, 7, 8, 9, 10]) {
      const r = await runCarryForward(
        makeReq('http://localhost/api/leave/carry-forward', 'POST', { companyId: compId, year: 2026, month: m })
      )
      expect(r.status).toBe(200)
    }

    let bal2026 = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2026 } },
    })
    expect(bal2026?.carriedForward.toFixed(2)).toBe('6.00')
    // Reclassification moved 6.00 from credited; total entitlement remains 12.00
    expect(bal2026?.credited.toFixed(2)).toBe('6.00')

    // Employee requests 2.00 days encashment
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const encRes = await postEncashment(
      makeReq('http://localhost/api/leave/encashment', 'POST', {
        leaveTypeId: clId,
        days: 2,
        reason: 'Annual leave encashment',
      })
    )
    expect(encRes.status).toBe(201)
    const encId = (await encRes.json()).data.id as string

    // Concurrent approval -> one 200, one 409; encashed = 2.00
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const [e1, e2] = await Promise.all([
      patchEncashment(
        makeReq(`http://localhost/api/leave/encashment/${encId}`, 'PATCH', { action: 'APPROVE' }),
        { params: Promise.resolve({ id: encId }) }
      ),
      patchEncashment(
        makeReq(`http://localhost/api/leave/encashment/${encId}`, 'PATCH', { action: 'APPROVE' }),
        { params: Promise.resolve({ id: encId }) }
      ),
    ])
    expect([e1.status, e2.status].sort()).toEqual([200, 409])

    bal2026 = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2026 } },
    })
    expect(bal2026?.encashed.toFixed(2)).toBe('2.00')
  })

  it('L04 + L03 + L02 closure: 1 earned day across months, competing encashments, assignment/type deactivation, mandatory cancel reason, and isolation', async () => {
    // 1. Create a second leave type with ONLY 1.00 credited and 0 further accrual
    const sl = await prisma.leaveType.create({
      data: {
        companyId: compId,
        name: `SL Closure ${suffix}`,
        daysPerYear: 12,
        isUnpaid: false,
        isCarryForwardEligible: true,
        isEncashable: true,
      },
    })
    await prisma.leaveBalance.create({
      data: {
        employeeId: empId,
        leaveTypeId: sl.id,
        year: 2026,
        credited: new Prisma.Decimal('1.00'),
        used: new Prisma.Decimal('0.00'),
      },
    })

    // Out-of-order + concurrent carry-forward on 1.00 earned day across 3 months -> MUST credit 1.00 total, NEVER 3.00!
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const [cfA, cfB] = await Promise.all([
      runCarryForward(makeReq('http://localhost/api/leave/carry-forward', 'POST', { companyId: compId, year: 2026, month: 6 })),
      runCarryForward(makeReq('http://localhost/api/leave/carry-forward', 'POST', { companyId: compId, year: 2026, month: 5 })),
    ])
    expect(cfA.status).toBe(200)
    expect(cfB.status).toBe(200)
    const cfC = await runCarryForward(makeReq('http://localhost/api/leave/carry-forward', 'POST', { companyId: compId, year: 2026, month: 4 }))
    expect(cfC.status).toBe(200)

    const slBalAfterCf = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: sl.id, year: 2026 } },
    })
    expect(slBalAfterCf?.carriedForward.toFixed(2)).toBe('1.00')
    expect(slBalAfterCf?.credited.toFixed(2)).toBe('0.00')

    // Balance API must report 1 earned-carried day as 1.00 spendable, never 2.00
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const balRes = await getLeaveBalance(makeReq('http://localhost/api/leaves/balance?year=2026', 'GET'))
    expect(balRes.status).toBe(200)
    const slApiBal = (await balRes.json()).data.find(
      (row: { leaveTypeId: string }) => row.leaveTypeId === sl.id
    )
    expect(slApiBal?.credited).toBe('0.00')
    expect(slApiBal?.carriedForward).toBe('1.00')
    expect(slApiBal?.available).toBe('1.00')

    // 2. Mandatory cancellation reason enforced on legacy PATCH /api/leaves/[id]
    const lRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clId,
        startDate: '2027-08-10',
        endDate: '2027-08-10',
        reason: 'Closure cancel test',
      })
    )
    expect(lRes.status).toBe(201)
    const lId = (await lRes.json()).data.id as string

    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const bypassCancel = await patchLeave(
      makeReq(`http://localhost/api/leaves/${lId}`, 'PATCH', { status: 'CANCELLED' }),
      { params: Promise.resolve({ id: lId }) }
    )
    expect(bypassCancel.status).toBe(400)

    const validCancel = await patchLeave(
      makeReq(`http://localhost/api/leaves/${lId}`, 'PATCH', { status: 'CANCELLED', comment: 'Admin approved cancel' }),
      { params: Promise.resolve({ id: lId }) }
    )
    expect(validCancel.status).toBe(200)

    // 3. Encashment against 1.00 available balance: 1.50 must be rejected, and
    // two genuinely concurrent 1.00-day requests must allow exactly one (Promise.all).
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const overEncash = await postEncashment(
      makeReq('http://localhost/api/leave/encashment', 'POST', { leaveTypeId: sl.id, days: 1.5, reason: 'Over available' })
    )
    expect(overEncash.status).toBe(400)

    const [encConcurrentA, encConcurrentB] = await Promise.all([
      postEncashment(
        makeReq('http://localhost/api/leave/encashment', 'POST', { leaveTypeId: sl.id, days: 1.0, reason: 'Compete A' })
      ),
      postEncashment(
        makeReq('http://localhost/api/leave/encashment', 'POST', { leaveTypeId: sl.id, days: 1.0, reason: 'Compete B' })
      ),
    ])
    expect([encConcurrentA.status, encConcurrentB.status].sort()).toEqual([201, 400])
    const encA = encConcurrentA.status === 201 ? encConcurrentA : encConcurrentB
    const encAId = (await encA.json()).data.id as string

    // 4. Deactivate leave type -> approval of pending encA MUST be blocked (400)!
    await prisma.leaveType.update({ where: { id: sl.id }, data: { isActive: false } })
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const blockedByType = await patchEncashment(
      makeReq(`http://localhost/api/leave/encashment/${encAId}`, 'PATCH', { action: 'APPROVE' }),
      { params: Promise.resolve({ id: encAId }) }
    )
    expect(blockedByType.status).toBe(400)

    // Reactivate leave type, but deactivate employee assignment -> approval MUST be blocked (400)!
    await prisma.leaveType.update({ where: { id: sl.id }, data: { isActive: true } })
    await prisma.employeeCompanyAssignment.updateMany({
      where: { employeeId: empId, companyId: compId },
      data: { isActive: false },
    })
    const blockedByAssign = await patchEncashment(
      makeReq(`http://localhost/api/leave/encashment/${encAId}`, 'PATCH', { action: 'APPROVE' }),
      { params: Promise.resolve({ id: encAId }) }
    )
    expect(blockedByAssign.status).toBe(400)

    // Restore assignment for clean teardown & test employee-company isolation on late-marks
    await prisma.employeeCompanyAssignment.updateMany({
      where: { employeeId: empId, companyId: compId },
      data: { isActive: true },
    })

    const otherComp = await prisma.company.create({
      data: { name: `Other ${suffix}`, code: `OTH_${suffix}` },
    })
    createdCompanyIds.push(otherComp.id)
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const isoRes = await getLateMarks(
      makeReq(`http://localhost/api/attendance/late-marks?companyId=${otherComp.id}&year=2026&month=3`, 'GET')
    )
    expect(isoRes.status).toBe(403)
  })

  it('L04: 6 earned unused days carried forward stay 6 spendable, repeated runs add none, and ledger reconciles', async () => {
    const cfComp = await prisma.company.create({
      data: { name: `CF6 Comp ${suffix}`, code: `CF6_${suffix}`, weeklyOffDays: [0] },
    })
    createdCompanyIds.push(cfComp.id)

    await prisma.employeeCompanyAssignment.create({
      data: { employeeId: empId, companyId: cfComp.id, isPrimary: false, isActive: true },
    })

    const cfLt = await prisma.leaveType.create({
      data: {
        companyId: cfComp.id,
        name: `Earn6 ${suffix}`,
        daysPerYear: 12,
        isUnpaid: false,
        isCarryForwardEligible: true,
        isEncashable: true,
      },
    })
    await prisma.leaveBalance.create({
      data: {
        employeeId: empId,
        leaveTypeId: cfLt.id,
        year: 2026,
        credited: new Prisma.Decimal('6.00'),
        used: new Prisma.Decimal('0.00'),
      },
    })
    await prisma.leaveAccrualLedger.create({
      data: {
        companyId: cfComp.id,
        employeeId: empId,
        leaveTypeId: cfLt.id,
        year: 2026,
        month: 0,
        entryType: LEAVE_ACCRUAL_ENTRY_TYPE.OPENING_LEGACY,
        deltaDays: new Prisma.Decimal('6.00'),
        reason: 'CF conservation opening snapshot',
        runId: null,
      },
    })

    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    for (const m of [4, 5, 6, 7, 8, 9]) {
      const res = await runCarryForward(
        makeReq('http://localhost/api/leave/carry-forward', 'POST', { companyId: cfComp.id, year: 2026, month: m })
      )
      expect(res.status).toBe(200)
      expect((await res.json()).data.totalDaysCredited).toBe('1.00')
    }

    let cfBal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: cfLt.id, year: 2026 } },
    })
    expect(cfBal?.credited.toFixed(2)).toBe('0.00')
    expect(cfBal?.carriedForward.toFixed(2)).toBe('6.00')

    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const balRes6 = await getLeaveBalance(makeReq('http://localhost/api/leaves/balance?year=2026', 'GET'))
    expect(balRes6.status).toBe(200)
    const apiRow6 = (await balRes6.json()).data.find(
      (row: { leaveTypeId: string }) => row.leaveTypeId === cfLt.id
    )
    expect(apiRow6?.available).toBe('6.00')
    expect(apiRow6?.carriedForward).toBe('6.00')

    // Re-running a month and running another month after entitlement is exhausted add nothing
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    for (const m of [9, 10]) {
      const repeat = await runCarryForward(
        makeReq('http://localhost/api/leave/carry-forward', 'POST', { companyId: cfComp.id, year: 2026, month: m })
      )
      expect(repeat.status).toBe(200)
      expect((await repeat.json()).data.totalDaysCredited).toBe('0.00')
    }
    cfBal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: cfLt.id, year: 2026 } },
    })
    expect(cfBal?.credited.toFixed(2)).toBe('0.00')
    expect(cfBal?.carriedForward.toFixed(2)).toBe('6.00')

    const carryRows = await prisma.leaveAccrualLedger.findMany({
      where: {
        employeeId: empId,
        leaveTypeId: cfLt.id,
        year: 2026,
        entryType: LEAVE_ACCRUAL_ENTRY_TYPE.CARRY_FORWARD,
      },
    })
    expect(carryRows).toHaveLength(6)
    expect(
      carryRows
        .reduce((sum, row) => sum.add(row.deltaDays), new Prisma.Decimal('0.00'))
        .toFixed(2)
    ).toBe('-6.00')

    // Encash 1.00 day and verify ledger still reconciles after both carry-forward and encashment
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const encRes = await postEncashment(
      makeReq('http://localhost/api/leave/encashment', 'POST', {
        leaveTypeId: cfLt.id,
        days: 1,
        reason: 'CF ledger reconcile encashment',
      })
    )
    expect(encRes.status).toBe(201)
    const encId = (await encRes.json()).data.id as string
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const encApprove = await patchEncashment(
      makeReq(`http://localhost/api/leave/encashment/${encId}`, 'PATCH', { action: 'APPROVE' }),
      { params: Promise.resolve({ id: encId }) }
    )
    expect(encApprove.status).toBe(200)

    cfBal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: cfLt.id, year: 2026 } },
    })
    expect(cfBal?.encashed.toFixed(2)).toBe('1.00')

    const recon = await reconcileLeaveBalanceLedger({ companyId: cfComp.id, year: 2026 })
    expect(recon.mismatches).toEqual([])
    expect(recon.matched).toBe(1)
  })

  const asEmployee = () => {
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
  }
  async function makeReservedType(label: string) {
    const lt = await prisma.leaveType.create({ data: {
      companyId: compId, name: label + suffix, daysPerYear: 12,
      isEncashable: true, isCarryForwardEligible: true,
    } })
    await prisma.leaveBalance.create({ data: {
      employeeId: empId, leaveTypeId: lt.id, year: 2026, credited: '3.00', encashed: '0.50', lapsed: '0.50',
    } })
    return lt.id
  }

  it('FIN-29 rejects malformed, empty, duplicate and outside-range years', async () => {
    asEmployee()
    for (const year of ['2026abc', '', '2026.1', '2026&year=2027', '1999', '2101']) {
      expect((await getLeaveBalance(makeReq('http://localhost/api/leaves/balance?year=' + year, 'GET'))).status).toBe(400)
    }
  })

  it('FIN-45 denies inactive employees with an active assignment', async () => {
    asEmployee()
    const leaveTypeId = await makeReservedType('Inactive')
    await prisma.employee.update({ where: { id: empId }, data: { status: 'INACTIVE' } })
    try {
      const res = await postEncashment(makeReq('http://localhost/api/leave/encashment', 'POST', {
        leaveTypeId, days: 1, reason: 'Inactive employee',
      }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/active employee/i)
      expect(await prisma.leaveEncashmentRequest.count({ where: { leaveTypeId } })).toBe(0)
    } finally {
      await prisma.employee.update({ where: { id: empId }, data: { status: 'ACTIVE' } })
    }
  })

  it('FIN-13 reserves pending days in preview, apply, approval and balance until rejection', async () => {
    asEmployee()
    const leaveTypeId = await makeReservedType('Reserved')
    const dates = { leaveTypeId, startDate: '2027-02-09', endDate: '2027-02-09' }
    const reservation = await postEncashment(makeReq('http://localhost/api/leave/encashment', 'POST', {
      leaveTypeId, days: 1.5, reason: 'Reserve fractional days',
    }))
    expect(reservation.status).toBe(201)
    const { id } = (await reservation.json()).data
    const balance = async () => {
      const res = await getLeaveBalance(makeReq('http://localhost/api/leaves/balance?year=2026', 'GET'))
      return (await res.json()).data.find((r: { leaveTypeId: string }) => r.leaveTypeId === leaveTypeId)
    }
    expect(await balance()).toMatchObject({ encashed: '0.50', lapsed: '0.50', available: '0.50' })
    const preview = await previewLeave(makeReq('http://localhost/api/leaves/preview', 'POST', dates))
    expect((await preview.json()).data).toMatchObject({ availableBalance: '0.50', isOverdrawn: true })
    const apply = await postLeave(makeReq('http://localhost/api/leaves', 'POST', { ...dates, reason: 'Reserved' }))
    expect(apply.status).toBe(400)
    const legacy = await prisma.leaveRequest.create({ data: {
      leaveTypeId, employeeId: empId, startDate: new Date(dates.startDate), endDate: new Date(dates.endDate),
      deductibleDays: 1, status: 'PENDING', reason: 'Pre-existing request',
    } })
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const approve = () => patchLeave(makeReq('http://localhost/api/leaves/' + legacy.id, 'PATCH', {
      status: 'APPROVED',
    }), { params: Promise.resolve({ id: legacy.id }) })
    expect((await approve()).status).toBe(400)
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe('PENDING')
    const reject = await patchEncashment(makeReq('http://localhost/api/leave/encashment/' + id, 'PATCH', {
      action: 'REJECT', comment: 'Release reservation',
    }), { params: Promise.resolve({ id }) })
    expect(reject.status).toBe(200)
    expect((await approve()).status).toBe(200)
    asEmployee()
    expect(await balance()).toMatchObject({ used: '1.00', available: '1.00' })
  })

  it('FIN-13 carry-forward waits for a reservation and only moves unreserved days', async () => {
    const leaveTypeId = await makeReservedType('Carry')
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const { blocked, response } = await contend(async tx => {
      const key = 'leave_emp_' + empId + '_' + compId
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
      await tx.leaveEncashmentRequest.create({ data: {
        employeeId: empId, companyId: compId, leaveTypeId, year: 2026, days: '1.50', reason: 'CF reservation',
      } })
    }, () => runCarryForward(makeReq('http://localhost/api/leave/carry-forward', 'POST', {
      companyId: compId, year: 2026, month: 8,
    })))
    expect(response.status).toBe(200)
    expect(blocked).toBe(true)
    const bal = await prisma.leaveBalance.findFirstOrThrow({ where: { employeeId: empId, leaveTypeId } })
    expect(bal.carriedForward.toFixed(2)).toBe('0.50')
    expect(bal.credited.toFixed(2)).toBe('2.50')
  })

  it('FIN-13 encashment waits for concurrent leave and cannot spend the same day', async () => {
    asEmployee()
    const leaveTypeId = await makeReservedType('Wait')
    const { blocked, response } = await contend(async tx => {
      const key = 'leave_emp_' + empId + '_' + compId
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
      await tx.leaveRequest.create({ data: {
        employeeId: empId, leaveTypeId, startDate: new Date('2027-02-17'), endDate: new Date('2027-02-17'),
        status: 'PENDING', deductibleDays: 1, reason: 'Concurrent application',
      } })
    }, () => postEncashment(makeReq('http://localhost/api/leave/encashment', 'POST', {
      leaveTypeId, days: 1.5, reason: 'Racing reservation',
    })))
    expect(blocked).toBe(true)
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatch(/Available: 1.00/)
    expect(await prisma.leaveEncashmentRequest.count({ where: { leaveTypeId } })).toBe(0)
  })

  it('FIN-13 approval converts only its own reservation and isolates other years', async () => {
    asEmployee()
    const leaveTypeId = await makeReservedType('Convert')
    await prisma.leaveEncashmentRequest.create({ data: {
      employeeId: empId, companyId: compId, leaveTypeId, year: 2025, days: '2.00', reason: 'Earlier year',
    } })
    const submit = (days: number) => postEncashment(makeReq('http://localhost/api/leave/encashment', 'POST', {
      leaveTypeId, days, reason: 'Two concurrent reservations',
    }))
    const first = await submit(1.5)
    expect(first.status).toBe(201)
    expect((await submit(0.5)).status).toBe(201)
    const { id } = (await first.json()).data
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const approved = await patchEncashment(makeReq('http://localhost/api/leave/encashment/' + id, 'PATCH', {
      action: 'APPROVE',
    }), { params: Promise.resolve({ id }) })
    expect(approved.status).toBe(200)
    asEmployee()
    const result = await getLeaveBalance(makeReq('http://localhost/api/leaves/balance?year=2026', 'GET'))
    const row = (await result.json()).data.find((r: { leaveTypeId: string }) => r.leaveTypeId === leaveTypeId)
    expect(row).toMatchObject({ encashed: '2.00', pendingEncashment: '0.50', pending: '0.00', available: '0.00' })
  })

  it('FIN-39 rollback on second pair audit failure, retry and dry-run preserve one audit per credit', async () => {
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const ids = [await makeReservedType('AuditA'), await makeReservedType('AuditB')]
    const run = (dryRun = false) => runCarryForward(makeReq('http://localhost/api/leave/carry-forward', 'POST', {
      companyId: compId, year: 2026, month: 9, dryRun,
    }))
    const ledger = () => prisma.leaveAccrualLedger.findMany({ where: {
      companyId: compId, leaveTypeId: { in: ids }, year: 2026, month: 9, entryType: 'CARRY_FORWARD',
    } })
    expect((await run(true)).status).toBe(200)
    expect(await ledger()).toHaveLength(0)
    const original = audit.logAudit
    let attempts = 0
    const spy = vi.spyOn(audit, 'logAudit').mockImplementation(async (...args) => {
      const result = await original(...args)
      const meta = args[5] as { leaveTypeId?: string }
      if (args[2] === 'LEAVE_CARRY_FORWARD_CREDIT' && ids.includes(meta.leaveTypeId ?? '') && ++attempts === 2) {
        throw new Error('FIN39_INJECTED_ROLLBACK')
      }
      return result
    })
    try {
      expect((await run()).status).toBe(500)
    } finally {
      spy.mockRestore()
    }
    const first = await ledger()
    expect(first).toHaveLength(1)
    const failedId = ids.find(id => id !== first[0].leaveTypeId)!
    const untouched = await prisma.leaveBalance.findFirstOrThrow({ where: { leaveTypeId: failedId } })
    expect(untouched.credited.toFixed(2)).toBe('3.00')
    expect(untouched.carriedForward.toFixed(2)).toBe('0.00')
    const logs = async () => (await prisma.auditLog.findMany({ where: {
      companyId: compId, userId: saUserId, action: 'LEAVE_CARRY_FORWARD_CREDIT',
    } })).filter(row => ids.includes(JSON.parse(row.meta!).leaveTypeId))
    expect((await logs()).map(row => row.entityId)).toEqual([first[0].id])
    expect((await run()).status).toBe(200)
    expect((await run()).status).toBe(200)
    const committed = await ledger()
    expect(committed).toHaveLength(2)
    expect((await logs()).map(row => row.entityId).sort()).toEqual(committed.map(row => row.id).sort())
  })
})
