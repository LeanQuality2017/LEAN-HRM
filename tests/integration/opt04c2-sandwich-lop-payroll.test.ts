import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'
process.env.EMAIL_ENABLED = 'false'
process.env.ENABLE_COMPANY_MAIL = 'false'

let currentSession: { user: { id: string } } | null = null

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => currentSession),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import {
  ATTENDANCE_STATUS,
  LEAVE_STATUS,
  MIXED_LEAVE_SANDWICH_POLICY,
  PAYROLL_STATUS,
  ROLES,
  type MixedLeaveSandwichPolicy,
} from '@/lib/constants'
import { PATCH as patchLeave } from '@/app/api/leaves/[id]/route'
import { POST as requestCancelPOST, PATCH as reviewCancelPATCH } from '@/app/api/leaves/[id]/cancel/route'
import { loadAttendanceSummary, loadBatchAttendanceInputs, summarizeAttendance } from '@/lib/payroll/inputs'
import { computePayslip } from '@/lib/payroll/engine'
import { generatePayrollRun } from '@/lib/payroll/run-service'
import { recalculateDraftEmployeeLine } from '@/lib/payroll/recalculate-draft'
import { computeFinalPeriodSalary } from '@/lib/settlement/final-salary'
import { PayrollCalculationError } from '@/lib/payroll/errors'

const BASE = 'http://localhost:3001'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function seedSaturdays(companyId: string, dates: string[], type: 'HOLIDAY' | 'WORKING_DAY' = 'HOLIDAY') {
  await db.calendarOverride.createMany({
    data: dates.map((d) => ({
      companyId,
      date: new Date(`${d}T00:00:00.000Z`),
      type,
    })),
    skipDuplicates: true,
  })
}

async function seedMonthAttendance(
  employeeId: string,
  companyId: string,
  year: number,
  month: number,
  fromDay = 1,
  toDay?: number
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastDay = toDay ?? daysInMonth
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = fromDay; d <= lastDay; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: dt.getUTCDay() === 0 ? ATTENDANCE_STATUS.WEEK_OFF : ATTENDANCE_STATUS.PRESENT,
      isLop: false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

async function approveWithDriftAutoConfirm(leaveId: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await patchLeave(
    jsonReq(`/api/leaves/${leaveId}`, 'PATCH', { status: LEAVE_STATUS.APPROVED }),
    { params: Promise.resolve({ id: leaveId }) }
  )
  const json = (await res.json()) as Record<string, unknown>
  if (res.status === 409 && json.code === 'DEDUCTION_DRIFT_CONFIRMATION_REQUIRED') {
    const revised = json.revised as { breakdownHash?: string } | undefined
    const res2 = await patchLeave(
      jsonReq(`/api/leaves/${leaveId}`, 'PATCH', {
        status: LEAVE_STATUS.APPROVED,
        confirmRevisedDeduction: true,
        expectedBreakdownHash: revised?.breakdownHash,
      }),
      { params: Promise.resolve({ id: leaveId }) }
    )
    return { status: res2.status, json: (await res2.json()) as Record<string, unknown> }
  }
  return { status: res.status, json }
}

function monthBounds(year: number, month: number): { monthStart: Date; monthEnd: Date } {
  return {
    monthStart: new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0)),
    monthEnd: new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)),
  }
}

