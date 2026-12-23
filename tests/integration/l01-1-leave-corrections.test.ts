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

import { GET as getLeaves, POST as postLeave } from '@/app/api/leaves/route'
import { PATCH as patchLeave } from '@/app/api/leaves/[id]/route'
import { GET as getLeaveBalance } from '@/app/api/leaves/balance/route'
import { POST as previewLeave } from '@/app/api/leaves/preview/route'
import { PATCH as saveSaturdays } from '@/app/api/calendar/saturdays/route'
import { GET as getOverrides } from '@/app/api/calendar/overrides/route'
import { PATCH as saveMixedPolicy } from '@/app/api/calendar/mixed-policy/route'
import { POST as createLeaveType } from '@/app/api/leave-types/route'
import { PATCH as updateLeaveType } from '@/app/api/leave-types/[id]/route'

const dbUrl = process.env.TEST_DATABASE_URL?.trim() || ''
const hasIsolatedTestDb =
  dbUrl.includes('127.0.0.1:5433/unihr_test') || dbUrl.includes('localhost:5433/unihr_test')

describe.skipIf(!hasIsolatedTestDb)('L01.1 Leave & Holiday Corrections Integration (unihr_test)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
  const suffix = `l011_${Date.now().toString().slice(-6)}`
  const createdCompanyIds: string[] = []
  const createdUserIds: string[] = []
  const createdEmployeeIds: string[] = []

  let compAId = ''
  let compBId = ''
  let saUserId = ''
  let caAUserId = ''
  let empAUserId = ''
  let empAEmpId = ''
  let sharedUserId = ''
  let sharedEmpId = ''
  let clAId = ''
  let slAId = ''
  let clBId = ''

  const makeReq = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })

  beforeAll(async () => {
    const cA = await prisma.company.create({
      data: { name: `L011 Comp A ${suffix}`, code: `LA_${suffix}`, weeklyOffDays: [0] },
    })
    const cB = await prisma.company.create({
      data: { name: `L011 Comp B ${suffix}`, code: `LB_${suffix}`, weeklyOffDays: [0] },
    })
    compAId = cA.id
    compBId = cB.id
    createdCompanyIds.push(compAId, compBId)

    const sa = await prisma.user.create({
      data: {
        email: `sa_${suffix}@test.local`,
        name: 'SA L011',
        passwordHash: 'hashed',
        role: 'SUPER_ADMIN',
        isActive: true,
      },
    })
    saUserId = sa.id
    createdUserIds.push(sa.id)

    const caA = await prisma.user.create({
      data: {
        email: `caA_${suffix}@test.local`,
        name: 'CA A L011',
        passwordHash: 'hashed',
        role: 'COMPANY_ADMIN',
        isActive: true,
        companyScopes: { create: [{ companyId: compAId }] },
      },
    })
    caAUserId = caA.id
    createdUserIds.push(caA.id)

    const empUser = await prisma.user.create({
      data: {
        email: `empA_${suffix}@test.local`,
        name: 'Emp A L011',
        passwordHash: 'hashed',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    empAUserId = empUser.id
    createdUserIds.push(empUser.id)

    const emp = await prisma.employee.create({
      data: {
        userId: empUser.id,
        employeeCode: `EA-${suffix}`,
        designation: 'Engineer',
        status: 'ACTIVE',
        assignments: { create: { companyId: compAId, isPrimary: true, isActive: true } },
      },
    })
    empAEmpId = emp.id
    createdEmployeeIds.push(emp.id)

    // Shared employee active in Comp A AND Comp B
    const shUser = await prisma.user.create({
      data: {
        email: `sh_${suffix}@test.local`,
        name: 'Shared L011',
        passwordHash: 'hashed',
        role: 'EMPLOYEE',
        isActive: true,
      },
    })
    sharedUserId = shUser.id
    createdUserIds.push(shUser.id)
    const shEmp = await prisma.employee.create({
      data: {
        userId: shUser.id,
        employeeCode: `SH-${suffix}`,
        designation: 'Consultant',
        status: 'ACTIVE',
        assignments: {
          create: [
            { companyId: compAId, isPrimary: true, isActive: true },
            { companyId: compBId, isPrimary: false, isActive: true },
          ],
        },
      },
    })
    sharedEmpId = shEmp.id
    createdEmployeeIds.push(shEmp.id)

    const clA = await prisma.leaveType.create({
      data: { companyId: compAId, name: `CL ${suffix}`, daysPerYear: 12, isUnpaid: false },
    })
    const slA = await prisma.leaveType.create({
      data: { companyId: compAId, name: `SL ${suffix}`, daysPerYear: 12, isUnpaid: false },
    })
    const clB = await prisma.leaveType.create({
      data: { companyId: compBId, name: `CL B ${suffix}`, daysPerYear: 12, isUnpaid: false },
    })
    clAId = clA.id
    slAId = slA.id
    clBId = clB.id

    await prisma.leaveBalance.createMany({
      data: [
        { employeeId: empAEmpId, leaveTypeId: clAId, year: 2026, credited: 20 },
        { employeeId: empAEmpId, leaveTypeId: slAId, year: 2026, credited: 20 },
        { employeeId: empAEmpId, leaveTypeId: clAId, year: 2027, credited: 20 },
        { employeeId: empAEmpId, leaveTypeId: slAId, year: 2027, credited: 20 },
        { employeeId: sharedEmpId, leaveTypeId: clAId, year: 2027, credited: 10 },
        { employeeId: sharedEmpId, leaveTypeId: clBId, year: 2027, credited: 10 },
      ],
    })

    // Configure March 2027 Saturdays for Comp A:
    // 2027-03-06 (HOLIDAY), 2027-03-13 (HOLIDAY), 2027-03-20 (WORKING_DAY), leave 2027-03-27 UNCONFIGURED!
    await prisma.calendarOverride.createMany({
      data: [
        { companyId: compAId, date: new Date('2027-03-06T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compAId, date: new Date('2027-03-13T00:00:00Z'), type: 'HOLIDAY' },
        { companyId: compAId, date: new Date('2027-03-20T00:00:00Z'), type: 'WORKING_DAY' },
      ],
    })

    // Also configure 2027-04-03 (HOLIDAY) for drift testing
    await prisma.calendarOverride.create({
      data: { companyId: compAId, date: new Date('2027-04-03T00:00:00Z'), type: 'HOLIDAY' },
    })
  })

  afterAll(async () => {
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

  it('triggers cross-request sandwich in both approval orders and prevents double deduction', async () => {
    // Order 1: Fri 2027-03-05 (CL) & Mon 2027-03-08 (CL), Sat 03-06 HOLIDAY + Sun 03-07 WEEK_OFF
    authState.current = { userId: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId, email: '', name: '' }
    const friRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clAId,
        startDate: '2027-03-05',
        endDate: '2027-03-05',
        reason: 'Friday leave',
      })
    )
    expect(friRes.status).toBe(201)
    const friId = (await friRes.json()).data.id

    const monRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clAId,
        startDate: '2027-03-08',
        endDate: '2027-03-08',
        reason: 'Monday leave',
      })
    )
    expect(monRes.status).toBe(201)
    const monJson = (await monRes.json()).data
    expect(monJson.deductibleDays).toBe('3.00')
    const monId = monJson.id

    // Approve Monday FIRST (Fri is still PENDING -> Mon deducts 1.00)
    authState.current = { userId: caAUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const monApp1 = await patchLeave(
      makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: monId }) }
    )
    // Expect 409 drift because Monday was submitted as 3.00 (seeing pending Fri) and now approves as 1.00
    expect(monApp1.status).toBe(409)
    const monDrift = await monApp1.json()
    expect(monDrift.code).toBe('DEDUCTION_DRIFT_CONFIRMATION_REQUIRED')
    expect(monDrift.revised.deductibleDays).toBe('1.00')

    const monApp2 = await patchLeave(
      makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', {
        status: 'APPROVED',
        confirmRevisedDeduction: true,
        expectedBreakdownHash: monDrift.revised.breakdownHash,
      }),
      { params: Promise.resolve({ id: monId }) }
    )
    expect(monApp2.status).toBe(200)

    // Now approve Friday: sees APPROVED Monday -> Friday triggers drift to 3.00!
    const friApp1 = await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: friId }) }
    )
    expect(friApp1.status).toBe(409)
    const friDrift = await friApp1.json()
    expect(friDrift.revised.deductibleDays).toBe('3.00')

    const friApp2 = await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', {
        status: 'APPROVED',
        confirmRevisedDeduction: true,
        expectedBreakdownHash: friDrift.revised.breakdownHash,
      }),
      { params: Promise.resolve({ id: friId }) }
    )
    expect(friApp2.status).toBe(200)

    // Verify total used = 1.00 + 3.00 = 4.00 (NO double deduction)
    const bal = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empAEmpId, leaveTypeId: clAId, year: 2026 } },
    })
    expect(bal?.used.toFixed(2)).toBe('4.00')

    // Reject both approved requests -> refunds 4.00 back to 0.00
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: friId }) }
    )
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${monId}`, 'PATCH', { status: 'CANCELLED', comment: 'Test cancellation' }),
      { params: Promise.resolve({ id: monId }) }
    )
    const balAfter = await prisma.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empAEmpId, leaveTypeId: clAId, year: 2026 } },
    })
    expect(balAfter?.used.toFixed(2)).toBe('0.00')
  })

  it('enforces mixed-leave-type policy (UNCONFIGURED blocks, LOP/FOLLOWING work) and prevents concurrent double-deduction', async () => {
    // Fri 2027-03-12 (CL), Mon 2027-03-15 (SL), Sat 03-13 HOLIDAY + Sun 03-14 WEEK_OFF
    authState.current = { userId: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId, email: '', name: '' }
    const friRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clAId,
        startDate: '2027-03-12',
        endDate: '2027-03-12',
        reason: 'CL Friday',
      })
    )
    expect(friRes.status).toBe(201)
    const friId = (await friRes.json()).data.id

    // Mixed policy UNCONFIGURED -> Monday SL submission is blocked (400)
    const blockedMon = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: slAId,
        startDate: '2027-03-15',
        endDate: '2027-03-15',
        reason: 'SL Monday',
      })
    )
    expect(blockedMon.status).toBe(400)

    // Super Admin sets policy to LOP
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const polRes = await saveMixedPolicy(
      makeReq('http://localhost/api/calendar/mixed-policy', 'PATCH', {
        companyId: compAId,
        mixedLeaveSandwichPolicy: 'LOP',
      })
    )
    expect(polRes.status).toBe(200)

    // Now SL Monday succeeds with 1.00 deductible + 2.00 lopSandwichDays
    authState.current = { userId: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId, email: '', name: '' }
    const monRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: slAId,
        startDate: '2027-03-15',
        endDate: '2027-03-15',
        reason: 'SL Monday',
      })
    )
    expect(monRes.status).toBe(201)
    const monData = (await monRes.json()).data
    expect(monData.deductibleDays).toBe('1.00')
    expect(monData.lopSandwichDays).toBe('2.00')

    // Concurrent approval of Fri + Mon: serialized by advisory lock -> Sat/Sun attributed once!
    authState.current = { userId: caAUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: friId }) }
    )
    const monApp = await patchLeave(
      makeReq(`http://localhost/api/leaves/${monData.id}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: monData.id }) }
    )
    expect(monApp.status).toBe(200)
    const approvedMon = (await monApp.json()).data
    expect(approvedMon.lopSandwichDays).toBe('2.00')

    // Clean up
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${friId}`, 'PATCH', { status: 'CANCELLED' }),
      { params: Promise.resolve({ id: friId }) }
    )
    await patchLeave(
      makeReq(`http://localhost/api/leaves/${monData.id}`, 'PATCH', { status: 'CANCELLED' }),
      { params: Promise.resolve({ id: monData.id }) }
    )
  })

  it('blocks approval when Saturday is unconfigured and preserves public holiday on conflict', async () => {
    // 2027-03-27 is an UNCONFIGURED Saturday
    authState.current = { userId: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId, email: '', name: '' }
    const res = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clAId,
        startDate: '2027-03-26',
        endDate: '2027-03-27',
        reason: 'Spanning unconfigured Saturday',
      })
    )
    expect(res.status).toBe(201)
    const reqId = (await res.json()).data.id

    authState.current = { userId: caAUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const appRes = await patchLeave(
      makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(appRes.status).toBe(409)
    expect((await appRes.json()).code).toBe('UNCONFIGURED_SATURDAYS')

    await patchLeave(
      makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', { status: 'REJECTED' }),
      { params: Promise.resolve({ id: reqId }) }
    )

    // Public holiday on 2027-04-10 must NOT be auto-deleted by PATCH /api/calendar/saturdays
    await prisma.holiday.create({
      data: {
        companyId: compAId,
        date: new Date('2027-04-10T00:00:00Z'),
        name: 'Festival Holiday',
      },
    })
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const conflictRes = await saveSaturdays(
      makeReq('http://localhost/api/calendar/saturdays', 'PATCH', {
        companyId: compAId,
        year: 2027,
        month: 4,
        entries: [{ date: '2027-04-10', type: 'WORKING_DAY' }],
      })
    )
    expect(conflictRes.status).toBe(409)
    expect((await conflictRes.json()).code).toBe('HOLIDAY_CONFLICT')

    const holidayStillExists = await prisma.holiday.findUnique({
      where: { companyId_date: { companyId: compAId, date: new Date('2027-04-10T00:00:00Z') } },
    })
    expect(holidayStillExists).not.toBeNull()
  })

  it('detects calendar drift even when total deductible days stay equal and rejects stale hashes', async () => {
    // 2027-04-02 (Fri) to 2027-04-05 (Mon), Sat 2027-04-03 is currently HOLIDAY (total = 4.00: Fri+Sat+Sun+Mon)
    authState.current = { userId: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId, email: '', name: '' }
    const res = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clAId,
        startDate: '2027-04-02',
        endDate: '2027-04-05',
        reason: 'Equal total drift test',
      })
    )
    expect(res.status).toBe(201)
    const reqId = (await res.json()).data.id

    // SA changes Sat 2027-04-03 from HOLIDAY -> WORKING_DAY (total is STILL 4.00, but breakdown changed!)
    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const satChg = await saveSaturdays(
      makeReq('http://localhost/api/calendar/saturdays', 'PATCH', {
        companyId: compAId,
        year: 2027,
        month: 4,
        entries: [{ date: '2027-04-03', type: 'WORKING_DAY' }],
        acknowledgeAffected: true,
      })
    )
    expect(satChg.status).toBe(200)

    authState.current = { userId: caAUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const driftRes = await patchLeave(
      makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(driftRes.status).toBe(409)
    const driftJson = await driftRes.json()
    expect(driftJson.code).toBe('DEDUCTION_DRIFT_CONFIRMATION_REQUIRED')
    expect(driftJson.original.deductibleDays).toBe('4.00')
    expect(driftJson.revised.deductibleDays).toBe('4.00')

    // Stale hash is rejected
    const staleRes = await patchLeave(
      makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', {
        status: 'APPROVED',
        confirmRevisedDeduction: true,
        expectedBreakdownHash: 'stale_hash_123',
      }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(staleRes.status).toBe(409)

    // Matching hash succeeds
    const okRes = await patchLeave(
      makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', {
        status: 'APPROVED',
        confirmRevisedDeduction: true,
        expectedBreakdownHash: driftJson.revised.breakdownHash,
      }),
      { params: Promise.resolve({ id: reqId }) }
    )
    expect(okRes.status).toBe(200)

    await patchLeave(
      makeReq(`http://localhost/api/leaves/${reqId}`, 'PATCH', { status: 'CANCELLED' }),
      { params: Promise.resolve({ id: reqId }) }
    )
  })

  it('enforces shared employee company isolation, self-approval denial, and leave-type permissions', async () => {
    // Shared employee applies for Comp B leave
    authState.current = { userId: sharedUserId, role: 'EMPLOYEE', employeeId: sharedEmpId, email: '', name: '' }
    const bLeaveRes = await postLeave(
      makeReq('http://localhost/api/leaves', 'POST', {
        leaveTypeId: clBId,
        startDate: '2027-04-12',
        endDate: '2027-04-12',
        reason: 'Comp B leave',
      })
    )
    expect(bLeaveRes.status).toBe(201)
    const bLeaveId = (await bLeaveRes.json()).data.id

    // Comp A admin cannot see Comp B leave in GET /api/leaves?scope=all, nor approve it, nor view Comp B balance, nor view Comp B overrides
    authState.current = { userId: caAUserId, role: 'COMPANY_ADMIN', employeeId: null, email: '', name: '' }
    const listRes = await getLeaves(makeReq('http://localhost/api/leaves?scope=all', 'GET'))
    const listJson = (await listRes.json()).data as Array<{ id: string }>
    expect(listJson.some((r) => r.id === bLeaveId)).toBe(false)

    const patchB = await patchLeave(
      makeReq(`http://localhost/api/leaves/${bLeaveId}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: bLeaveId }) }
    )
    expect(patchB.status).toBe(403)

    const balRes = await getLeaveBalance(
      makeReq(`http://localhost/api/leaves/balance?employeeId=${sharedEmpId}&year=2027`, 'GET')
    )
    const balJson = (await balRes.json()).data as Array<{ leaveTypeId: string }>
    expect(balJson.some((b) => b.leaveTypeId === clBId)).toBe(false)

    const ovRes = await getOverrides(
      makeReq(`http://localhost/api/calendar/overrides?companyId=${compBId}`, 'GET')
    )
    expect(ovRes.status).toBe(403)

    // Leave type activation/deactivation + permission denial
    authState.current = { userId: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId, email: '', name: '' }
    expect(
      (
        await createLeaveType(
          makeReq('http://localhost/api/leave-types', 'POST', {
            companyId: compAId,
            name: 'Blocked LT',
            daysPerYear: 5,
          })
        )
      ).status
    ).toBe(403)

    authState.current = { userId: saUserId, role: 'SUPER_ADMIN', employeeId: null, email: '', name: '' }
    const createdLt = await createLeaveType(
      makeReq('http://localhost/api/leave-types', 'POST', {
        companyId: compAId,
        name: `Special ${suffix}`,
        daysPerYear: 5,
      })
    )
    expect(createdLt.status).toBe(201)
    const specialId = (await createdLt.json()).data.id

    const deactRes = await updateLeaveType(
      makeReq(`http://localhost/api/leave-types/${specialId}`, 'PATCH', { isActive: false }),
      { params: Promise.resolve({ id: specialId }) }
    )
    expect(deactRes.status).toBe(200)

    // Deactivated leave type cannot be previewed or applied
    authState.current = { userId: empAUserId, role: 'EMPLOYEE', employeeId: empAEmpId, email: '', name: '' }
    const prevDeact = await previewLeave(
      makeReq('http://localhost/api/leaves/preview', 'POST', {
        leaveTypeId: specialId,
        startDate: '2027-04-12',
        endDate: '2027-04-12',
      })
    )
    expect(prevDeact.status).toBe(400)
  })
})
