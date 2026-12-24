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

import { POST as postLeave } from '@/app/api/leaves/route'
import { PATCH as patchLeave } from '@/app/api/leaves/[id]/route'
import { PATCH as saveMixedPolicy } from '@/app/api/calendar/mixed-policy/route'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('L01.3 Final Targeted Leave Corrections (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `l013_${Date.now().toString().slice(-6)}`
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

  const SEEDED_CL_USED = '5.00'
  const SEEDED_SL_USED = '3.00'

  const makeReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  async function applyLeave(leaveTypeId: string, startDate: string, endDate: string, reason: string) {
    authState.current = { userId: empUserId, role: 'EMPLOYEE', employeeId: empId, email: '', name: '' }
    const res = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', { leaveTypeId, startDate, endDate, reason })
    )
    expect(res.status).toBe(201)
    return (await res.json()).data.id as string
  }

  async function approveWithDriftIfNeeded(id: string) {
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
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

  async function cancelLeave(id: string) {
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    return patchLeave(
      makeReq(`http://localhost/api/leaves/${id}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id }) }
    )
  }

  async function getUsed(leaveTypeId: string) {
    const bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId, year: 2027 } },
    })
    return bal?.used.toFixed(2) ?? 'MISSING'
  }

  beforeAll(async () => {
    const comp = await prisma.company.create({
      data: { name: `L013 Comp ${suffix}`, code: `L13_${suffix}`, weeklyOffDays: [0] },
    })
    compId = comp.id
    createdCompanyIds.push(compId)

    const sa = await prisma.user.create({
      data: {
        email: `sa_${suffix}@test.local`,
        name: 'SA L013',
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
        name: 'CA L013',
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
        name: 'Emp L013',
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
        employeeCode: `E13-${suffix}`,
        designation: 'Engineer',
        status: 'ACTIVE',
        assignments: { create: { companyId: compId, isPrimary: true, isActive: true } },
      },
    })
    empId = emp.id
    createdEmployeeIds.push(emp.id)

    const cl = await prisma.leaveType.create({
      data: { companyId: compId, name: `CL ${suffix}`, daysPerYear: 30, isUnpaid: false },
    })
    const sl = await prisma.leaveType.create({
      data: { companyId: compId, name: `SL ${suffix}`, daysPerYear: 30, isUnpaid: false },
    })
    clId = cl.id
    slId = sl.id

    // Seed unrelated existing used leave (5.00 CL, 3.00 SL) to prove refunds never consume unrelated usage
    await prisma.leaveBalance.createMany({
      data: [
        {
          employeeId: empId,
          leaveTypeId: clId,
          year: 2027,
          credited: new Prisma.Decimal('30.00'),
          used: new Prisma.Decimal(SEEDED_CL_USED),
        },
        {
          employeeId: empId,
          leaveTypeId: slId,
          year: 2027,
          credited: new Prisma.Decimal('30.00'),
          used: new Prisma.Decimal(SEEDED_SL_USED),
        },
      ],
    })

    // Configure Saturdays in April, June, July, August 2027 as HOLIDAY
    await prisma.calendarOverride.createMany({
      data: [
        { companyId: compId, date: new Date('2027-04-03T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-06-05T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-06-12T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-07-03T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-07-10T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-08-07T00:00:00Z'), type: 'HOLIDAY' },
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

  it('handles concurrent Friday and Monday approvals and cancellations using DIFFERENT IDs without consuming seeded unrelated usage', async () => {
    // Fri 2027-04-02 (CL) and Mon 2027-04-05 (CL)
    const friId = await applyLeave(clId, '2027-04-02', '2027-04-02', 'Concurrent Diff Fri')
    const monId = await applyLeave(clId, '2027-04-05', '2027-04-05', 'Concurrent Diff Mon')

    // Concurrent approvals using DIFFERENT IDs
    authState.current = { userId: caUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const [appFri, appMon] = await Promise.all([
      patchLeave(
        makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'APPROVED' }),
        { params: Promise.resolve({ id: friId }) }
      ),
      patchLeave(
        makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'APPROVED' }),
        { params: Promise.resolve({ id: monId }) }
      ),
    ])

    const appStatuses = [appFri.status, appMon.status]
    expect(appStatuses.every((s) => s === 200 || s === 409)).toBe(true)

    // Confirm drift on whichever got 409 (if Mon was approved before Fri)
    if (appFri.status === 409) {
      expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)
    }
    if (appMon.status === 409) {
      expect((await approveWithDriftIfNeeded(monId)).status).toBe(200)
    }

    // 5.00 seeded + 4.00 (Fri + Sat + Sun + Mon) = 9.00
    expect(await getUsed(clId)).toBe('9.00')

    // Concurrent cancellations using DIFFERENT IDs
    const [canFri, canMon] = await Promise.all([cancelLeave(friId), cancelLeave(monId)])
    expect(canFri.status).toBe(200)
    expect(canMon.status).toBe(200)

    // Both requests cancelled, attributed dates cleared, and seeded 5.00 CL used remains intact!
    expect(await getUsed(clId)).toBe(SEEDED_CL_USED)
    const friDb = await prisma.leaveRequest.findUnique({ where: { id: friId } })
    const monDb = await prisma.leaveRequest.findUnique({ where: { id: monId } })
    expect(friDb?.status).toBe('CANCELLED')
    expect(monDb?.status).toBe('CANCELLED')
    expect(friDb?.sandwichAttributedDates).toEqual([])
    expect(monDb?.sandwichAttributedDates).toEqual([])
  })

  it('refunds actual external balances under PRECEDING and FOLLOWING policies while preserving unrelated usage', async () => {
    // 1. PRECEDING: Fri 2027-04-02 (CL) + Mon 2027-04-05 (SL) -> approve Fri then Mon
    // Mon charges Sat/Sun to CL (externalDeductions)
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compId,
        mixedLeaveSandwichPolicy: 'PRECEDING',
      })
    )

    const friPrecId = await applyLeave(clId, '2027-06-04', '2027-06-04', 'Prec Fri CL')
    const monPrecId = await applyLeave(slId, '2027-06-07', '2027-06-07', 'Prec Mon SL')

    expect((await approveWithDriftIfNeeded(friPrecId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monPrecId)).status).toBe(200)

    // CL: 5.00 + 1.00 + 2.00 = 8.00, SL: 3.00 + 1.00 = 4.00
    expect(await getUsed(clId)).toBe('8.00')
    expect(await getUsed(slId)).toBe('4.00')

    let monPrecDb = await prisma.leaveRequest.findUnique({ where: { id: monPrecId } })
    expect(monPrecDb?.sandwichAttributedDates).toEqual(['2027-06-05', '2027-06-06'])

    // Cancel Fri -> refunds 1.00 own from CL AND reconciles Mon's 2.00 external from CL
    expect((await cancelLeave(friPrecId)).status).toBe(200)
    expect(await getUsed(clId)).toBe(SEEDED_CL_USED)
    expect(await getUsed(slId)).toBe('4.00')
    monPrecDb = await prisma.leaveRequest.findUnique({ where: { id: monPrecId } })
    expect(monPrecDb?.sandwichAttributedDates).toEqual([])
    expect((await cancelLeave(monPrecId)).status).toBe(200)
    expect(await getUsed(slId)).toBe(SEEDED_SL_USED)

    // 2. FOLLOWING: Fri 2027-06-11 (CL) + Mon 2027-06-14 (SL) -> approve Mon FIRST, then Fri
    // Fri charges Sat/Sun to SL (externalDeductions)!
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compId,
        mixedLeaveSandwichPolicy: 'FOLLOWING',
      })
    )

    const friFollId = await applyLeave(clId, '2027-06-11', '2027-06-11', 'Foll Fri CL')
    const monFollId = await applyLeave(slId, '2027-06-14', '2027-06-14', 'Foll Mon SL')

    expect((await approveWithDriftIfNeeded(monFollId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(friFollId)).status).toBe(200)

    // CL: 5.00 + 1.00 = 6.00, SL: 3.00 + 1.00 + 2.00 = 6.00
    expect(await getUsed(clId)).toBe('6.00')
    expect(await getUsed(slId)).toBe('6.00')

    let friFollDb = await prisma.leaveRequest.findUnique({ where: { id: friFollId } })
    expect(friFollDb?.sandwichAttributedDates).toEqual(['2027-06-12', '2027-06-13'])

    // Cancel Mon -> refunds 1.00 own from SL AND reconciles Fri's 2.00 external from SL
    expect((await cancelLeave(monFollId)).status).toBe(200)
    expect(await getUsed(slId)).toBe(SEEDED_SL_USED)
    expect(await getUsed(clId)).toBe('6.00')
    friFollDb = await prisma.leaveRequest.findUnique({ where: { id: friFollId } })
    expect(friFollDb?.sandwichAttributedDates).toEqual([])

    expect((await cancelLeave(friFollId)).status).toBe(200)
    expect(await getUsed(clId)).toBe(SEEDED_CL_USED)
    expect(await getUsed(slId)).toBe(SEEDED_SL_USED)
  })

  it('handles LOP and EXEMPT cancellations accurately', async () => {
    // 1. LOP: Fri 2027-04-16 (CL) + Mon 2027-04-19 (SL)
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compId,
        mixedLeaveSandwichPolicy: 'LOP',
      })
    )

    const friLopId = await applyLeave(clId, '2027-07-02', '2027-07-02', 'LOP Fri CL')
    const monLopId = await applyLeave(slId, '2027-07-05', '2027-07-05', 'LOP Mon SL')

    expect((await approveWithDriftIfNeeded(friLopId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monLopId)).status).toBe(200)

    expect(await getUsed(clId)).toBe('6.00')
    expect(await getUsed(slId)).toBe('4.00')
    let monLopDb = await prisma.leaveRequest.findUnique({ where: { id: monLopId } })
    expect(monLopDb?.lopSandwichDays.toFixed(2)).toBe('2.00')
    expect(monLopDb?.sandwichAttributedDates).toEqual(['2027-07-03', '2027-07-04'])

    // Cancel Fri -> Mon's lopSandwichDays must reconcile to 0.00 and attributedDates to []
    expect((await cancelLeave(friLopId)).status).toBe(200)
    expect(await getUsed(clId)).toBe(SEEDED_CL_USED)
    expect(await getUsed(slId)).toBe('4.00')
    monLopDb = await prisma.leaveRequest.findUnique({ where: { id: monLopId } })
    expect(monLopDb?.lopSandwichDays.toFixed(2)).toBe('0.00')
    expect(monLopDb?.sandwichAttributedDates).toEqual([])

    expect((await cancelLeave(monLopId)).status).toBe(200)
    expect(await getUsed(slId)).toBe(SEEDED_SL_USED)

    // 2. EXEMPT: Fri 2027-07-09 (CL) + Mon 2027-07-12 (SL)
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compId,
        mixedLeaveSandwichPolicy: 'EXEMPT',
      })
    )

    const friExId = await applyLeave(clId, '2027-07-09', '2027-07-09', 'EXEMPT Fri CL')
    const monExId = await applyLeave(slId, '2027-07-12', '2027-07-12', 'EXEMPT Mon SL')

    expect((await approveWithDriftIfNeeded(friExId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monExId)).status).toBe(200)

    expect(await getUsed(clId)).toBe('6.00')
    expect(await getUsed(slId)).toBe('4.00')
    const monExDb = await prisma.leaveRequest.findUnique({ where: { id: monExId } })
    expect(monExDb?.sandwichDays.toFixed(2)).toBe('0.00')
    expect(monExDb?.lopSandwichDays.toFixed(2)).toBe('0.00')
    expect(monExDb?.sandwichAttributedDates).toEqual([])

    expect((await cancelLeave(friExId)).status).toBe(200)
    expect((await cancelLeave(monExId)).status).toBe(200)
    expect(await getUsed(clId)).toBe(SEEDED_CL_USED)
    expect(await getUsed(slId)).toBe(SEEDED_SL_USED)
  })

  it('preserves historical policy and allocation snapshots when mixed policy changes after approval', async () => {
    // 1. Approve Fri (CL) + Mon (SL) under PRECEDING (CL charged 3.00, SL charged 1.00)
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compId,
        mixedLeaveSandwichPolicy: 'PRECEDING',
      })
    )

    const friId = await applyLeave(clId, '2027-08-06', '2027-08-06', 'Hist Fri CL')
    const monId = await applyLeave(slId, '2027-08-09', '2027-08-09', 'Hist Mon SL')

    expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monId)).status).toBe(200)

    expect(await getUsed(clId)).toBe('8.00')
    expect(await getUsed(slId)).toBe('4.00')

    // 2. Change company mixed policy to FOLLOWING AFTER approval
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compId,
        mixedLeaveSandwichPolicy: 'FOLLOWING',
      })
    )

    // 3. Cancel Fri (CL) -> MUST respect Mon's historical PRECEDING allocation snapshot:
    //    - Refund 1.00 own to CL + 2.00 external to CL -> CL.used = 5.00
    //    - SL.used MUST stay 4.00 (never rewritten to 6.00 or 2.00 by the new FOLLOWING policy!)
    //    - Mon's mixedPolicySnapshot MUST stay 'PRECEDING' and deductibleDays '1.00'
    expect((await cancelLeave(friId)).status).toBe(200)
    expect(await getUsed(clId)).toBe(SEEDED_CL_USED)
    expect(await getUsed(slId)).toBe('4.00')

    const monAfter = await prisma.leaveRequest.findUnique({ where: { id: monId } })
    expect(monAfter?.deductibleDays.toFixed(2)).toBe('1.00')
    expect(monAfter?.mixedPolicySnapshot).toBe('PRECEDING')
    expect(monAfter?.sandwichAttributedDates).toEqual([])

    // Clean up Mon
    expect((await cancelLeave(monId)).status).toBe(200)
    expect(await getUsed(clId)).toBe(SEEDED_CL_USED)
    expect(await getUsed(slId)).toBe(SEEDED_SL_USED)
  })
})
