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
  LEAVE_CANCELLATION_STATUS,
  LEAVE_STATUS,
  MIXED_LEAVE_SANDWICH_POLICY,
  PAYROLL_STATUS,
  ROLES,
} from '@/lib/constants'
import { PATCH as patchLeave } from '@/app/api/leaves/[id]/route'
import { POST as requestCancelPOST, PATCH as reviewCancelPATCH } from '@/app/api/leaves/[id]/cancel/route'

const BASE = 'http://localhost:3001'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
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

describe('OPT-04C.3: Cancellation Lock Consistency (unihr_test)', () => {
  const suffix = `c3_${Date.now().toString().slice(-6)}`
  const compLkId = `${suffix}_lk`
  const compPrId = `${suffix}_pr`
  const compPdId = `${suffix}_pd`
  const compUnrelId = `${suffix}_unr`
  const compRevalId = `${suffix}_rev`
  const compPermId = `${suffix}_prm`
  const compOtherId = `${suffix}_oth`

  const allCompanyIds = [
    compLkId,
    compPrId,
    compPdId,
    compUnrelId,
    compRevalId,
    compPermId,
    compOtherId,
  ]
  const saUserId = `${suffix}_sa_u`
  const caOtherUserId = `${suffix}_cao_u`
  const otherEmpUserId = `${suffix}_ote_u`
  const createdUserIds: string[] = [saUserId, caOtherUserId, otherEmpUserId]
  const createdEmployeeIds: string[] = []
  const leaveTypeByComp = new Map<string, { cl: string; sl: string }>()

  async function createCompany(id: string, code: string) {
    await db.company.create({
      data: {
        id,
        name: `OPT04C3 ${code} ${suffix}`,
        code: `${code}${suffix.slice(-5)}`,
        type: 'NORMAL',
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
        mixedLeaveSandwichPolicy: MIXED_LEAVE_SANDWICH_POLICY.LOP,
        isActive: true,
      },
    })
    await db.companyPayRule.create({
      data: {
        companyId: id,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'GROSS',
        otMultiplier: new Prisma.Decimal('0.00'),
        timezone: 'Asia/Kolkata',
      },
    })
    await db.calendarOverride.createMany({
      data: ['2026-01-31', '2026-02-07', '2026-02-28', '2026-03-07', '2026-03-28'].map((d) => ({
        companyId: id,
        date: new Date(`${d}T00:00:00.000Z`),
        type: 'HOLIDAY',
      })),
      skipDuplicates: true,
    })
    const cl = await db.leaveType.create({
      data: { companyId: id, name: `CL ${code}`, daysPerYear: 20, isUnpaid: false },
    })
    const sl = await db.leaveType.create({
      data: { companyId: id, name: `SL ${code}`, daysPerYear: 20, isUnpaid: false },
    })
    leaveTypeByComp.set(id, { cl: cl.id, sl: sl.id })
  }

  async function createEmployeeWithBalances(key: string, companyIds: string[]) {
    const pwd = hashPassword('Opt04c3!1')
    const userId = `${suffix}_${key}_u`
    const employeeId = `${suffix}_${key}_e`
    createdUserIds.push(userId)
    createdEmployeeIds.push(employeeId)

    await db.user.create({
      data: {
        id: userId,
        email: `${key}_${suffix}@c3.test`,
        name: `C3 ${key}`,
        role: ROLES.EMPLOYEE,
        passwordHash: pwd,
        isActive: true,
      },
    })
    await db.employee.create({
      data: {
        id: employeeId,
        userId,
        employeeCode: `C3${key.slice(0, 5)}${suffix.slice(-3)}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: {
          create: companyIds.map((cid, idx) => ({
            companyId: cid,
            isPrimary: idx === 0,
            isActive: true,
            joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          })),
        },
      },
    })

    const balances: Prisma.LeaveBalanceCreateManyInput[] = []
    for (const cid of companyIds) {
      const lts = leaveTypeByComp.get(cid)
      if (!lts) continue
      for (const year of [2025, 2026]) {
        balances.push(
          { employeeId, leaveTypeId: lts.cl, year, credited: new Prisma.Decimal('20.00') },
          { employeeId, leaveTypeId: lts.sl, year, credited: new Prisma.Decimal('20.00') }
        )
      }
    }
    await db.leaveBalance.createMany({ data: balances, skipDuplicates: true })
    return { userId, employeeId }
  }

  /**
   * Sets up Leave B (Feb 2 SL, approved FIRST) and Leave A (Jan 30 CL, approved SECOND).
   * Leave A owns the cross-request sandwich dates ['2026-01-31', '2026-02-01'] (LOP).
   * Leave B's own dates lie strictly in unlocked Feb 2026 and its own sandwichAttributedDates is [].
   */
  async function setupCrossMonthNeighborSandwich(companyId: string, employeeId: string) {
    const lts = leaveTypeByComp.get(companyId)!
    const leaveB = await db.leaveRequest.create({
      data: {
        employeeId,
        leaveTypeId: lts.sl,
        startDate: new Date('2026-02-02T00:00:00.000Z'),
        endDate: new Date('2026-02-02T00:00:00.000Z'),
        deductibleDays: new Prisma.Decimal('1.00'),
        status: LEAVE_STATUS.PENDING,
        reason: 'C3 Leave B Feb 2',
      },
    })
    const leaveA = await db.leaveRequest.create({
      data: {
        employeeId,
        leaveTypeId: lts.cl,
        startDate: new Date('2026-01-30T00:00:00.000Z'),
        endDate: new Date('2026-01-30T00:00:00.000Z'),
        deductibleDays: new Prisma.Decimal('1.00'),
        status: LEAVE_STATUS.PENDING,
        reason: 'C3 Leave A Jan 30',
      },
    })

    currentSession = { user: { id: saUserId } }
    expect((await approveWithDriftAutoConfirm(leaveB.id)).status).toBe(200)
    // FIN-45: January is open, but the attributed Feb 1 sandwich day is locked.
    if (companyId === compLkId) {
      const feb = await db.payrollRun.create({
        data: { companyId, year: 2026, month: 2, status: PAYROLL_STATUS.LOCKED },
      })
      try {
        const denied = await approveWithDriftAutoConfirm(leaveA.id)
        expect(denied.status).toBe(409)
        expect(denied.json.error).toMatch(/sandwich pay period is locked/i)
        expect((await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveA.id } })).status).toBe('PENDING')
      } finally {
        await db.payrollRun.delete({ where: { id: feb.id } })
      }
    }
    expect((await approveWithDriftAutoConfirm(leaveA.id)).status).toBe(200)

    const freshA = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveA.id } })
    const freshB = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveB.id } })
    expect(freshA.lopSandwichDays.toFixed(2)).toBe('2.00')
    expect(freshA.sandwichAttributedDates).toEqual(['2026-01-31', '2026-02-01'])
    expect(freshB.sandwichAttributedDates).toEqual([])
    return { leaveA: freshA, leaveB: freshB }
  }

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await createCompany(compLkId, 'LK')
    await createCompany(compPrId, 'PR')
    await createCompany(compPdId, 'PD')
    await createCompany(compUnrelId, 'UN')
    await createCompany(compRevalId, 'RV')
    await createCompany(compPermId, 'PM')
    await createCompany(compOtherId, 'OT')

    const pwd = hashPassword('Opt04c3!1')
    await db.user.createMany({
      data: [
        { id: saUserId, email: `sa_${suffix}@c3.test`, name: 'C3 SA', role: ROLES.SUPER_ADMIN, passwordHash: pwd, isActive: true },
        { id: caOtherUserId, email: `cao_${suffix}@c3.test`, name: 'C3 Other CA', role: ROLES.COMPANY_ADMIN, passwordHash: pwd, isActive: true },
        { id: otherEmpUserId, email: `ote_${suffix}@c3.test`, name: 'C3 Other Emp', role: ROLES.EMPLOYEE, passwordHash: pwd, isActive: true },
      ],
    })
    await db.userCompanyScope.create({
      data: { userId: caOtherUserId, companyId: compOtherId },
    })
  })

  afterAll(async () => {
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: allCompanyIds } } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.leaveBalance.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.leaveType.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.calendarOverride.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await db.company.deleteMany({ where: { id: { in: allCompanyIds } } })
  })

  it.each([
    [PAYROLL_STATUS.LOCKED, 'lk', true],
    [PAYROLL_STATUS.PROCESSED, 'pr', false],
    [PAYROLL_STATUS.PAID, 'pd', false],
  ] as const)(
    'rejects POST /api/leaves/[id]/cancel with 409 when neighbor sandwich LOP hits a %s month (asOwner=%s)',
    async (lockedStatus, key, asOwner) => {
      const companyId =
        lockedStatus === PAYROLL_STATUS.LOCKED
          ? compLkId
          : lockedStatus === PAYROLL_STATUS.PROCESSED
            ? compPrId
            : compPdId

      const { userId, employeeId } = await createEmployeeWithBalances(key, [companyId])
      const { leaveA, leaveB } = await setupCrossMonthNeighborSandwich(companyId, employeeId)

      const janRun = await db.payrollRun.create({
        data: {
          companyId,
          month: 1,
          year: 2026,
          status: lockedStatus,
          totalGross: new Prisma.Decimal('29000.00'),
          totalDeductions: new Prisma.Decimal('0.00'),
          totalStatutory: new Prisma.Decimal('0.00'),
          totalNet: new Prisma.Decimal('29000.00'),
        },
      })
      const janLine = await db.payrollLine.create({
        data: {
          runId: janRun.id,
          employeeId,
          gross: new Prisma.Decimal('29000.00'),
          deductions: new Prisma.Decimal('0.00'),
          statutory: new Prisma.Decimal('0.00'),
          net: new Prisma.Decimal('29000.00'),
          daysPaid: new Prisma.Decimal('29.00'),
          lopDays: new Prisma.Decimal('1.00'),
        },
      })

      currentSession = { user: { id: asOwner ? userId : saUserId } }
      const cancelRes = await requestCancelPOST(
        jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'POST', { reason: 'Attempt cancel adjacent to locked sandwich' }),
        { params: Promise.resolve({ id: leaveB.id }) }
      )
      expect(cancelRes.status).toBe(409)

      // Leave B must stay APPROVED with no PENDING_CANCEL mutation; neighbor & finalized payroll untouched
      const afterB = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveB.id } })
      expect(afterB.status).toBe(LEAVE_STATUS.APPROVED)
      expect(afterB.cancellationStatus).toBeNull()

      const afterA = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveA.id } })
      expect(afterA.lopSandwichDays.toFixed(2)).toBe('2.00')
      expect(afterA.sandwichAttributedDates).toEqual(['2026-01-31', '2026-02-01'])

      const afterRun = await db.payrollRun.findUniqueOrThrow({ where: { id: janRun.id } })
      const afterLine = await db.payrollLine.findUniqueOrThrow({ where: { id: janLine.id } })
      expect(afterRun.status).toBe(lockedStatus)
      expect(afterRun.totalGross.toFixed(2)).toBe('29000.00')
      expect(afterLine.lopDays.toFixed(2)).toBe('1.00')
    }
  )

  it('allows POST + PATCH cancellation when only an unrelated month (or other company) is LOCKED', async () => {
    const { userId, employeeId } = await createEmployeeWithBalances('unr', [compUnrelId, compOtherId])
    const { leaveA, leaveB } = await setupCrossMonthNeighborSandwich(compUnrelId, employeeId)

    // Lock unrelated March 2026 in compUnrelId AND January 2026 in compOtherId
    const marRun = await db.payrollRun.create({
      data: {
        companyId: compUnrelId,
        month: 3,
        year: 2026,
        status: PAYROLL_STATUS.LOCKED,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })
    await db.payrollRun.create({
      data: {
        companyId: compOtherId,
        month: 1,
        year: 2026,
        status: PAYROLL_STATUS.LOCKED,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })

    currentSession = { user: { id: userId } }
    const postRes = await requestCancelPOST(
      jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'POST', { reason: 'Cancel with unrelated March locked' }),
      { params: Promise.resolve({ id: leaveB.id }) }
    )
    expect(postRes.status).toBe(200)
    const pendingB = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveB.id } })
    expect(pendingB.cancellationStatus).toBe(LEAVE_CANCELLATION_STATUS.PENDING_CANCEL)

    currentSession = { user: { id: saUserId } }
    const patchRes = await reviewCancelPATCH(
      jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'PATCH', { action: 'APPROVE', comment: 'Unrelated month locked' }),
      { params: Promise.resolve({ id: leaveB.id }) }
    )
    expect(patchRes.status).toBe(200)

    const finalB = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveB.id } })
    const finalA = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveA.id } })
    const finalMarRun = await db.payrollRun.findUniqueOrThrow({ where: { id: marRun.id } })
    expect(finalB.status).toBe(LEAVE_STATUS.CANCELLED)
    expect(finalA.lopSandwichDays.toFixed(2)).toBe('0.00')
    expect(finalA.sandwichAttributedDates).toEqual([])
    expect(finalMarRun.status).toBe(PAYROLL_STATUS.LOCKED)
  })

  it('revalidates neighbor sandwich locks at PATCH approval time if locked after POST', async () => {
    const { userId, employeeId } = await createEmployeeWithBalances('rev', [compRevalId])
    const { leaveA, leaveB } = await setupCrossMonthNeighborSandwich(compRevalId, employeeId)

    // Submit POST while Jan & Feb are both unlocked -> 200 PENDING_CANCEL
    currentSession = { user: { id: userId } }
    const postRes = await requestCancelPOST(
      jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'POST', { reason: 'Cancel requested before lock' }),
      { params: Promise.resolve({ id: leaveB.id }) }
    )
    expect(postRes.status).toBe(200)

    // Lock Jan 2026 AFTER POST was submitted
    const janRun = await db.payrollRun.create({
      data: {
        companyId: compRevalId,
        month: 1,
        year: 2026,
        status: PAYROLL_STATUS.LOCKED,
        totalGross: new Prisma.Decimal('29000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('29000.00'),
      },
    })

    // Approval-time revalidation MUST reject with 409 and leave state intact
    currentSession = { user: { id: saUserId } }
    const patchRes = await reviewCancelPATCH(
      jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'PATCH', { action: 'APPROVE', comment: 'Try approve after lock' }),
      { params: Promise.resolve({ id: leaveB.id }) }
    )
    expect(patchRes.status).toBe(409)

    const afterB = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveB.id } })
    const afterA = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveA.id } })
    const afterRun = await db.payrollRun.findUniqueOrThrow({ where: { id: janRun.id } })
    expect(afterB.status).toBe(LEAVE_STATUS.APPROVED)
    expect(afterB.cancellationStatus).toBe(LEAVE_CANCELLATION_STATUS.PENDING_CANCEL)
    expect(afterA.lopSandwichDays.toFixed(2)).toBe('2.00')
    expect(afterA.sandwichAttributedDates).toEqual(['2026-01-31', '2026-02-01'])
    expect(afterRun.totalGross.toFixed(2)).toBe('29000.00')
  })

  it('enforces permissions (403) and preserves historical mixedPolicySnapshot during neighbor reconciliation', async () => {
    const { employeeId } = await createEmployeeWithBalances('prm', [compPermId])
    const { leaveA, leaveB } = await setupCrossMonthNeighborSandwich(compPermId, employeeId)

    // Unrelated employee cannot cancel (403)
    currentSession = { user: { id: otherEmpUserId } }
    const unauthEmpRes = await requestCancelPOST(
      jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'POST', { reason: 'Unauthorized employee' }),
      { params: Promise.resolve({ id: leaveB.id }) }
    )
    expect(unauthEmpRes.status).toBe(403)

    // Out-of-scope company admin cannot cancel (403)
    currentSession = { user: { id: caOtherUserId } }
    const unauthCaRes = await requestCancelPOST(
      jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'POST', { reason: 'Out of scope admin' }),
      { params: Promise.resolve({ id: leaveB.id }) }
    )
    expect(unauthCaRes.status).toBe(403)

    const intactB = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveB.id } })
    expect(intactB.cancellationStatus).toBeNull()

    // Change company policy after approval (LOP -> EXEMPT), then cancel Leave B as SA
    await db.company.update({
      where: { id: compPermId },
      data: { mixedLeaveSandwichPolicy: MIXED_LEAVE_SANDWICH_POLICY.EXEMPT },
    })
    currentSession = { user: { id: saUserId } }
    const postRes = await requestCancelPOST(
      jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'POST', { reason: 'Authorized cancel after policy change' }),
      { params: Promise.resolve({ id: leaveB.id }) }
    )
    expect(postRes.status).toBe(200)
    const patchRes = await reviewCancelPATCH(
      jsonReq(`/api/leaves/${leaveB.id}/cancel`, 'PATCH', { action: 'APPROVE', comment: 'Approve cancel' }),
      { params: Promise.resolve({ id: leaveB.id }) }
    )
    expect(patchRes.status).toBe(200)

    const afterA = await db.leaveRequest.findUniqueOrThrow({ where: { id: leaveA.id } })
    expect(afterA.mixedPolicySnapshot).toBe(MIXED_LEAVE_SANDWICH_POLICY.LOP)
    expect(afterA.lopSandwichDays.toFixed(2)).toBe('0.00')
    expect(afterA.sandwichAttributedDates).toEqual([])
  })
})