describe('OPT-04C.2 FIN-12: Sandwich LOP Payroll Integration (unihr_test)', () => {
  const suffix = `f12_${Date.now().toString().slice(-6)}`
  const compLqsId = `${suffix}_lqs`
  const compLkeId = `${suffix}_lke`
  const compYbwId = `${suffix}_ybw`
  const compPrecId = `${suffix}_prec`
  const compFollId = `${suffix}_foll`
  const compExemId = `${suffix}_exem`
  const compHistId = `${suffix}_hist`
  const compLockId = `${suffix}_lock`
  const compFnfId = `${suffix}_fnf`
  const compTzId = `${suffix}_tz`

  const saUserId = `${suffix}_sa_u`
  const ownerEmpUserId = `${suffix}_own_u`
  const allCompanyIds = [
    compLqsId,
    compLkeId,
    compYbwId,
    compPrecId,
    compFollId,
    compExemId,
    compHistId,
    compLockId,
    compFnfId,
    compTzId,
  ]
  const createdUserIds: string[] = [saUserId, ownerEmpUserId]
  const createdEmployeeIds: string[] = []
  const leaveTypeByComp = new Map<string, { cl: string; sl: string; unpaid: string }>()

  let saAuth: { userId: string; role: string; employeeId: string | null; name: string }

  async function createEmployeeFixture(params: {
    key: string
    companyIds: string[]
    joinedAt?: string
    exitDate?: string | null
    baseSalary?: string
    role?: string
  }): Promise<{ userId: string; employeeId: string }> {
    const pwd = hashPassword('Fin12Test!1')
    const userId = `${suffix}_${params.key}_u`
    const employeeId = `${suffix}_${params.key}_e`
    createdUserIds.push(userId)
    createdEmployeeIds.push(employeeId)

    await db.user.create({
      data: {
        id: userId,
        email: `${params.key}_${suffix}@f12.test`,
        name: `FIN12 ${params.key}`,
        role: params.role ?? ROLES.EMPLOYEE,
        passwordHash: pwd,
        isActive: true,
      },
    })

    const joinedDate = new Date(`${params.joinedAt ?? '2023-01-01'}T00:00:00.000Z`)
    await db.employee.create({
      data: {
        id: employeeId,
        userId,
        employeeCode: `F12${params.key.slice(0, 6)}${suffix.slice(-3)}`,
        status: 'ACTIVE',
        joinedAt: joinedDate,
        exitDate: params.exitDate ? new Date(`${params.exitDate}T00:00:00.000Z`) : null,
        baseSalary: new Prisma.Decimal(params.baseSalary ?? '30000.00'),
        statutoryProfile: {
          create: {
            pfApplicable: false,
            esiApplicable: false,
            ptState: 'MH',
            tdsRegime: 'NEW',
          },
        },
        assignments: {
          create: params.companyIds.map((companyId, idx) => ({
            companyId,
            isPrimary: idx === 0,
            isActive: true,
            joinedAt: joinedDate,
            endedAt: null,
          })),
        },
      },
    })

    // Credit leave balances for 2024, 2025, 2026 across all assigned companies
    const balanceRows: Prisma.LeaveBalanceCreateManyInput[] = []
    for (const cid of params.companyIds) {
      const lts = leaveTypeByComp.get(cid)
      if (!lts) continue
      for (const year of [2023, 2024, 2025, 2026]) {
        balanceRows.push(
          { employeeId, leaveTypeId: lts.cl, year, credited: new Prisma.Decimal('20.00') },
          { employeeId, leaveTypeId: lts.sl, year, credited: new Prisma.Decimal('20.00') }
        )
      }
    }
    if (balanceRows.length > 0) {
      await db.leaveBalance.createMany({ data: balanceRows, skipDuplicates: true })
    }

    return { userId, employeeId }
  }

  async function createPendingLeave(params: {
    employeeId: string
    leaveTypeId: string
    startDate: string
    endDate: string
    deductibleDays?: string
  }) {
    return db.leaveRequest.create({
      data: {
        employeeId: params.employeeId,
        leaveTypeId: params.leaveTypeId,
        startDate: new Date(`${params.startDate}T00:00:00.000Z`),
        endDate: new Date(`${params.endDate}T00:00:00.000Z`),
        deductibleDays: new Prisma.Decimal(params.deductibleDays ?? '1.00'),
        status: LEAVE_STATUS.PENDING,
        reason: 'FIN-12 synthetic leave request',
      },
    })
  }

  async function createCompanyWithRules(
    id: string,
    code: string,
    type: 'NORMAL' | 'INSTITUTE',
    policy: MixedLeaveSandwichPolicy,
    timezone = 'Asia/Kolkata'
  ) {
    await db.company.create({
      data: {
        id,
        name: `FIN12 ${code} ${suffix}`,
        code: `${code}${suffix.slice(-5)}`,
        type,
        timezone,
        weeklyOffDays: [0],
        mixedLeaveSandwichPolicy: policy,
        isActive: true,
      },
    })
    await db.companyPayRule.create({
      data: {
        companyId: id,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'GROSS',
        otMultiplier: new Prisma.Decimal('0.00'),
        timezone,
      },
    })
    const cl = await db.leaveType.create({
      data: { companyId: id, name: `CL ${code}`, daysPerYear: 20, isUnpaid: false },
    })
    const sl = await db.leaveType.create({
      data: { companyId: id, name: `SL ${code}`, daysPerYear: 20, isUnpaid: false },
    })
    const unpaid = await db.leaveType.create({
      data: { companyId: id, name: `LWP ${code}`, daysPerYear: 0, isUnpaid: true },
    })
    leaveTypeByComp.set(id, { cl: cl.id, sl: sl.id, unpaid: unpaid.id })
  }

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await createCompanyWithRules(compLqsId, 'LQ', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.LOP)
    await createCompanyWithRules(compLkeId, 'LK', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.LOP)
    await createCompanyWithRules(compYbwId, 'YB', 'INSTITUTE', MIXED_LEAVE_SANDWICH_POLICY.LOP)
    await createCompanyWithRules(compPrecId, 'PR', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.PRECEDING)
    await createCompanyWithRules(compFollId, 'FL', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.FOLLOWING)
    await createCompanyWithRules(compExemId, 'EX', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.EXEMPT)
    await createCompanyWithRules(compHistId, 'HS', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.LOP)
    await createCompanyWithRules(compLockId, 'LC', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.LOP)
    await createCompanyWithRules(compFnfId, 'FF', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.LOP)
    await createCompanyWithRules(compTzId, 'TZ', 'NORMAL', MIXED_LEAVE_SANDWICH_POLICY.LOP, 'America/New_York')

    const pwd = hashPassword('Fin12Test!1')
    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@f12.test`, name: 'FIN12 SA', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
        { id: ownerEmpUserId, email: `own_${suffix}@f12.test`, name: 'FIN12 Own', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
      ],
    })
    saAuth = { userId: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null, name: 'FIN12 SA' }
    currentSession = { user: { id: saUserId } }

    // Configure Saturdays explicitly across test windows so approvals are never blocked by UNCONFIGURED_SATURDAYS
    const saturdayHolidays = [
      '2024-02-24',
      '2024-03-02',
      '2025-12-27',
      '2026-01-03',
      '2026-01-31',
      '2026-02-07',
      '2026-02-28',
      '2026-03-28',
      '2026-04-04',
      '2026-05-02',
      '2026-05-09',
      '2026-05-16',
      '2026-05-23',
      '2026-05-30',
      '2026-06-06',
      '2026-06-13',
      '2026-06-20',
      '2026-06-27',
      '2026-07-04',
      '2026-07-11',
      '2026-07-18',
      '2026-07-25',
    ]
    for (const cid of allCompanyIds) {
      await seedSaturdays(cid, saturdayHolidays, 'HOLIDAY')
    }
    // Additional non-working dates for boundary tests
    await db.calendarOverride.createMany({
      data: [
        // Dec 2025 / Jan 2026 year boundary (Wed Dec 31 + Thu Jan 1)
        { companyId: compLqsId, date: new Date('2025-12-31T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLqsId, date: new Date('2026-01-01T00:00:00.000Z'), type: 'HOLIDAY' },
        // Mar 2026 / Apr 2026 FY boundary (Tue Mar 31 + Wed Apr 1)
        { companyId: compLqsId, date: new Date('2026-03-31T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLqsId, date: new Date('2026-04-01T00:00:00.000Z'), type: 'HOLIDAY' },
        // Leap 2024 boundary (Wed Feb 28 + Thu Feb 29 + Fri Mar 1)
        { companyId: compLqsId, date: new Date('2024-02-28T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLqsId, date: new Date('2024-02-29T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLqsId, date: new Date('2024-03-01T00:00:00.000Z'), type: 'HOLIDAY' },
        // Wide gap (Jun 29..Jul 2 holiday + Sat Jul 4 + Sun Jul 5) so June leave is >2 days away from July
        { companyId: compLqsId, date: new Date('2026-06-29T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLqsId, date: new Date('2026-06-30T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLqsId, date: new Date('2026-07-01T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLqsId, date: new Date('2026-07-02T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLqsId, date: new Date('2026-07-03T00:00:00.000Z'), type: 'HOLIDAY' },
        // Locked month cross-boundary holidays (Apr 30 + May 1 + Sat May 2 + Sun May 3)
        { companyId: compLockId, date: new Date('2026-04-30T00:00:00.000Z'), type: 'HOLIDAY' },
        { companyId: compLockId, date: new Date('2026-05-01T00:00:00.000Z'), type: 'HOLIDAY' },
      ],
      skipDuplicates: true,
    })
  })

  afterAll(async () => {
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: allCompanyIds } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: allCompanyIds } } } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.leaveBalance.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.leaveType.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.calendarOverride.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await db.company.deleteMany({ where: { id: { in: allCompanyIds } } })
  })

  it('integrates same-month sandwich LOP into payroll run, draft recalc, cancel/reconcile, and re-request/re-approval', async () => {
    const lts = leaveTypeByComp.get(compLqsId)!
    const { employeeId } = await createEmployeeFixture({ key: 'same', companyIds: [compLqsId] })
    await seedMonthAttendance(employeeId, compLqsId, 2026, 6)

    // Fri Jun 12 CL + Mon Jun 15 SL -> Sat Jun 13 & Sun Jun 14 sandwich LOP
    const fri = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-06-12', endDate: '2026-06-12' })
    const mon = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-06-15', endDate: '2026-06-15' })

    const r1 = await approveWithDriftAutoConfirm(fri.id)
    expect(r1.status).toBe(200)
    const r2 = await approveWithDriftAutoConfirm(mon.id)
    expect(r2.status).toBe(200)

    const updatedMon = await db.leaveRequest.findUniqueOrThrow({ where: { id: mon.id } })
    expect(updatedMon.lopSandwichDays.toFixed(2)).toBe('2.00')

    // Run payroll for Jun 2026 -> 2.00 LOP days, INR 28,000.00 gross
    const runRes = await generatePayrollRun({
      auth: saAuth,
      scopedIds: null,
      companyId: compLqsId,
      month: 6,
      year: 2026,
    })
    const lineBefore = await db.payrollLine.findUniqueOrThrow({
      where: { runId_employeeId: { runId: runRes.run.id, employeeId } },
    })
    expect(lineBefore.lopDays.toFixed(2)).toBe('2.00')
    expect(lineBefore.gross.toFixed(2)).toBe('28000.00')

    // Cancel Fri leave via real cancel request + approval API -> sandwich LOP reconciled to 0.00
    currentSession = { user: { id: saUserId } }
    const cancelReqRes = await requestCancelPOST(
      jsonReq(`/api/leaves/${fri.id}/cancel`, 'POST', { reason: 'Changed travel plan' }),
      { params: Promise.resolve({ id: fri.id }) }
    )
    expect(cancelReqRes.status).toBe(200)
    const cancelApproveRes = await reviewCancelPATCH(
      jsonReq(`/api/leaves/${fri.id}/cancel`, 'PATCH', { action: 'APPROVE', comment: 'Approved cancel' }),
      { params: Promise.resolve({ id: fri.id }) }
    )
    expect(cancelApproveRes.status).toBe(200)

    const reconciledMon = await db.leaveRequest.findUniqueOrThrow({ where: { id: mon.id } })
    expect(reconciledMon.lopSandwichDays.toFixed(2)).toBe('0.00')

    // Draft payroll recalculation reflects removal of sandwich LOP
    await db.$transaction((tx) =>
      recalculateDraftEmployeeLine(tx, {
        run: runRes.run,
        employeeId,
        userId: saUserId,
        trigger: 'FIN-12 cancel reconcile',
      })
    )
    const lineAfterCancel = await db.payrollLine.findUniqueOrThrow({
      where: { runId_employeeId: { runId: runRes.run.id, employeeId } },
    })
    expect(lineAfterCancel.lopDays.toFixed(2)).toBe('0.00')
    expect(lineAfterCancel.gross.toFixed(2)).toBe('30000.00')

    // Re-request & approve Fri leave again -> sandwich LOP returns (2.00)
    const fri2 = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-06-12', endDate: '2026-06-12' })
    const r3 = await approveWithDriftAutoConfirm(fri2.id)
    expect(r3.status).toBe(200)
    await db.$transaction((tx) =>
      recalculateDraftEmployeeLine(tx, {
        run: runRes.run,
        employeeId,
        userId: saUserId,
        trigger: 'FIN-12 re-request reconcile',
      })
    )
    const lineAfterReapprove = await db.payrollLine.findUniqueOrThrow({
      where: { runId_employeeId: { runId: runRes.run.id, employeeId } },
    })
    expect(lineAfterReapprove.lopDays.toFixed(2)).toBe('2.00')
    expect(lineAfterReapprove.gross.toFixed(2)).toBe('28000.00')

    // Clean up draft run so later tests can run payroll cleanly on compLqsId
    await db.payrollLine.deleteMany({ where: { runId: runRes.run.id } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compLqsId, month: 6, year: 2026 } })
    await db.payrollRun.delete({ where: { id: runRes.run.id } })
  })

  it('splits cross-month sandwich LOP symmetrically in BOTH approval orders (Jan 30 CL + Feb 2 SL)', async () => {
    const lts = leaveTypeByComp.get(compLqsId)!
    const empAB = await createEmployeeFixture({ key: 'ordab', companyIds: [compLqsId] })
    const empBA = await createEmployeeFixture({ key: 'ordba', companyIds: [compLqsId] })

    // Order A->B: approve Jan 30 first, then Feb 2
    const a1 = await createPendingLeave({ employeeId: empAB.employeeId, leaveTypeId: lts.cl, startDate: '2026-01-30', endDate: '2026-01-30' })
    const b1 = await createPendingLeave({ employeeId: empAB.employeeId, leaveTypeId: lts.sl, startDate: '2026-02-02', endDate: '2026-02-02' })
    expect((await approveWithDriftAutoConfirm(a1.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(b1.id)).status).toBe(200)

    // Order B->A: approve Feb 2 first, then Jan 30
    const a2 = await createPendingLeave({ employeeId: empBA.employeeId, leaveTypeId: lts.cl, startDate: '2026-01-30', endDate: '2026-01-30' })
    const b2 = await createPendingLeave({ employeeId: empBA.employeeId, leaveTypeId: lts.sl, startDate: '2026-02-02', endDate: '2026-02-02' })
    expect((await approveWithDriftAutoConfirm(b2.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(a2.id)).status).toBe(200)

    const jan = monthBounds(2026, 1)
    const feb = monthBounds(2026, 2)

    for (const eid of [empAB.employeeId, empBA.employeeId]) {
      const janSum = await db.$transaction((tx) =>
        loadAttendanceSummary(tx, { employeeId: eid, companyId: compLqsId, ...jan, timeZone: 'Asia/Kolkata' })
      )
      const febSum = await db.$transaction((tx) =>
        loadAttendanceSummary(tx, { employeeId: eid, companyId: compLqsId, ...feb, timeZone: 'Asia/Kolkata' })
      )
      expect(janSum.lopDays.toFixed(2)).toBe('1.00')
      expect(febSum.lopDays.toFixed(2)).toBe('1.00')

      const janPayslip = computePayslip({
        runId: `f12-jan-${eid}`,
        month: 1,
        year: 2026,
        employee: {
          id: eid,
          baseSalary: new Prisma.Decimal('30000.00'),
          statutoryProfile: { pfApplicable: false, esiApplicable: false, ptState: 'MH', tdsRegime: 'NEW' },
        },
        payRule: { workingDaysBasis: 'FIXED_30', lopDeductionMode: 'GROSS' },
        summary: janSum,
      })
      const febPayslip = computePayslip({
        runId: `f12-feb-${eid}`,
        month: 2,
        year: 2026,
        employee: {
          id: eid,
          baseSalary: new Prisma.Decimal('30000.00'),
          statutoryProfile: { pfApplicable: false, esiApplicable: false, ptState: 'MH', tdsRegime: 'NEW' },
        },
        payRule: { workingDaysBasis: 'FIXED_30', lopDeductionMode: 'GROSS' },
        summary: febSum,
      })
      expect(janPayslip.gross.toFixed(2)).toBe('29000.00')
      expect(febPayslip.gross.toFixed(2)).toBe('29000.00')
    }
  })

  it('loads wide-gap cross-month sandwich LOP via loadAttendanceSummary and loadBatchAttendanceInputs', async () => {
    const lts = leaveTypeByComp.get(compLqsId)!
    const { employeeId } = await createEmployeeFixture({ key: 'wide', companyIds: [compLqsId] })

    // Jun 26..Jun 28 (Fri..Sun) + Mon Jun 29..Fri Jul 3 holiday + Sat Jul 4 + Sun Jul 5 -> Mon Jul 6 SL
    // Originating leave Jul 6 is 6 days outside June 2026 (> ±1 day padded window)!
    const junLeave = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-06-26', endDate: '2026-06-26' })
    const julLeave = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-07-06', endDate: '2026-07-06' })
    expect((await approveWithDriftAutoConfirm(junLeave.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(julLeave.id)).status).toBe(200)

    const jun = monthBounds(2026, 6)
    const jul = monthBounds(2026, 7)

    // June has Sat 27, Sun 28, Mon 29, Tue 30 = 4.00 LOP days
    const junSingle = await db.$transaction((tx) =>
      loadAttendanceSummary(tx, { employeeId, companyId: compLqsId, ...jun, timeZone: 'Asia/Kolkata' })
    )
    const junBatch = await db.$transaction((tx) =>
      loadBatchAttendanceInputs(tx, { companyId: compLqsId, employeeIds: [employeeId], ...jun })
    )
    const junBatchSum = summarizeAttendance(
      junBatch.attendancesByEmployee.get(employeeId) ?? [],
      junBatch.leavesByEmployee.get(employeeId) ?? [],
      { periodStart: jun.monthStart, periodEnd: jun.monthEnd, companyId: compLqsId, timeZone: 'Asia/Kolkata' }
    )
    expect(junSingle.lopDays.toFixed(2)).toBe('4.00')
    expect(junBatchSum.lopDays.toFixed(2)).toBe('4.00')

    // July has Wed 1, Thu 2, Fri 3, Sat 4, Sun 5 = 5.00 LOP days
    const julSingle = await db.$transaction((tx) =>
      loadAttendanceSummary(tx, { employeeId, companyId: compLqsId, ...jul, timeZone: 'Asia/Kolkata' })
    )
    expect(julSingle.lopDays.toFixed(2)).toBe('5.00')
  })

  it('handles Dec-Jan year boundary, Mar-Apr FY boundary, and Feb leap/non-leap boundaries in DB', async () => {
    const lts = leaveTypeByComp.get(compLqsId)!
    const { employeeId } = await createEmployeeFixture({ key: 'bnd', companyIds: [compLqsId] })

    // Dec 2025 -> Jan 2026 (Dec 31 + Jan 1 sandwiched)
    const dec30 = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2025-12-30', endDate: '2025-12-30' })
    const jan02 = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-01-02', endDate: '2026-01-02' })
    expect((await approveWithDriftAutoConfirm(dec30.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(jan02.id)).status).toBe(200)

    // Mar 2026 -> Apr 2026 (Mar 31 + Apr 1 sandwiched)
    const mar30 = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-03-30', endDate: '2026-03-30' })
    const apr02 = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-04-02', endDate: '2026-04-02' })
    expect((await approveWithDriftAutoConfirm(mar30.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(apr02.id)).status).toBe(200)

    // Leap 2024: Feb 27 + Mar 4 (Feb 28, Feb 29, Mar 1, Sat Mar 2, Sun Mar 3 sandwiched)
    const feb27 = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2024-02-27', endDate: '2024-02-27' })
    const mar04 = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2024-03-04', endDate: '2024-03-04' })
    expect((await approveWithDriftAutoConfirm(feb27.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(mar04.id)).status).toBe(200)

    // Non-leap 2026: Feb 27 + Mar 2 (Sat Feb 28, Sun Mar 1 sandwiched)
    const feb27nl = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-02-27', endDate: '2026-02-27' })
    const mar02nl = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-03-02', endDate: '2026-03-02' })
    expect((await approveWithDriftAutoConfirm(feb27nl.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(mar02nl.id)).status).toBe(200)

    const check = async (y: number, m: number, expected: string) => {
      const sum = await db.$transaction((tx) =>
        loadAttendanceSummary(tx, { employeeId, companyId: compLqsId, ...monthBounds(y, m), timeZone: 'Asia/Kolkata' })
      )
      expect(sum.lopDays.toFixed(2)).toBe(expected)
    }
    await check(2025, 12, '1.00')
    await check(2026, 1, '1.00')
    await check(2026, 3, '2.00') // Mar 1 (non-leap) + Mar 31 (FY boundary)
    await check(2026, 4, '1.00')
    await check(2024, 2, '2.00') // Feb 28 + Feb 29
    await check(2024, 3, '3.00') // Mar 1 + Mar 2 + Mar 3
    await check(2026, 2, '1.00') // Feb 28
  })

  it('does NOT charge payroll sandwich LOP under PRECEDING, FOLLOWING, or EXEMPT policies', async () => {
    for (const [cid, key] of [
      [compPrecId, 'prec'],
      [compFollId, 'foll'],
      [compExemId, 'exem'],
    ] as const) {
      const lts = leaveTypeByComp.get(cid)!
      const { employeeId } = await createEmployeeFixture({ key, companyIds: [cid] })
      const fri = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-06-12', endDate: '2026-06-12' })
      const mon = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-06-15', endDate: '2026-06-15' })
      expect((await approveWithDriftAutoConfirm(fri.id)).status).toBe(200)
      expect((await approveWithDriftAutoConfirm(mon.id)).status).toBe(200)

      const sum = await db.$transaction((tx) =>
        loadAttendanceSummary(tx, { employeeId, companyId: cid, ...monthBounds(2026, 6), timeZone: 'Asia/Kolkata' })
      )
      expect(sum.lopDays.toFixed(2)).toBe('0.00')
    }
  })

  it('preserves historical policy snapshots when Company.mixedLeaveSandwichPolicy changes later', async () => {
    const lts = leaveTypeByComp.get(compHistId)!
    const { employeeId } = await createEmployeeFixture({ key: 'hist', companyIds: [compHistId] })

    const fri = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-06-12', endDate: '2026-06-12' })
    const mon = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-06-15', endDate: '2026-06-15' })
    expect((await approveWithDriftAutoConfirm(fri.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(mon.id)).status).toBe(200)

    // Switch company policy from LOP -> EXEMPT after approval
    await db.company.update({
      where: { id: compHistId },
      data: { mixedLeaveSandwichPolicy: MIXED_LEAVE_SANDWICH_POLICY.EXEMPT },
    })

    const sum = await db.$transaction((tx) =>
      loadAttendanceSummary(tx, { employeeId, companyId: compHistId, ...monthBounds(2026, 6), timeZone: 'Asia/Kolkata' })
    )
    expect(sum.lopDays.toFixed(2)).toBe('2.00')
  })

  it('serializes concurrent approvals of adjacent leaves without losing or double-charging sandwich LOP', async () => {
    const lts = leaveTypeByComp.get(compLqsId)!
    const { employeeId } = await createEmployeeFixture({ key: 'conc', companyIds: [compLqsId] })

    const fri = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-06-19', endDate: '2026-06-19' })
    const mon = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-06-22', endDate: '2026-06-22' })

    const [resA, resB] = await Promise.all([
      approveWithDriftAutoConfirm(fri.id),
      approveWithDriftAutoConfirm(mon.id),
    ])
    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    const sum = await db.$transaction((tx) =>
      loadAttendanceSummary(tx, { employeeId, companyId: compLqsId, ...monthBounds(2026, 6), timeZone: 'Asia/Kolkata' })
    )
    expect(sum.lopDays.toFixed(2)).toBe('2.00')
  })

  it('isolates shared employees across LQS, LKE, and YBW with independent sandwich LOP attribution', async () => {
    const lqsLt = leaveTypeByComp.get(compLqsId)!
    const lkeLt = leaveTypeByComp.get(compLkeId)!
    const ybwLt = leaveTypeByComp.get(compYbwId)!
    const { employeeId } = await createEmployeeFixture({
      key: 'shared',
      companyIds: [compLqsId, compLkeId, compYbwId],
    })

    // Only LQS has Fri Jun 12 + Mon Jun 15 mixed leaves -> Sat/Sun sandwich LOP in LQS ONLY
    const fri = await createPendingLeave({ employeeId, leaveTypeId: lqsLt.cl, startDate: '2026-06-12', endDate: '2026-06-12' })
    const mon = await createPendingLeave({ employeeId, leaveTypeId: lqsLt.sl, startDate: '2026-06-15', endDate: '2026-06-15' })
    expect((await approveWithDriftAutoConfirm(fri.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(mon.id)).status).toBe(200)

    // YBW has a separate non-mixed single leave on a non-overlapping date -> 0.00 LOP
    const ybwLeave = await createPendingLeave({ employeeId, leaveTypeId: ybwLt.cl, startDate: '2026-06-24', endDate: '2026-06-24' })
    expect((await approveWithDriftAutoConfirm(ybwLeave.id)).status).toBe(200)
    // LKE has no leaves -> 0.00 LOP
    expect(lkeLt.cl).toBeTruthy()

    const jun = monthBounds(2026, 6)
    const lqsSum = await db.$transaction((tx) =>
      loadAttendanceSummary(tx, { employeeId, companyId: compLqsId, ...jun, timeZone: 'Asia/Kolkata' })
    )
    const lkeSum = await db.$transaction((tx) =>
      loadAttendanceSummary(tx, { employeeId, companyId: compLkeId, ...jun, timeZone: 'Asia/Kolkata' })
    )
    const ybwSum = await db.$transaction((tx) =>
      loadAttendanceSummary(tx, { employeeId, companyId: compYbwId, ...jun, timeZone: 'Asia/Kolkata' })
    )
    expect(lqsSum.lopDays.toFixed(2)).toBe('2.00')
    expect(lkeSum.lopDays.toFixed(2)).toBe('0.00')
    expect(ybwSum.lopDays.toFixed(2)).toBe('0.00')
  })

  it('respects exit date boundary and inherits sandwich LOP in F&F computeFinalPeriodSalary', async () => {
    const lts = leaveTypeByComp.get(compFnfId)!
    const exitDate = new Date('2026-06-20T00:00:00.000Z')
    const { employeeId } = await createEmployeeFixture({
      key: 'fnf',
      companyIds: [compFnfId],
      joinedAt: '2026-01-01',
      exitDate: '2026-06-20',
    })
    await seedMonthAttendance(employeeId, compFnfId, 2026, 6, 1, 20)

    // Fri Jun 12 + Mon Jun 15 -> Sat Jun 13 & Sun Jun 14 sandwich LOP inside employment window (<= Jun 20)
    const fri = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-06-12', endDate: '2026-06-12' })
    const mon = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-06-15', endDate: '2026-06-15' })
    expect((await approveWithDriftAutoConfirm(fri.id)).status).toBe(200)
    expect((await approveWithDriftAutoConfirm(mon.id)).status).toBe(200)

    const employee = await db.employee.findUniqueOrThrow({
      where: { id: employeeId },
      include: {
        assignments: { select: { companyId: true, isActive: true, joinedAt: true, endedAt: true } },
        salaryStructures: { include: { components: true } },
        salaryRevisions: true,
        statutoryProfile: true,
      },
    })

    const fnf = await db.$transaction((tx) =>
      computeFinalPeriodSalary(tx, {
        caseId: `case_${suffix}`,
        company: { id: compFnfId, timezone: 'Asia/Kolkata' },
        employee,
        exitDate,
      })
    )
    // 10 unworked post-exit days (Jun 21..30) + 2 sandwich LOP days (Jun 13, Jun 14) = 12.00 total lopDays
    expect(fnf.draft.lopDays.toFixed(2)).toBe('12.00')
    // Prorated 20/30 of 30,000 = 20,000 minus 2 days LOP (2,000) = 18,000.00
    expect(fnf.draft.gross.toFixed(2)).toBe('18000.00')
  })

  it('rejects approval and cancellation with 409 when cross-month sandwich LOP lands in a LOCKED/PROCESSED/PAID month', async () => {
    const lts = leaveTypeByComp.get(compLockId)!
    const { employeeId } = await createEmployeeFixture({ key: 'lock', companyIds: [compLockId] })

    // Lock April 2026 as PROCESSED
    const lockedAprRun = await db.payrollRun.create({
      data: {
        companyId: compLockId,
        month: 4,
        year: 2026,
        status: PAYROLL_STATUS.PROCESSED,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })

    // First approve Apr 29 leave while Apr is unlocked? No, lock test: temporarily set DRAFT -> approve Apr 29 -> set PROCESSED
    await db.payrollRun.update({ where: { id: lockedAprRun.id }, data: { status: PAYROLL_STATUS.DRAFT } })
    const aprLeave = await createPendingLeave({ employeeId, leaveTypeId: lts.cl, startDate: '2026-04-29', endDate: '2026-04-29' })
    expect((await approveWithDriftAutoConfirm(aprLeave.id)).status).toBe(200)
    await db.payrollRun.update({ where: { id: lockedAprRun.id }, data: { status: PAYROLL_STATUS.PROCESSED } })

    // Now May 4 leave (in UNLOCKED May!) creates sandwich LOP on Thu Apr 30 (in PROCESSED April!) -> MUST return 409!
    const mayLeave = await createPendingLeave({ employeeId, leaveTypeId: lts.sl, startDate: '2026-05-04', endDate: '2026-05-04' })
    const approveMayRes = await approveWithDriftAutoConfirm(mayLeave.id)
    expect(approveMayRes.status).toBe(409)
    const mayAfter = await db.leaveRequest.findUniqueOrThrow({ where: { id: mayLeave.id } })
    expect(mayAfter.status).toBe(LEAVE_STATUS.PENDING)

    // Verify PROCESSED April run totals were never mutated
    const aprRunAfter = await db.payrollRun.findUniqueOrThrow({ where: { id: lockedAprRun.id } })
    expect(aprRunAfter.totalGross.toFixed(2)).toBe('30000.00')

    // Now approve May 4 while April is temporarily DRAFT, then re-LOCK April and test cancel of May 4 -> MUST return 409!
    await db.payrollRun.update({ where: { id: lockedAprRun.id }, data: { status: PAYROLL_STATUS.DRAFT } })
    expect((await approveWithDriftAutoConfirm(mayLeave.id)).status).toBe(200)
    await db.payrollRun.update({ where: { id: lockedAprRun.id }, data: { status: PAYROLL_STATUS.LOCKED } })

    const cancelMayRes = await requestCancelPOST(
      jsonReq(`/api/leaves/${mayLeave.id}/cancel`, 'POST', { reason: 'Try cancel cross-locked' }),
      { params: Promise.resolve({ id: mayLeave.id }) }
    )
    expect(cancelMayRes.status).toBe(409)
    const mayAfterCancelAttempt = await db.leaveRequest.findUniqueOrThrow({ where: { id: mayLeave.id } })
    expect(mayAfterCancelAttempt.cancellationStatus).toBeNull()
  })

  it('fails closed with PayrollCalculationError when a DB LeaveRequest has lopSandwichDays > 0 with missing breakdown', async () => {
    const lts = leaveTypeByComp.get(compLqsId)!
    const { employeeId } = await createEmployeeFixture({ key: 'legacy', companyIds: [compLqsId] })

    await db.leaveRequest.create({
      data: {
        employeeId,
        leaveTypeId: lts.cl,
        startDate: new Date('2026-06-15T00:00:00.000Z'),
        endDate: new Date('2026-06-15T00:00:00.000Z'),
        deductibleDays: new Prisma.Decimal('1.00'),
        lopSandwichDays: new Prisma.Decimal('2.00'),
        deductionBreakdown: Prisma.JsonNull,
        sandwichAttributedDates: ['2026-06-13', '2026-06-14'],
        status: LEAVE_STATUS.APPROVED,
        reason: 'Legacy corrupt sandwich row',
      },
    })

    await expect(
      db.$transaction((tx) =>
        loadAttendanceSummary(tx, {
          employeeId,
          companyId: compLqsId,
          ...monthBounds(2026, 6),
          timeZone: 'Asia/Kolkata',
        })
      )
    ).rejects.toThrow(PayrollCalculationError)
  })

  it('preserves FIN-04 paid-leave regression protection inside DB loader (stale isLop on LEAVE row)', async () => {
    const lts = leaveTypeByComp.get(compTzId)!
    const { employeeId } = await createEmployeeFixture({ key: 'fin04', companyIds: [compTzId] })

    await db.leaveRequest.create({
      data: {
        employeeId,
        leaveTypeId: lts.cl,
        startDate: new Date('2026-06-15T00:00:00.000Z'),
        endDate: new Date('2026-06-15T00:00:00.000Z'),
        deductibleDays: new Prisma.Decimal('1.00'),
        status: LEAVE_STATUS.APPROVED,
        reason: 'FIN-04 paid leave',
      },
    })
    await db.attendance.create({
      data: {
        employeeId,
        companyId: compTzId,
        date: new Date('2026-06-15T00:00:00.000Z'),
        status: ATTENDANCE_STATUS.LEAVE,
        isLop: true,
        source: 'MANUAL',
      },
    })

    const sum = await db.$transaction((tx) =>
      loadAttendanceSummary(tx, {
        employeeId,
        companyId: compTzId,
        ...monthBounds(2026, 6),
        timeZone: 'America/New_York',
      })
    )
    expect(sum.lopDays.toFixed(2)).toBe('0.00')
  })
})
