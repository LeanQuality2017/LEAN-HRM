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

describe.skipIf(!hasIsolatedTestDb)('L01.4 Sandwich Dependency Corrections (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `l014_${Date.now().toString().slice(-6)}`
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

  async function getUsed(leaveTypeId: string, year: number) {
    const bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empId, leaveTypeId, year } },
    })
    return bal?.used.toFixed(2) ?? 'MISSING'
  }

  beforeAll(async () => {
    const comp = await prisma.company.create({
      data: { name: `L014 Comp ${suffix}`, code: `L14_${suffix}`, weeklyOffDays: [0] },
    })
    compId = comp.id
    createdCompanyIds.push(compId)

    const sa = await prisma.user.create({
      data: {
        email: `sa_${suffix}@test.local`,
        name: 'SA L014',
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
        name: 'CA L014',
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
        name: 'Emp L014',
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
        employeeCode: `E14-${suffix}`,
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
        { employeeId: empId, leaveTypeId: clId, year: 2026, credited: new Prisma.Decimal('40.00'), used: new Prisma.Decimal('2.00') },
        { employeeId: empId, leaveTypeId: slId, year: 2026, credited: new Prisma.Decimal('40.00'), used: new Prisma.Decimal('1.00') },
        { employeeId: empId, leaveTypeId: clId, year: 2027, credited: new Prisma.Decimal('40.00'), used: new Prisma.Decimal('2.00') },
        { employeeId: empId, leaveTypeId: slId, year: 2027, credited: new Prisma.Decimal('40.00'), used: new Prisma.Decimal('1.00') },
      ],
    })

    // Configure Saturdays as HOLIDAY for Dec 2026 and Apr/May/Jun 2027
    await prisma.calendarOverride.createMany({
      data: [
        { companyId: compId, date: new Date('2027-12-04T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-04-03T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-04-10T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-05-08T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compId, date: new Date('2027-06-05T00:00:00Z'), type: 'HOLIDAY' },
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

  it('1 & 3: Wednesday cancellation preserves Friday-Monday sandwich; cancelling actual Friday or Monday removes it', async () => {
    // Wed 2027-12-01, Fri 2027-12-03, Sat/Sun 04-05 non-working, Mon 2027-12-06
    const wedId = await applyLeave(clId, '2027-12-01', '2027-12-01', 'Wed L014')
    const friId = await applyLeave(clId, '2027-12-03', '2027-12-03', 'Fri L014')
    const monId = await applyLeave(clId, '2027-12-06', '2027-12-06', 'Mon L014')

    expect((await approveWithDriftIfNeeded(wedId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monId)).status).toBe(200)

    // 2.00 seeded + 1 (Wed) + 1 (Fri) + 3 (Mon + Sat + Sun) = 7.00
    expect(await getUsed(clId, 2027)).toBe('7.00')

    // Cancel Wednesday ONLY -> Friday-Monday sandwich MUST remain intact (6.00 used)
    expect((await cancelLeave(wedId)).status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('6.00')
    let monDb = await prisma.leaveRequest.findUnique({ where: { id: monId } })
    expect(monDb?.deductibleDays.toFixed(2)).toBe('3.00')
    expect(monDb?.sandwichAttributedDates).toEqual(['2027-12-04', '2027-12-05'])

    // Now cancel actual Friday -> Monday MUST reconcile down to 1.00 (3.00 total used)
    expect((await cancelLeave(friId)).status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('3.00')
    monDb = await prisma.leaveRequest.findUnique({ where: { id: monId } })
    expect(monDb?.deductibleDays.toFixed(2)).toBe('1.00')
    expect(monDb?.sandwichAttributedDates).toEqual([])

    expect((await cancelLeave(monId)).status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('2.00')
  })

  it('2 & 3: following Wednesday cancellation preserves Friday-Monday sandwich; cancelling Monday removes it', async () => {
    // Reverse approval order: Mon 2027-04-05 approved first, then Fri 2027-04-02 holds Sat/Sun,
    // plus following Wed 2027-04-07 approved.
    const friId = await applyLeave(clId, '2027-04-02', '2027-04-02', 'Fri Fol L014')
    const monId = await applyLeave(clId, '2027-04-05', '2027-04-05', 'Mon Fol L014')
    const wedFolId = await applyLeave(clId, '2027-04-07', '2027-04-07', 'Wed Fol L014')

    expect((await approveWithDriftIfNeeded(monId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(wedFolId)).status).toBe(200)

    // 2.00 seeded + 1 (Mon) + 3 (Fri + Sat + Sun) + 1 (Wed) = 7.00
    expect(await getUsed(clId, 2027)).toBe('7.00')

    // Cancel following Wednesday -> Fri-Mon sandwich MUST remain intact!
    expect((await cancelLeave(wedFolId)).status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('6.00')
    let friDb = await prisma.leaveRequest.findUnique({ where: { id: friId } })
    expect(friDb?.deductibleDays.toFixed(2)).toBe('3.00')
    expect(friDb?.sandwichAttributedDates).toEqual(['2027-04-03', '2027-04-04'])

    // Cancel actual Monday -> Fri reconciles down to 1.00
    expect((await cancelLeave(monId)).status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('3.00')
    friDb = await prisma.leaveRequest.findUnique({ where: { id: friId } })
    expect(friDb?.deductibleDays.toFixed(2)).toBe('1.00')
    expect(friDb?.sandwichAttributedDates).toEqual([])

    expect((await cancelLeave(friId)).status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('2.00')
  })

  it('4: multiple independent weekends remain isolated when one weekend leave is cancelled', async () => {
    // Week 1: Fri 2027-05-07 + Mon 2027-05-10
    // Week 2: Fri 2027-06-04 + Mon 2027-06-07
    const w1Fri = await applyLeave(clId, '2027-05-07', '2027-05-07', 'W1 Fri')
    const w1Mon = await applyLeave(clId, '2027-05-10', '2027-05-10', 'W1 Mon')
    const w2Fri = await applyLeave(clId, '2027-06-04', '2027-06-04', 'W2 Fri')
    const w2Mon = await applyLeave(clId, '2027-06-07', '2027-06-07', 'W2 Mon')

    expect((await approveWithDriftIfNeeded(w1Fri)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(w1Mon)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(w2Fri)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(w2Mon)).status).toBe(200)

    // 2.00 seeded + 4.00 (W1) + 4.00 (W2) = 10.00
    expect(await getUsed(clId, 2027)).toBe('10.00')

    // Cancel W1 Fri -> W1 Mon reconciles (-3.00 total), W2 remains 4.00 -> total 7.00
    expect((await cancelLeave(w1Fri)).status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('7.00')
    const w2MonDb = await prisma.leaveRequest.findUnique({ where: { id: w2Mon } })
    expect(w2MonDb?.deductibleDays.toFixed(2)).toBe('3.00')
    expect(w2MonDb?.sandwichAttributedDates).toEqual(['2027-06-05', '2027-06-06'])

    await cancelLeave(w1Mon)
    await cancelLeave(w2Fri)
    await cancelLeave(w2Mon)
    expect(await getUsed(clId, 2027)).toBe('2.00')
  })

  it('5 & 6: mixed leave types with intervening leave and concurrent cancellations remain consistent', async () => {
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compId,
        mixedLeaveSandwichPolicy: 'PRECEDING',
      })
    )

    // Wed 2027-04-07 (CL), Fri 2027-04-09 (CL), Mon 2027-04-12 (SL)
    // Mon (SL) charges Sat/Sun (2027-04-10, 2027-04-11) to preceding Fri (CL)
    const wedId = await applyLeave(clId, '2027-04-07', '2027-04-07', 'Mix Wed CL')
    const friId = await applyLeave(clId, '2027-04-09', '2027-04-09', 'Mix Fri CL')
    const monId = await applyLeave(slId, '2027-04-12', '2027-04-12', 'Mix Mon SL')

    expect((await approveWithDriftIfNeeded(wedId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(friId)).status).toBe(200)
    expect((await approveWithDriftIfNeeded(monId)).status).toBe(200)

    // CL: 2.00 seeded + 1 (Wed) + 1 (Fri) + 2 (external from Mon) = 6.00; SL: 1.00 seeded + 1 (Mon) = 2.00
    expect(await getUsed(clId, 2027)).toBe('6.00')
    expect(await getUsed(slId, 2027)).toBe('2.00')

    // Cancel Wed -> Fri-Mon mixed sandwich MUST remain intact!
    expect((await cancelLeave(wedId)).status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('5.00')
    expect(await getUsed(slId, 2027)).toBe('2.00')
    let monDb = await prisma.leaveRequest.findUnique({ where: { id: monId } })
    expect(monDb?.sandwichAttributedDates).toEqual(['2027-04-10', '2027-04-11'])

    // Concurrently cancel Fri (CL) and Mon (SL) -> exact refunds, seeded balances intact!
    const [cFri, cMon] = await Promise.all([cancelLeave(friId), cancelLeave(monId)])
    expect(cFri.status).toBe(200)
    expect(cMon.status).toBe(200)
    expect(await getUsed(clId, 2027)).toBe('2.00')
    expect(await getUsed(slId, 2027)).toBe('1.00')
    monDb = await prisma.leaveRequest.findUnique({ where: { id: monId } })
    expect(monDb?.sandwichAttributedDates).toEqual([])
  })
})
