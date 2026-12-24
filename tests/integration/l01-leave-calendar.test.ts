import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { POST as applyLeave, GET as listLeaves } from '@/app/api/leaves/route'
import { PATCH as reviewLeave } from '@/app/api/leaves/[id]/route'
import { POST as previewLeave } from '@/app/api/leaves/preview/route'
import {
  GET as readSaturdays,
  PATCH as saveSaturdays,
} from '@/app/api/calendar/saturdays/route'
import { POST as createOverride } from '@/app/api/calendar/overrides/route'
import { GET as readMonth } from '@/app/api/calendar/month/route'

const BASE = 'http://localhost:3001'

function req(url: string, method: string, body?: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

// March 2027 (the reference month):
//   04 Thu | 05 Fri | 06 Sat | 07 Sun | 08 Mon | ... | 12 Fri | 13 Sat | 14 Sun | 15 Mon
//   16 Tue | ... | 19 Fri | 20 Sat | 21 Sun | 22 Mon
const D = {
  thu: '2027-03-04',
  fri: '2027-03-05',
  sat: '2027-03-06',
  sun: '2027-03-07',
  mon: '2027-03-08',
  thu2: '2027-03-11',
  fri2: '2027-03-12',
  sat2: '2027-03-13',
  sun2: '2027-03-14',
  mon2: '2027-03-15',
  tue: '2027-03-16',
  thu3: '2027-03-18',
  fri3: '2027-03-19',
  sat3: '2027-03-20',
  sun3: '2027-03-21',
  mon3: '2027-03-22',
  unconfiguredSat: '2027-03-27',
  aprilSat: '2027-04-10',
}

describe('L01 - leave & holiday management (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compA = `l01_a_${suffix}`
  const compB = `l01_b_${suffix}`
  const saUser = `l01_sa_${suffix}`
  const empAUser = `l01_ea_${suffix}`
  const empBUser = `l01_eb_${suffix}`
  const empCUser = `l01_ec_${suffix}`
  const sharedUser = `l01_sh_${suffix}`
  const hrUser = `l01_hr_${suffix}`

  const empA = `l01_e_a_${suffix}`
  const empB = `l01_e_b_${suffix}`
  const empC = `l01_e_c_${suffix}`
  const empShared = `l01_e_sh_${suffix}`
  const empHr = `l01_e_hr_${suffix}`

  const ltA = `l01_lt_a_${suffix}`
  const ltB = `l01_lt_b_${suffix}`

  const LEAVE_YEAR = 2026 // April 2026 - March 2027

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe('SELECT current_database() AS db')) as Array<{ db: string }>
    if (rows[0]?.db !== 'unihr_test') {
      throw new Error(`Refusing integration test against non-test DB: ${rows[0]?.db}`)
    }

    const pwd = hashPassword('TestPass@123')
    await db.company.createMany({
      data: [
        { id: compA, name: `L01 A ${suffix}`, code: `LA${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compB, name: `L01 B ${suffix}`, code: `LB${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })
    await db.user.createMany({
      data: [
        { id: saUser, email: `l01_sa_${suffix}@unihr.test`, name: 'L01 Super Admin', passwordHash: pwd, role: 'SUPER_ADMIN', isActive: true },
        { id: empAUser, email: `l01_ea_${suffix}@unihr.test`, name: 'L01 Emp A', passwordHash: pwd, role: 'EMPLOYEE', isActive: true },
        { id: empBUser, email: `l01_eb_${suffix}@unihr.test`, name: 'L01 Emp B', passwordHash: pwd, role: 'EMPLOYEE', isActive: true },
        { id: empCUser, email: `l01_ec_${suffix}@unihr.test`, name: 'L01 Emp C', passwordHash: pwd, role: 'EMPLOYEE', isActive: true },
        { id: sharedUser, email: `l01_sh_${suffix}@unihr.test`, name: 'L01 Shared', passwordHash: pwd, role: 'EMPLOYEE', isActive: true },
        { id: hrUser, email: `l01_hr_${suffix}@unihr.test`, name: 'L01 HR', passwordHash: pwd, role: 'HR', isActive: true },
      ],
    })
    await db.employee.createMany({
      data: [
        { id: empA, userId: empAUser, employeeCode: `L01-A-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2023-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: empB, userId: empBUser, employeeCode: `L01-B-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2023-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: empC, userId: empCUser, employeeCode: `L01-C-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2023-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: empShared, userId: sharedUser, employeeCode: `L01-SH-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2023-01-01T00:00:00.000Z'), status: 'ACTIVE' },
        { id: empHr, userId: hrUser, employeeCode: `L01-HR-${suffix}`, baseSalary: new Prisma.Decimal('30000.00'), joinedAt: new Date('2023-01-01T00:00:00.000Z'), status: 'ACTIVE' },
      ],
    })
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empA, companyId: compA, isPrimary: true, isActive: true },
        { employeeId: empB, companyId: compB, isPrimary: true, isActive: true },
        { employeeId: empC, companyId: compA, isPrimary: true, isActive: true },
        { employeeId: empShared, companyId: compA, isPrimary: true, isActive: true },
        { employeeId: empShared, companyId: compB, isPrimary: false, isActive: true },
        { employeeId: empHr, companyId: compA, isPrimary: true, isActive: true },
      ],
    })
    await db.leaveType.createMany({
      data: [
        { id: ltA, companyId: compA, name: `L01 Annual ${suffix}`, daysPerYear: 12, isUnpaid: false },
        { id: ltB, companyId: compB, name: `L01 Annual ${suffix}`, daysPerYear: 12, isUnpaid: false },
      ],
    })
    await db.leaveBalance.createMany({
      data: [
        { employeeId: empA, leaveTypeId: ltA, year: LEAVE_YEAR, credited: new Prisma.Decimal('20.00'), carriedForward: new Prisma.Decimal('0.00'), used: new Prisma.Decimal('0.00') },
        { employeeId: empB, leaveTypeId: ltB, year: LEAVE_YEAR, credited: new Prisma.Decimal('20.00'), carriedForward: new Prisma.Decimal('0.00'), used: new Prisma.Decimal('0.00') },
        { employeeId: empC, leaveTypeId: ltA, year: LEAVE_YEAR, credited: new Prisma.Decimal('20.00'), carriedForward: new Prisma.Decimal('0.00'), used: new Prisma.Decimal('0.00') },
        { employeeId: empShared, leaveTypeId: ltA, year: LEAVE_YEAR, credited: new Prisma.Decimal('20.00'), carriedForward: new Prisma.Decimal('0.00'), used: new Prisma.Decimal('0.00') },
        { employeeId: empShared, leaveTypeId: ltB, year: LEAVE_YEAR, credited: new Prisma.Decimal('20.00'), carriedForward: new Prisma.Decimal('0.00'), used: new Prisma.Decimal('0.00') },
      ],
    })

    // Company A: the first Saturday of March is a holiday, the second Saturday is a working day.
    await db.calendarOverride.createMany({
      data: [
        { companyId: compA, date: new Date(`${D.sat}T00:00:00.000Z`), type: 'HOLIDAY', description: 'L01 company retreat' },
        { companyId: compA, date: new Date(`${D.sat2}T00:00:00.000Z`), type: 'WORKING_DAY', description: 'L01 working Saturday' },
      ],
    })
    // Company B: the second Saturday is a working day, the third Saturday is a holiday.
    await db.calendarOverride.createMany({
      data: [
        { companyId: compB, date: new Date(`${D.sat2}T00:00:00.000Z`), type: 'WORKING_DAY', description: 'L01 company B working Saturday' },
        { companyId: compB, date: new Date(`${D.sat3}T00:00:00.000Z`), type: 'HOLIDAY', description: 'L01 company B retreat' },
      ],
    })
    // Company A: a public holiday that falls on a Sunday (weekly off) must not be double counted.
    await db.holiday.createMany({
      data: [
        { companyId: compA, date: new Date(`${D.sun}T00:00:00.000Z`), name: 'L01 Sunday holiday' },
      ],
    })
  })

  afterAll(async () => {
    await db.notification.deleteMany({ where: { userId: { in: [saUser, empAUser, empBUser, empCUser, sharedUser, hrUser] } } })
    await db.auditLog.deleteMany({ where: { entityId: { in: [compA, compB, ltA, ltB] } } })
    await db.attendance.deleteMany({ where: { employeeId: { in: [empA, empB, empC, empShared, empHr] } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: [empA, empB, empC, empShared, empHr] } } })
    await db.leaveBalance.deleteMany({ where: { employeeId: { in: [empA, empB, empC, empShared, empHr] } } })
    await db.calendarOverride.deleteMany({ where: { companyId: { in: [compA, compB] } } })
    await db.holiday.deleteMany({ where: { companyId: { in: [compA, compB] } } })
    await db.leaveType.deleteMany({ where: { id: { in: [ltA, ltB] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { employeeId: { in: [empA, empB, empC, empShared, empHr] } } })
    await db.employee.deleteMany({ where: { id: { in: [empA, empB, empC, empShared, empHr] } } })
    await db.user.deleteMany({ where: { id: { in: [saUser, empAUser, empBUser, empCUser, sharedUser, hrUser] } } })
    await db.company.deleteMany({ where: { id: { in: [compA, compB] } } })
  })

  function asUser(userId: string, role: string, employeeId: string | null) {
    currentAuthUser = { id: userId, role, employeeId }
  }

  it('T1: a Saturday configured as a holiday is not deducted, an unconfigured Saturday is a working day', async () => {
    // Company A declares 2027-03-06 as a holiday Saturday, company B does not.
    asUser(empAUser, 'EMPLOYEE', empA)
    const resA = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltA, startDate: D.fri, endDate: D.sat, reason: 'L01 company A leave' })
    )
    expect(resA.status).toBe(201)
    const bodyA = await resA.json()
    expect(bodyA.data.deductibleDays).toBe('1.00')

    asUser(empBUser, 'EMPLOYEE', empB)
    const resB = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltB, startDate: D.fri, endDate: D.sat, reason: 'L01 company B leave' })
    )
    expect(resB.status).toBe(201)
    const bodyB = await resB.json()
    expect(bodyB.data.deductibleDays).toBe('2.00')
  })

  it('T2: weekly offs and holidays enclosed between leave days are deducted as sandwich days', async () => {
    asUser(empCUser, 'EMPLOYEE', empC)
    const res = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltA, startDate: D.fri, endDate: D.mon, reason: 'L01 sandwich leave' })
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    // Fri + Mon working, Sat holiday + Sun weekly off sandwiched in between
    expect(body.data.deductibleDays).toBe('4.00')

    const previewRes = await previewLeave(
      req('/api/leaves/preview', 'POST', { leaveTypeId: ltA, startDate: D.fri, endDate: D.mon })
    )
    expect(previewRes.status).toBe(200)
    const preview = await previewRes.json()
    expect(preview.data.workingLeaveDays).toBe('2.00')
    expect(preview.data.sandwichDays).toBe('2.00')
    expect(preview.data.weeklyOffDays).toBe('1.00')
    expect(preview.data.publicHolidayDays).toBe('1.00')
    expect(preview.data.totalDeductibleDays).toBe('4.00')
  })

  it('T3: a public holiday that falls on a weekly off is never counted twice', async () => {
    // Company A declares a holiday on Sunday 2027-03-07, which is also the weekly off.
    asUser(sharedUser, 'EMPLOYEE', empShared)
    const res = await previewLeave(
      req('/api/leaves/preview', 'POST', { leaveTypeId: ltA, startDate: D.fri, endDate: D.mon })
    )
    expect(res.status).toBe(200)
    const preview = await res.json()
    expect(preview.data.weeklyOffDays).toBe('1.00')
    expect(preview.data.publicHolidayDays).toBe('1.00') // only the Saturday holiday
    expect(preview.data.sandwichDays).toBe('2.00')
    expect(preview.data.totalDeductibleDays).toBe('4.00')

    const sunday = preview.data.breakdown.find((row: { dateKey: string }) => row.dateKey === D.sun)
    expect(sunday.status).toBe('WEEK_OFF')
  })

  it('T4: separate requests around a weekend are not sandwiched across requests', async () => {
    asUser(empCUser, 'EMPLOYEE', empC)
    const friday = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltA, startDate: D.fri2, endDate: D.fri2, reason: 'L01 friday only' })
    )
    expect(friday.status).toBe(201)
    expect((await friday.json()).data.deductibleDays).toBe('1.00')

    asUser(empAUser, 'EMPLOYEE', empA)
    const monday = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltA, startDate: D.mon2, endDate: D.mon2, reason: 'L01 monday only' })
    )
    expect(monday.status).toBe(201)
    expect((await monday.json()).data.deductibleDays).toBe('1.00')
  })

  it('T5: the monthly Saturday configuration is company specific and flags unconfigured Saturdays', async () => {
    asUser(saUser, 'SUPER_ADMIN', null)
    const march = await readSaturdays(req(`/api/calendar/saturdays?companyId=${compA}&month=3&year=2027`, 'GET'))
    expect(march.status).toBe(200)
    const marchBody = await march.json()
    expect(marchBody.data.canEdit).toBe(true)
    const marchSaturday = marchBody.data.saturdays.find((s: { dateKey: string }) => s.dateKey === D.sat)
    expect(marchSaturday.configured).toBe(true)
    expect(marchSaturday.resolvedStatus).toBe('HOLIDAY')

    const marchUnconfigured = marchBody.data.saturdays.find((s: { dateKey: string }) => s.dateKey === D.unconfiguredSat)
    expect(marchUnconfigured.configured).toBe(false)
    expect(marchUnconfigured.resolvedStatus).toBe('WORKING_DAY')

    const april = await readSaturdays(req(`/api/calendar/saturdays?companyId=${compA}&month=4&year=2027`, 'GET'))
    const aprilBody = await april.json()
    const aprilSaturday = aprilBody.data.saturdays.find((s: { dateKey: string }) => s.dateKey === D.aprilSat)
    expect(aprilSaturday.configured).toBe(false)

    const companyB = await readSaturdays(req(`/api/calendar/saturdays?companyId=${compB}&month=3&year=2027`, 'GET'))
    const companyBSaturday = (await companyB.json()).data.saturdays.find((s: { dateKey: string }) => s.dateKey === D.sat)
    expect(companyBSaturday.configured).toBe(false)
    expect(companyBSaturday.resolvedStatus).toBe('WORKING_DAY')
  })

  it('T6: only a Super Admin may change the Saturday configuration', async () => {
    asUser(empAUser, 'EMPLOYEE', empA)
    const denied = await saveSaturdays(
      req('/api/calendar/saturdays', 'PATCH', {
        companyId: compA,
        month: 3,
        year: 2027,
        entries: [{ date: D.sat, type: 'WORKING_DAY' }],
      })
    )
    expect(denied.status).toBe(403)

    asUser(hrUser, 'HR', empHr)
    const deniedHr = await saveSaturdays(
      req('/api/calendar/saturdays', 'PATCH', {
        companyId: compA,
        month: 3,
        year: 2027,
        entries: [{ date: D.sat, type: 'WORKING_DAY' }],
      })
    )
    expect(deniedHr.status).toBe(403)

    // A date that is not a Saturday of the selected month is rejected
    asUser(saUser, 'SUPER_ADMIN', null)
    const invalid = await saveSaturdays(
      req('/api/calendar/saturdays', 'PATCH', {
        companyId: compA,
        month: 3,
        year: 2027,
        entries: [{ date: '2027-03-09', type: 'WORKING_DAY' }],
      })
    )
    expect(invalid.status).toBe(400)
  })

  it('T7: a shared employee is deducted against the calendar of the applied leave type company', async () => {
    // Company A declares 2027-03-06 as a holiday, company B does not.
    asUser(sharedUser, 'EMPLOYEE', empShared)
    const resB = await previewLeave(
      req('/api/leaves/preview', 'POST', { leaveTypeId: ltB, startDate: D.fri, endDate: D.mon })
    )
    expect(resB.status).toBe(200)
    const previewB = await resB.json()
    expect(previewB.data.companyId).toBe(compB)
    expect(previewB.data.workingLeaveDays).toBe('3.00')
    expect(previewB.data.sandwichDays).toBe('1.00')
    expect(previewB.data.totalDeductibleDays).toBe('4.00')
  })

  it('T8: approving deducts the balance exactly once and a second approval is rejected', async () => {
    asUser(empCUser, 'EMPLOYEE', empC)
    const applied = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltA, startDate: D.thu, endDate: D.thu, reason: 'L01 single day' })
    )
    expect(applied.status).toBe(201)
    const created = await applied.json()

    asUser(saUser, 'SUPER_ADMIN', null)
    const approve = await reviewLeave(
      req(`/api/leaves/${created.data.id}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(approve.status).toBe(200)

    const balance = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empC, leaveTypeId: ltA, year: LEAVE_YEAR } },
    })
    expect(balance?.used.toFixed(2)).toBe('1.00')

    const second = await reviewLeave(
      req(`/api/leaves/${created.data.id}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(second.status).toBe(400)

    const balanceAfter = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empC, leaveTypeId: ltA, year: LEAVE_YEAR } },
    })
    expect(balanceAfter?.used.toFixed(2)).toBe('1.00')
  })

  it('T9: concurrent approvals of the same request deduct the balance only once', async () => {
    asUser(empAUser, 'EMPLOYEE', empA)
    const applied = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltA, startDate: D.fri2, endDate: D.fri2, reason: 'L01 race' })
    )
    expect(applied.status).toBe(201)
    const created = await applied.json()

    asUser(saUser, 'SUPER_ADMIN', null)
    const approveReq = () =>
      reviewLeave(
        req(`/api/leaves/${created.data.id}`, 'PATCH', { status: 'APPROVED' }),
        { params: Promise.resolve({ id: created.data.id }) }
      )
    const [first, second] = await Promise.all([approveReq(), approveReq()])
    const statuses = [first.status, second.status].sort()
    expect(statuses).toEqual([200, 409])

    const balance = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empA, leaveTypeId: ltA, year: LEAVE_YEAR } },
    })
    expect(balance?.used.toFixed(2)).toBe('1.00')
  })

  it('T10: a calendar change inside an approved leave is blocked until it is acknowledged', async () => {
    asUser(empBUser, 'EMPLOYEE', empB)
    const applied = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltB, startDate: D.fri2, endDate: D.sat2, reason: 'L01 saturday leave' })
    )
    expect(applied.status).toBe(201)
    const created = await applied.json()
    expect(created.data.deductibleDays).toBe('2.00')

    asUser(saUser, 'SUPER_ADMIN', null)
    const approve = await reviewLeave(
      req(`/api/leaves/${created.data.id}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(approve.status).toBe(200)

    const blocked = await saveSaturdays(
      req('/api/calendar/saturdays', 'PATCH', {
        companyId: compB,
        month: 3,
        year: 2027,
        entries: [{ date: D.sat2, type: 'HOLIDAY' }],
      })
    )
    expect(blocked.status).toBe(409)
    const blockedBody = await blocked.json()
    expect(Array.isArray(blockedBody.affectedLeaveRequests)).toBe(true)
    expect(blockedBody.affectedLeaveRequests.length).toBeGreaterThan(0)

    const acknowledged = await saveSaturdays(
      req('/api/calendar/saturdays', 'PATCH', {
        companyId: compB,
        month: 3,
        year: 2027,
        entries: [{ date: D.sat2, type: 'HOLIDAY' }],
        acknowledgeAffected: true,
      })
    )
    expect(acknowledged.status).toBe(200)

    // The approved leave is never rewritten by the calendar change
    const after = await db.leaveRequest.findUnique({ where: { id: created.data.id } })
    expect(after?.deductibleDays.toFixed(2)).toBe('2.00')
  })

  it('T11: approval is blocked when the working calendar changed after submission', async () => {
    asUser(empCUser, 'EMPLOYEE', empC)
    const applied = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltA, startDate: D.tue, endDate: D.tue, reason: 'L01 drift' })
    )
    expect(applied.status).toBe(201)
    const created = await applied.json()
    expect(created.data.deductibleDays).toBe('1.00')

    // The owner changes the calendar for that date after submission
    asUser(saUser, 'SUPER_ADMIN', null)
    const override = await createOverride(
      req('/api/calendar/overrides', 'POST', {
        companyId: compA,
        date: D.tue,
        type: 'HOLIDAY',
        acknowledgeAffected: true,
      })
    )
    expect(override.status).toBe(201)

    const approve = await reviewLeave(
      req(`/api/leaves/${created.data.id}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(approve.status).toBe(409)
    const approveBody = await approve.json()
    expect(approveBody.error).toMatch(/calendar changed/i)

    const balance = await db.leaveBalance.findUnique({
      where: { employeeId_leaveTypeId_year: { employeeId: empC, leaveTypeId: ltA, year: LEAVE_YEAR } },
    })
    expect(balance?.used.toFixed(2)).toBe('1.00') // unchanged by the blocked approval
  })

  it('T12: approval marks only working days as leave and preserves recorded holiday attendance', async () => {
    // Attendance already recorded on the holiday / weekly off days must survive
    await db.attendance.createMany({
      data: [
        { employeeId: empB, companyId: compB, date: new Date(`${D.sat3}T00:00:00.000Z`), status: 'PRESENT', source: 'BIOMETRIC' },
        { employeeId: empB, companyId: compB, date: new Date(`${D.sun3}T00:00:00.000Z`), status: 'PRESENT', source: 'BIOMETRIC' },
      ],
    })

    asUser(empBUser, 'EMPLOYEE', empB)
    const applied = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltB, startDate: D.fri3, endDate: D.mon3, reason: 'L01 attendance' })
    )
    expect(applied.status).toBe(201)
    const created = await applied.json()
    expect(created.data.deductibleDays).toBe('4.00')

    asUser(saUser, 'SUPER_ADMIN', null)
    const approve = await reviewLeave(
      req(`/api/leaves/${created.data.id}`, 'PATCH', { status: 'APPROVED' }),
      { params: Promise.resolve({ id: created.data.id }) }
    )
    expect(approve.status).toBe(200)

    const rows = await db.attendance.findMany({
      where: { employeeId: empB, companyId: compB, date: { gte: new Date(`${D.fri3}T00:00:00.000Z`), lte: new Date(`${D.mon3}T00:00:00.000Z`) } },
      orderBy: { date: 'asc' },
    })
    const byKey = new Map(rows.map((row) => [row.date.toISOString().slice(0, 10), row]))

    // Working days of company B in the range: Fri 19 and Mon 22
    expect(byKey.get(D.fri3)?.status).toBe('LEAVE')
    expect(byKey.get(D.mon3)?.status).toBe('LEAVE')
    // The holiday Saturday and the Sunday keep their recorded attendance: no false absence
    expect(byKey.get(D.sat3)?.status).toBe('PRESENT')
    expect(byKey.get(D.sun3)?.status).toBe('PRESENT')
  })

  it('T13: a range without any working day is rejected', async () => {
    asUser(empAUser, 'EMPLOYEE', empA)
    const res = await applyLeave(
      req('/api/leaves', 'POST', { leaveTypeId: ltA, startDate: D.sun3, endDate: D.sun3, reason: 'L01 sunday only' })
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/no working days/i)
  })

  it('T14: the month view exposes the working calendar of the authorised company only', async () => {
    asUser(saUser, 'SUPER_ADMIN', null)
    const month = await readMonth(req(`/api/calendar/month?companyId=${compA}&month=3&year=2027`, 'GET'))
    expect(month.status).toBe(200)
    const body = await month.json()
    expect(body.data.days.length).toBe(31)
    const saturday = body.data.days.find((d: { dateKey: string }) => d.dateKey === D.sat)
    expect(saturday.status).toBe('HOLIDAY')
    expect(saturday.label).toBe('L01 company retreat')
    const sunday = body.data.days.find((d: { dateKey: string }) => d.dateKey === D.sun)
    expect(sunday.status).toBe('WEEK_OFF')
    expect(body.data.canEdit).toBe(true)

    // An employee may only read the calendars of the companies they are assigned to
    asUser(empAUser, 'EMPLOYEE', empA)
    const own = await readMonth(req(`/api/calendar/month?companyId=${compA}&month=3&year=2027`, 'GET'))
    expect(own.status).toBe(200)
    expect((await own.json()).data.canEdit).toBe(false)

    const foreign = await readMonth(req(`/api/calendar/month?companyId=${compB}&month=3&year=2027`, 'GET'))
    expect(foreign.status).toBe(403)
  })

  it('T15: leave listings expose the calendar-aware deduction', async () => {
    asUser(empCUser, 'EMPLOYEE', empC)
    const list = await listLeaves(req('/api/leaves?scope=mine', 'GET'))
    expect(list.status).toBe(200)
    const body = await list.json()
    expect(body.data.length).toBeGreaterThan(0)
    for (const row of body.data) {
      expect(row).toHaveProperty('deductibleDays')
      expect(typeof row.deductibleDays).toBe('string')
      expect(row).not.toHaveProperty('days')
    }
  })
})
