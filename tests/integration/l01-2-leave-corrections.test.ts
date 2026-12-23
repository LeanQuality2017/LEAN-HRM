import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'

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

import { POST as postLeave } from '@/app/api/leaves/route'
import { PATCH as patchLeave } from '@/app/api/leaves/[id]/route'
import { PATCH as saveSaturdays } from '@/app/api/calendar/saturdays/route'
import { PATCH as saveMixedPolicy } from '@/app/api/calendar/mixed-policy/route'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('L01.2 Final Leave Calculation Corrections (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `l012_${Date.now().toString().slice(-6)}`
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

  async function approveWithDriftIfNeeded(id: string) {
    const res1 = await patchLeave(
      makeReq(`http://localhost/api/leaves/${id}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id }) }
    )
    if (res1.status !== 409) return res1
    const body = await res1.json()
    if (body.code !== 'DEDUCTION_DRIFT_CONFIRMATION_REQUIRED') return res1
    return patchLeave(
      makeReq(`http://localhost/api/leaves/${id}`, 'PATCH', {
        status: 'APPROVED',
        confirmRevisedDeduction: true,
        expectedBreakdownHash: body.revised.breakdownHash,
      }),
      { params: Promise.resolve({ id }) }
    )
  }

  beforeAll(async () => {
    const comp = await prisma.company.create({
      data: { name: `L012 Comp ${suffix}`, code: `L12_${suffix}`, weeklyOffDays: [0] },
    })
    compId = comp.id
    createdCompanyIds.push(compId)

    const sa = await prisma.user.create({
      data: {
        email: `sa_${suffix}@test.local`,
        name: 'SA L012',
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
        name: 'CA L012',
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
        name: 'Emp L012',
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
        employeeCode: `E12-${suffix}`,
        designation: 'Engineer',
        status: 'ACTIVE',
        assignments: { create: { companyId: compId, isPrimary: true, isActive: true } },
      },
    })
    empId = emp.id
    createdEmployeeIds.push(emp.id)

    const cl = await prisma.leaveType.create({
      data: { companyId: compId, name: `CL ${suffix}`, daysPerYear: 25, isUnpaid: false },
    })
    const sl = await prisma.leaveType.create({
      data: { companyId: compId, name: `SL ${suffix}`, daysPerYear: 25, isUnpaid: false },
    })
    clId = cl.id
    slId = sl.id

    await prisma.leaveBalance.createMany({
      data: [
        { employeeId: empId, leaveTypeId: clId, year: 2027, credited: 25 },
        { employeeId: empId, leaveTypeId: slId, year: 2027, credited: 25 },
      ],
    })

    // Configure Saturdays for April 2027: 2027-04-03 (HOLIDAY), 2027-04-10 (HOLIDAY), 2027-04-17 (HOLIDAY)
    // Leave May 2027-05-08 UNCONFIGURED for unconfigured Saturday bypass test!
    await prisma.calendarOverride.createMany({
      data: [
        { companyId: compId, date: new Date('2027-04-03T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-04-10T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-04-17T00:00:00Z'), type: 'HOLIDAY' },
      ],
    })
  })

  afterAll(async () => {
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.attendance.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await prisma.calendarOverride.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.holiday.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.leaveType.deleteMany({ where: { companyId: { in: createdCompanyIds } } })
    await prisma.employeeCompanyAssignment.deleteMany({
      where: { employeeId: { in: createdEmployeeIds } },
    })
    await prisma.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await prisma.userCompanyScope.deleteMany({ where: { userId: { in: createdUserIds } } })
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } })
    await prisma.$disconnect()
  })

  it('reconciles neighbor sandwich deduction on cancellation in both orders, supports reapplication, and blocks double refunds', async () => {
    // 1. Fri 2027-04-02 + Mon 2027-04-05 (CL) -> approve Fri (1.00), then Mon (3.00) = 4.00 total
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const friRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clId,
        startDate: '2027-04-02',
        endDate: '2027-04-02',
        reason: 'Fri L012',
      })
    )
    expect(friRes.status).toBe(201)
    const friId = (await friRes.json()).data.id

    const monRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clId,
        startDate: '2027-04-05',
        endDate: '2027-04-05',
        reason: 'Mon L012',
      })
    )
    expect(monRes.status).toBe(201)
    const monId = (await monRes.json()).data.id

    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monId)).status).toBe(200)

    let bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('4.00')

    // 2. Cancel Friday -> Monday MUST reconcile from 3.00 down to 1.00!
    const cancelFri = await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: friId }) }
    )
    expect(cancelFri.status).toBe(200)

    bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('1.00')

    const monAfter = await prisma.leaveRequest.findUnique({ where: { id: monId } })
    expect(monAfter?.deductibleDays.toFixed(2)).toBe('1.00')
    expect(monAfter?.sandwichAttributedDates).toEqual([])

    // Repeated cancel on Friday -> 400, balance stays 1.00
    const repeatCancel = await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: friId }) }
    )
    expect(repeatCancel.status).toBe(400)

    // 3. Reapply Friday -> approves as 3.00 (since Mon is already approved) -> total 4.00 again!
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const fri2Res = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clId,
        startDate: '2027-04-02',
        endDate: '2027-04-02',
        reason: 'Fri reapply L012',
      })
    )
    expect(fri2Res.status).toBe(201)
    const fri2Id = (await fri2Res.json()).data.id

    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    expect((await approveWithDriftIfNeeded(fri2Id)).status).toBe(200)

    bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('4.00')

    // 4. Now cancel Monday -> Friday (3.00) MUST reconcile down to 1.00!
    expect(
      (
        await patchLeave(
          makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
          { params: Promise.resolve({ id: monId }) }
        )
      ).status
    ).toBe(200)

    bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('1.00')

    // Clean up Fri2
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${fri2Id}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: fri2Id }) }
    )
    bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('0.00')
  })

  it('refunds external mixed-leave balances accurately under PRECEDING and FOLLOWING policies', async () => {
    // Set policy to PRECEDING: Fri 2027-04-09 (CL) + Mon 2027-04-12 (SL)
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compId,
        mixedLeaveSandwichPolicy: 'PRECEDING',
      })
    )

    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const friId = (
      await (
        await postLeave(
          makeReq('http://localhost/api/leaves', 'POST', {
            leaveTypeId: clId,
            startDate: '2027-04-09',
            endDate: '2027-04-09',
            reason: 'Mixed Fri CL',
          })
        )
      ).json()
    ).data.id
    const monId = (
      await (
        await postLeave(
          makeReq('http://localhost/api/leaves', 'POST', {
            leaveTypeId: slId,
            startDate: '2027-04-12',
            endDate: '2027-04-12',
            reason: 'Mixed Mon SL',
          })
        )
      ).json()
    ).data.id

    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monId)).status).toBe(200)

    // Under PRECEDING: CL used = 3.00 (1 own + 2 external from Mon), SL used = 1.00
    let clBal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    let slBal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: slId, year: 2027 } },
    })
    expect(clBal?.used.toFixed(2)).toBe('3.00')
    expect(slBal?.used.toFixed(2)).toBe('1.00')

    // Cancel Monday (SL) -> MUST refund 1.00 from SL AND 2.00 external from CL!
    expect(
      (
        await patchLeave(
          makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
          { params: Promise.resolve({ id: monId }) }
        )
      ).status
    ).toBe(200)

    clBal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    slBal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: slId, year: 2027 } },
    })
    expect(clBal?.used.toFixed(2)).toBe('1.00')
    expect(slBal?.used.toFixed(2)).toBe('0.00')

    // Clean up Fri
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: friId }) }
    )
  })

  it('blocks both approval orders when an intervening Saturday is unconfigured, then allows after configuration', async () => {
    // 2027-05-07 (Fri) and 2027-05-10 (Mon), intervening Sat 2027-05-08 is UNCONFIGURED
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const friId = (
      await (
        await postLeave(
          makeReq('http://localhost/api/leaves', 'POST', {
            leaveTypeId: clId,
            startDate: '2027-05-07',
            endDate: '2027-05-07',
            reason: 'Unconf Sat Fri',
          })
        )
      ).json()
    ).data.id
    const monId = (
      await (
        await postLeave(
          makeReq('http://localhost/api/leaves', 'POST', {
            leaveTypeId: clId,
            startDate: '2027-05-10',
            endDate: '2027-05-10',
            reason: 'Unconf Sat Mon',
          })
        )
      ).json()
    ).data.id

    // Both approval orders MUST be blocked with 409 UNCONFIGURED_SATURDAYS
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const friBlock = await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: friId }) }
    )
    expect(friBlock.status).toBe(409)
    expect((await friBlock.json()).code).toBe('UNCONFIGURED_SATURDAYS')

    const monBlock = await patchLeave(
      makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: monId }) }
    )
    expect(monBlock.status).toBe(409)
    expect((await monBlock.json()).code).toBe('UNCONFIGURED_SATURDAYS')

    // Super Admin configures 2027-05-08 as HOLIDAY -> now approvals succeed
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    expect(
      (
        await saveSaturdays(
          makeReq('http://localhost/api/calendar/saturdays', 'PATCH', {
            companyId: compId,
            year: 2027,
            month: 5,
            entries: [{ date: '2027-05-08', type: 'HOLIDAY' }],
            acknowledgeAffected: true,
          })
        )
      ).status
    ).toBe(200)

    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monId)).status).toBe(200)

    // Clean up
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: friId }) }
    )
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: monId }) }
    )
  })

  it('handles genuinely concurrent Promise.all approvals and cancellations without double deduction or double refund', async () => {
    // 2027-04-16 (Fri) and 2027-04-19 (Mon) with Sat 2027-04-17 HOLIDAY
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const friId = (
      await (
        await postLeave(
          makeReq('http://localhost/api/leaves', 'POST', {
            leaveTypeId: clId,
            startDate: '2027-04-16',
            endDate: '2027-04-16',
            reason: 'Concurrent Fri',
          })
        )
      ).json()
    ).data.id
    const monId = (
      await (
        await postLeave(
          makeReq('http://localhost/api/leaves', 'POST', {
            leaveTypeId: clId,
            startDate: '2027-04-19',
            endDate: '2027-04-19',
            reason: 'Concurrent Mon',
          })
        )
      ).json()
    ).data.id

    // Approve Friday first, then fire TWO concurrent approval calls on Monday
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)

    const [c1, c2] = await Promise.all([
      patchLeave(
        makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'APPROVED' }),
        { params: Promise.resolve({ id: monId }) }
      ),
      patchLeave(
        makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'APPROVED' }),
        { params: Promise.resolve({ id: monId }) }
      ),
    ])
    const statuses = [c1.status, c2.status].sort()
    // Exactly one succeeds (200) and the concurrent duplicate gets 409 (Already processed)
    expect(statuses[0]).toBe(200)
    expect([400, 409]).toContain(statuses[1])

    let bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('4.00')

    // Concurrent cancellations on Friday -> one succeeds (200), one fails (400), balance reconciles to 1.00
    const [can1, can2] = await Promise.all([
      patchLeave(
        makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
        { params: Promise.resolve({ id: friId }) }
      ),
      patchLeave(
        makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
        { params: Promise.resolve({ id: friId }) }
      ),
    ])
    const canStatuses = [can1.status, can2.status].sort()
    expect(canStatuses[0]).toBe(200)
    expect([400, 409]).toContain(canStatuses[1])

    bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('1.00')

    await patchLeave(
      makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: monId }) }
    )
    bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId: clId, year: 2027 } },
    })
    expect(bal?.used.toFixed(2)).toBe('0.00')
  })
})
