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
  AUDIT_ACTIONS,
  EXIT_STATUS,
  EXIT_TYPE,
  PAYROLL_STATUS,
  RESIGNATION_STATUS,
  ROLES,
} from '@/lib/constants'
import { PATCH as patchExit } from '@/app/api/employees/[id]/lifecycle/exits/[exitId]/route'
import { PATCH as patchResignation } from '@/app/api/employees/[id]/lifecycle/resignations/[requestId]/route'
import { POST as createSettlementPOST } from '@/app/api/payroll/settlement/route'
import { PATCH as patchPayroll } from '@/app/api/payroll/route'

const BASE = 'http://localhost:3001'
const SA_PASSWORD = 'Fin19SuperAdmin!1'

function jsonReq(url: string, method: string, body?: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function seedMonthAttendance(
  employeeId: string,
  companyId: string,
  year: number,
  month: number
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: dt.getUTCDay() === 0 ? 'WEEK_OFF' : 'PRESENT',
      isLop: false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('OPT-04D.2 FIN-19: Backdated Exit Payroll Protection (unihr_test)', () => {
  const suffix = `d2_${Date.now().toString().slice(-6)}`
  const compLqsId = `${suffix}_lqs`
  const compLkeId = `${suffix}_lke`
  const compYbwId = `${suffix}_ybw`
  const allCompanyIds = [compLqsId, compLkeId, compYbwId]

  const saUserId = `${suffix}_sa_u`
  const saEmail = `sa_${suffix}@d2.test`
  const sa2UserId = `${suffix}_sa2_u`
  const createdUserIds: string[] = [saUserId, sa2UserId]
  const createdEmployeeIds: string[] = []

  async function createEmployee(params: {
    key: string
    companyIds: string[]
    joinedAt?: string
    baseSalary?: string
  }) {
    const pwd = hashPassword('Fin19Emp!1')
    const userId = `${suffix}_${params.key}_u`
    const employeeId = `${suffix}_${params.key}_e`
    createdUserIds.push(userId)
    createdEmployeeIds.push(employeeId)

    await db.user.create({
      data: {
        id: userId,
        email: `${params.key}_${suffix}@d2.test`,
        name: `D2 ${params.key}`,
        role: ROLES.EMPLOYEE,
        passwordHash: pwd,
        isActive: true,
      },
    })
    await db.employee.create({
      data: {
        id: employeeId,
        userId,
        employeeCode: `D2${params.key.slice(0, 5)}${suffix.slice(-3)}`,
        status: 'ACTIVE',
        joinedAt: new Date(`${params.joinedAt ?? '2025-01-01'}T00:00:00.000Z`),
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
            joinedAt: new Date(`${params.joinedAt ?? '2025-01-01'}T00:00:00.000Z`),
          })),
        },
      },
    })
    return { userId, employeeId }
  }

  async function createRunWithLines(params: {
    companyId: string
    year: number
    month: number
    status: string
    lines: Array<{
      employeeId: string
      gross?: string
      deductions?: string
      statutory?: string
      net?: string
      daysPaid?: string
      lopDays?: string
    }>
  }) {
    const existing = await db.payrollRun.findUnique({
      where: {
        companyId_month_year: {
          companyId: params.companyId,
          month: params.month,
          year: params.year,
        },
      },
    })
    const run =
      existing ??
      (await db.payrollRun.create({
        data: {
          companyId: params.companyId,
          month: params.month,
          year: params.year,
          status: params.status,
          totalGross: new Prisma.Decimal('0.00'),
          totalDeductions: new Prisma.Decimal('0.00'),
          totalStatutory: new Prisma.Decimal('0.00'),
          totalNet: new Prisma.Decimal('0.00'),
        },
      }))

    for (const l of params.lines) {
      const gross = new Prisma.Decimal(l.gross ?? '30000.00')
      const deductions = new Prisma.Decimal(l.deductions ?? '0.00')
      const statutory = new Prisma.Decimal(l.statutory ?? '0.00')
      const net = new Prisma.Decimal(l.net ?? gross.sub(deductions).sub(statutory).toFixed(2))
      await db.payrollLine.create({
        data: {
          runId: run.id,
          employeeId: l.employeeId,
          gross,
          deductions,
          statutory,
          net,
          daysPaid: new Prisma.Decimal(l.daysPaid ?? '30.00'),
          lopDays: new Prisma.Decimal(l.lopDays ?? '0.00'),
        },
      })
    }

    const agg = await db.payrollLine.aggregate({
      where: { runId: run.id },
      _sum: { gross: true, deductions: true, statutory: true, net: true },
    })
    return db.payrollRun.update({
      where: { id: run.id },
      data: {
        status: params.status,
        totalGross: agg._sum.gross ?? new Prisma.Decimal('0.00'),
        totalDeductions: agg._sum.deductions ?? new Prisma.Decimal('0.00'),
        totalStatutory: agg._sum.statutory ?? new Prisma.Decimal('0.00'),
        totalNet: agg._sum.net ?? new Prisma.Decimal('0.00'),
      },
      include: { lines: true },
    })
  }

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compLqsId, name: `D2 LQS ${suffix}`, code: `D2Q${suffix.slice(-4)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: compLkeId, name: `D2 LKE ${suffix}`, code: `D2K${suffix.slice(-4)}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
        { id: compYbwId, name: `D2 YBW ${suffix}`, code: `D2Y${suffix.slice(-4)}`, type: 'INSTITUTE', timezone: 'Asia/Kolkata', weeklyOffDays: [0], isActive: true },
      ],
    })
    await db.companyPayRule.createMany({
      data: allCompanyIds.map((companyId) => ({
        companyId,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'GROSS',
        otMultiplier: new Prisma.Decimal('0.00'),
        timezone: 'Asia/Kolkata',
      })),
    })

    const saPwd = hashPassword(SA_PASSWORD)
    await db.user.createMany({
      data: [
        { id: saUserId, email: saEmail, name: 'D2 SA 1', role: ROLES.SUPER_ADMIN, passwordHash: saPwd, isActive: true },
        { id: sa2UserId, email: `sa2_${suffix}@d2.test`, name: 'D2 SA 2', role: ROLES.SUPER_ADMIN, passwordHash: saPwd, isActive: true },
      ],
    })
  })

  afterAll(async () => {
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: allCompanyIds } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employeeExitRecord.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.employeeResignationRequest.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: allCompanyIds } } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.notification.deleteMany({ where: { userId: { in: createdUserIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: createdEmployeeIds } } })
    await db.employee.deleteMany({ where: { id: { in: createdEmployeeIds } } })
    await db.userCompanyScope.deleteMany({ where: { companyId: { in: allCompanyIds } } })
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } })
    await db.company.deleteMany({ where: { id: { in: allCompanyIds } } })
  })

  it('COMPLETE_EXIT with backdated exit flags/recalculates DRAFT (mid-month prorated, post-exit excluded) and preserves User.isActive', async () => {
    const { userId: exitMidUserId, employeeId: exitMidEmpId } = await createEmployee({ key: 'drfmd', companyIds: [compLqsId] })
    const { employeeId: peerEmpId } = await createEmployee({ key: 'drfpr', companyIds: [compLqsId] })
    await seedMonthAttendance(exitMidEmpId, compLqsId, 2026, 5)
    await seedMonthAttendance(peerEmpId, compLqsId, 2026, 5)

    // May 2026 (31-day month, FIXED_30, exit May 15 -> 16 unworked calendar days -> round(16*30/31,2)=15.48 -> 14.52 paid = 14,520.00) and June 2026 (post-exit NOT_EMPLOYED -> removed/flagged)
    const mayRun = await createRunWithLines({
      companyId: compLqsId,
      year: 2026,
      month: 5,
      status: PAYROLL_STATUS.DRAFT,
      lines: [
        { employeeId: exitMidEmpId, gross: '30000.00', statutory: '200.00' },
        { employeeId: peerEmpId, gross: '30000.00', statutory: '200.00' },
      ],
    })
    const junRun = await createRunWithLines({
      companyId: compLqsId,
      year: 2026,
      month: 6,
      status: PAYROLL_STATUS.DRAFT,
      lines: [
        { employeeId: exitMidEmpId, gross: '30000.00', statutory: '200.00' },
      ],
    })

    const exitRec = await db.employeeExitRecord.create({
      data: {
        employeeId: exitMidEmpId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.SCHEDULED,
        companyIds: [compLqsId],
        effectiveDate: new Date('2026-05-15T00:00:00.000Z'),
        reason: 'FIN-19 backdated draft test',
        createdById: saUserId,
      },
    })

    currentSession = { user: { id: saUserId } }
    const res = await patchExit(
      jsonReq(`/api/employees/${exitMidEmpId}/lifecycle/exits/${exitRec.id}`, 'PATCH', {
        action: 'COMPLETE_EXIT',
        actualLastWorkingDate: '2026-05-15',
      }),
      { params: Promise.resolve({ id: exitMidEmpId, exitId: exitRec.id }) }
    )
    expect(res.status).toBe(200)

    // Manual login-disable policy: User.isActive MUST remain true
    const empUser = await db.user.findUniqueOrThrow({ where: { id: exitMidUserId } })
    expect(empUser.isActive).toBe(true)

    // DRAFT -> LOCKED on stale June run (with exited employee's line) MUST be blocked (409) until recalculated/removed
    const junAfter = await db.payrollRun.findUniqueOrThrow({
      where: { id: junRun.id },
      include: { lines: true },
    })
    const junExitedLine = junAfter.lines.find((l) => l.employeeId === exitMidEmpId)
    if (junExitedLine) {
      const junLockRes = await patchPayroll(
        jsonReq(`/api/payroll?runId=${junRun.id}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED })
      )
      expect(junLockRes.status).toBe(409)
    } else {
      expect(junAfter.totalGross.toFixed(2)).toBe('0.00')
    }

    // May DRAFT line must either already be prorated to 15000.00 OR block DRAFT -> LOCKED (409)
    const mayAfter = await db.payrollRun.findUniqueOrThrow({
      where: { id: mayRun.id },
      include: { lines: true },
    })
    const mayExitedLine = mayAfter.lines.find((l) => l.employeeId === exitMidEmpId)
    if (mayExitedLine && mayExitedLine.gross.toFixed(2) === '30000.00') {
      const mayLockRes = await patchPayroll(
        jsonReq(`/api/payroll?runId=${mayRun.id}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED })
      )
      expect(mayLockRes.status).toBe(409)
    } else {
      // Exact FIXED_30 proration for 31-day May exiting May 15: round(16 * 30 / 31, 2) = 15.48 unworked -> 14.52 paid = 14520.00
      expect(mayExitedLine?.gross.toFixed(2)).toBe('14520.00')
    }
  })

  it('blocks LOCKED -> PROCESSED and PROCESSED -> PAID with 409 on backdated exit WITHOUT modifying locked/processed lines', async () => {
    const { employeeId } = await createEmployee({ key: 'lckpr', companyIds: [compLkeId] })

    const lockedRun = await createRunWithLines({
      companyId: compLkeId,
      year: 2026,
      month: 7,
      status: PAYROLL_STATUS.LOCKED,
      lines: [{ employeeId, gross: '30000.00' }],
    })
    const processedRun = await createRunWithLines({
      companyId: compLkeId,
      year: 2026,
      month: 8,
      status: PAYROLL_STATUS.PROCESSED,
      lines: [{ employeeId, gross: '30000.00' }],
    })

    // Backdated exit June 20 via POST /api/payroll/settlement
    currentSession = { user: { id: saUserId } }
    const settleRes = await createSettlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: compLkeId,
        employeeId,
        exitDate: '2026-06-20',
      })
    )
    expect(settleRes.status).toBe(201)

    // LOCKED & PROCESSED lines MUST NOT be automatically mutated
    const afterLocked = await db.payrollRun.findUniqueOrThrow({ where: { id: lockedRun.id }, include: { lines: true } })
    const afterProcessed = await db.payrollRun.findUniqueOrThrow({ where: { id: processedRun.id }, include: { lines: true } })
    expect(afterLocked.totalGross.toFixed(2)).toBe('30000.00')
    expect(afterLocked.lines[0].gross.toFixed(2)).toBe('30000.00')
    expect(afterProcessed.totalGross.toFixed(2)).toBe('30000.00')
    expect(afterProcessed.lines[0].gross.toFixed(2)).toBe('30000.00')

    // LOCKED -> PROCESSED MUST be blocked (409)
    const lockToProcRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${lockedRun.id}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED })
    )
    expect(lockToProcRes.status).toBe(409)

    // PROCESSED -> PAID MUST be blocked (409)
    const procToPayRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${processedRun.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-BLK`,
      })
    )
    expect(procToPayRes.status).toBe(409)

    // Sanitized audit log exists for the impacted run(s)
    const audit = await db.auditLog.findFirst({
      where: {
        entity: 'PayrollRun',
        entityId: { in: [lockedRun.id, processedRun.id] },
        companyId: compLkeId,
      },
    })
    expect(audit).not.toBeNull()
  })

  it('never modifies PAID payroll on backdated exit, triggers no automatic recovery, and deduplicates SUPER_ADMIN notifications', async () => {
    const { employeeId } = await createEmployee({ key: 'paid', companyIds: [compYbwId] })

    const paidRun = await createRunWithLines({
      companyId: compYbwId,
      year: 2026,
      month: 9,
      status: PAYROLL_STATUS.PAID,
      lines: [{ employeeId, gross: '30000.00' }],
    })

    const resignation = await db.employeeResignationRequest.create({
      data: {
        employeeId,
        companyIds: [compYbwId],
        status: RESIGNATION_STATUS.APPROVED,
        resignationDate: new Date('2026-08-01T00:00:00.000Z'),
        proposedLastWorkingDate: new Date('2026-09-30T00:00:00.000Z'),
        noticePeriodDays: 30,
        submittedById: saUserId,
        reason: 'FIN-19 paid backdated exit test',
      },
    })
    const exitRec = await db.employeeExitRecord.create({
      data: {
        employeeId,
        resignationRequestId: resignation.id,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.COMPLETED,
        companyIds: [compYbwId],
        effectiveDate: new Date('2026-09-30T00:00:00.000Z'),
        actualLastWorkingDate: new Date('2026-09-30T00:00:00.000Z'),
        appliedAt: new Date('2026-09-30T00:00:00.000Z'),
        reason: 'FIN-19 paid backdated exit test',
        createdById: saUserId,
      },
    })

    // Trigger RECORD_ACTUAL_LWD TWICE concurrently/sequentially with backdated 2026-08-20
    currentSession = { user: { id: saUserId } }
    const r1 = await patchResignation(
      jsonReq(`/api/employees/${employeeId}/lifecycle/resignations/${resignation.id}`, 'PATCH', {
        action: 'RECORD_ACTUAL_LWD',
        actualLastWorkingDate: '2026-08-20',
      }),
      { params: Promise.resolve({ id: employeeId, requestId: resignation.id }) }
    )
    const r2 = await patchResignation(
      jsonReq(`/api/employees/${employeeId}/lifecycle/resignations/${resignation.id}`, 'PATCH', {
        action: 'RECORD_ACTUAL_LWD',
        actualLastWorkingDate: '2026-08-20',
      }),
      { params: Promise.resolve({ id: employeeId, requestId: resignation.id }) }
    )
    expect(r1.status).toBe(200)
    expect(r2.status).toBe(200)
    expect(exitRec.id).toBeTruthy()

    // Historical PAID run & line MUST remain untouched
    const afterPaid = await db.payrollRun.findUniqueOrThrow({ where: { id: paidRun.id }, include: { lines: true } })
    expect(afterPaid.status).toBe(PAYROLL_STATUS.PAID)
    expect(afterPaid.totalGross.toFixed(2)).toBe('30000.00')
    expect(afterPaid.lines[0].gross.toFixed(2)).toBe('30000.00')

    // Deduplicated Notification to active SUPER_ADMIN users (exactly 1 per SA user for this run+employee)
    const sa1Notifs = await db.notification.findMany({
      where: {
        userId: saUserId,
        link: { contains: paidRun.id },
      },
    })
    const sa2Notifs = await db.notification.findMany({
      where: {
        userId: sa2UserId,
        link: { contains: paidRun.id },
      },
    })
    expect(sa1Notifs).toHaveLength(1)
    expect(sa2Notifs).toHaveLength(1)
    // No salary amounts leaked in notification text
    expect(sa1Notifs[0].message).not.toContain('30000')
  })

  it('isolates shared employees across LQS/LKE/YBW when a backdated exit hits only LQS', async () => {
    const { userId, employeeId } = await createEmployee({
      key: 'shd',
      companyIds: [compLqsId, compLkeId, compYbwId],
    })
    const lqsRun = await createRunWithLines({
      companyId: compLqsId,
      year: 2026,
      month: 10,
      status: PAYROLL_STATUS.PROCESSED,
      lines: [{ employeeId, gross: '30000.00' }],
    })
    const lkeRun = await createRunWithLines({
      companyId: compLkeId,
      year: 2026,
      month: 10,
      status: PAYROLL_STATUS.PROCESSED,
      lines: [{ employeeId, gross: '35000.00' }],
    })

    // Backdated exit Sep 15 in LQS ONLY
    currentSession = { user: { id: saUserId } }
    const settleRes = await createSettlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: compLqsId,
        employeeId,
        exitDate: '2026-09-15',
      })
    )
    expect(settleRes.status).toBe(201)

    // User login remains active; LKE & YBW assignments remain un-ended
    const userAfter = await db.user.findUniqueOrThrow({ where: { id: userId } })
    expect(userAfter.isActive).toBe(true)
    const lkeAssign = await db.employeeCompanyAssignment.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId, companyId: compLkeId } },
    })
    const ybwAssign = await db.employeeCompanyAssignment.findUniqueOrThrow({
      where: { employeeId_companyId: { employeeId, companyId: compYbwId } },
    })
    expect(lkeAssign.endedAt).toBeNull()
    expect(ybwAssign.endedAt).toBeNull()

    // LQS PROCESSED -> PAID blocked (409), while LKE PROCESSED -> PAID succeeds (200)
    const lqsPayRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${lqsRun.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-LQSB`,
      })
    )
    expect(lqsPayRes.status).toBe(409)

    const lkePayRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${lkeRun.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-LKEP`,
      })
    )
    expect(lkePayRes.status).toBe(200)
  })

  it('blocks legacy LOCKED -> PROCESSED, PROCESSED -> PAID (reviewRequired), and direct PAID skip after backdated exit', async () => {
    const { userId, employeeId } = await createEmployee({ key: 'legbk', companyIds: [compLqsId] })
    await seedMonthAttendance(employeeId, compLqsId, 2026, 2)
    await seedMonthAttendance(employeeId, compLqsId, 2026, 3)

    const legacyDraft = await db.payroll.create({
      data: {
        employeeId,
        year: 2026,
        month: 1,
        basic: new Prisma.Decimal('25000.00'),
        allowances: new Prisma.Decimal('5000.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: PAYROLL_STATUS.DRAFT,
      },
    })
    const legacyLocked = await db.payroll.create({
      data: {
        employeeId,
        year: 2026,
        month: 2,
        basic: new Prisma.Decimal('25000.00'),
        allowances: new Prisma.Decimal('5000.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: PAYROLL_STATUS.LOCKED,
      },
    })
    const legacyProcessed = await db.payroll.create({
      data: {
        employeeId,
        year: 2026,
        month: 3,
        basic: new Prisma.Decimal('25000.00'),
        allowances: new Prisma.Decimal('5000.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: PAYROLL_STATUS.PROCESSED,
      },
    })

    // Trigger backdated exit 2026-01-15 in LQS (flags legacy rows as reviewRequired)
    currentSession = { user: { id: saUserId } }
    const settleRes = await createSettlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: compLqsId,
        employeeId,
        exitDate: '2026-01-15',
      })
    )
    expect(settleRes.status).toBe(201)

    // Backdated-exit audit on legacy LOCKED/PROCESSED must record paymentBlocked:true
    const flaggedAudit = await db.auditLog.findFirst({
      where: {
        entity: 'Payroll',
        entityId: legacyProcessed.id,
        companyId: compLqsId,
      },
      orderBy: { createdAt: 'desc' },
    })
    expect(flaggedAudit).not.toBeNull()
    expect(flaggedAudit?.meta).toContain('"reviewRequired":true')
    expect(flaggedAudit?.meta).toContain('"paymentBlocked":true')

    // Direct DRAFT -> PAID must be rejected (400)
    const directPaidRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${legacyDraft.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-DIR`,
      })
    )
    expect(directPaidRes.status).toBe(400)

    // Legacy LOCKED -> PROCESSED must be blocked (409)
    const lockToProcRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${legacyLocked.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PROCESSED,
      })
    )
    expect(lockToProcRes.status).toBe(409)

    // Legacy PROCESSED -> PAID (flagged reviewRequired) must be blocked (409)
    const procToPayRes = await patchPayroll(
      jsonReq(`/api/payroll?id=${legacyProcessed.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-LGBK`,
      })
    )
    expect(procToPayRes.status).toBe(409)

    expect((await db.payroll.findUniqueOrThrow({ where: { id: legacyLocked.id } })).status).toBe(
      PAYROLL_STATUS.LOCKED
    )
    expect((await db.payroll.findUniqueOrThrow({ where: { id: legacyProcessed.id } })).status).toBe(
      PAYROLL_STATUS.PROCESSED
    )

    const payAudits = await db.auditLog.findMany({
      where: {
        action: AUDIT_ACTIONS.PAYROLL_PAY,
        entity: 'Payroll',
        entityId: { in: [legacyDraft.id, legacyLocked.id, legacyProcessed.id] },
      },
    })
    expect(payAudits).toHaveLength(0)

    const paidNotifs = await db.notification.findMany({
      where: { userId, title: 'Salary paid' },
    })
    expect(paidNotifs).toHaveLength(0)
  })

  it.each([[5, '2026-05-20'], [4, '2026-06-02'], [6, '2026-06-20']] as const)('month %i, exit %s blocks V2 PROCESSED -> PAID with 409 on forward-adjusted exit underpayment (storedUnworked > expected)', async (month, exit) => {
    const { employeeId } = await createEmployee({ key: 'fwdu' + month, companyIds: [compLkeId] })

    await db.employeeCompanyAssignment.update({
      where: { employeeId_companyId: { employeeId, companyId: compLkeId } },
      data: { endedAt: new Date(exit + 'T00:00:00.000Z'), isActive: false },
    })
    await db.employee.update({
      where: { id: employeeId },
      data: { exitDate: new Date(exit + 'T00:00:00.000Z') },
    })

    const run = await db.payrollRun.create({
      data: {
        companyId: compLkeId,
        month,
        year: 2026,
        status: PAYROLL_STATUS.PROCESSED,
        totalGross: new Prisma.Decimal('9680.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('9680.00'),
      },
    })
    await db.payrollLine.create({
      data: {
        runId: run.id,
        employeeId,
        gross: new Prisma.Decimal('9680.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('9680.00'),
        daysPaid: new Prisma.Decimal('9.68'),
        lopDays: new Prisma.Decimal('20.32'),
        componentBreakdown: JSON.stringify(month === 5 ? { unworkedEmploymentDays: '20.32' } : { attendance: { unworkedEmploymentDays: '20.32' } }),
      },
    })

    currentSession = { user: { id: saUserId } }
    const payRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${run.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-FWDU`,
      })
    )
    expect(payRes.status).toBe(409)
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe(
      PAYROLL_STATUS.PROCESSED
    )
  })

  it('blocks manual PayrollLine with MID_MONTH_EXIT backdated exit on V2 LOCKED -> PROCESSED and PROCESSED -> PAID', async () => {
    const compManId = `${suffix}_man`
    allCompanyIds.push(compManId)
    await db.company.create({
      data: {
        id: compManId,
        name: `D2 MAN ${suffix}`,
        code: `D2M${suffix.slice(-4)}`,
        type: 'NORMAL',
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
        isActive: true,
      },
    })
    await db.companyPayRule.create({
      data: {
        companyId: compManId,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'GROSS',
        otMultiplier: new Prisma.Decimal('0.00'),
        timezone: 'Asia/Kolkata',
      },
    })

    const { employeeId } = await createEmployee({ key: 'manmx', companyIds: [compManId] })
    await seedMonthAttendance(employeeId, compManId, 2026, 3)

    const lockedRun = await db.payrollRun.create({
      data: {
        companyId: compManId,
        month: 3,
        year: 2026,
        status: PAYROLL_STATUS.LOCKED,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })
    await db.payrollLine.create({
      data: {
        runId: lockedRun.id,
        employeeId,
        gross: new Prisma.Decimal('30000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('30000.00'),
        daysPaid: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
        isManual: true,
        componentBreakdown: JSON.stringify({ isManual: true }),
      },
    })

    const procRun = await db.payrollRun.create({
      data: {
        companyId: compManId,
        month: 4,
        year: 2026,
        status: PAYROLL_STATUS.PROCESSED,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })
    await db.payrollLine.create({
      data: {
        runId: procRun.id,
        employeeId,
        gross: new Prisma.Decimal('30000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('30000.00'),
        daysPaid: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
        isManual: true,
        componentBreakdown: JSON.stringify({ isManual: true }),
      },
    })

    // Trigger backdated MID_MONTH_EXIT (2026-03-15 -> MID_MONTH_EXIT for March, POST_EXIT for April)
    currentSession = { user: { id: saUserId } }
    const settleRes = await createSettlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: compManId,
        employeeId,
        exitDate: '2026-03-15',
      })
    )
    expect(settleRes.status).toBe(201)

    const lockToProcRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${lockedRun.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PROCESSED,
      })
    )
    expect(lockToProcRes.status).toBe(409)

    const procPostExitPayRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${procRun.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-MANPE`,
      })
    )
    expect(procPostExitPayRes.status).toBe(409)

    // Also test a separate employee with MID_MONTH_EXIT on a PROCESSED manual line
    const { employeeId: procManualEmp } = await createEmployee({
      key: 'manmp',
      companyIds: [compManId],
    })
    const procMidRun = await db.payrollRun.create({
      data: {
        companyId: compManId,
        month: 5,
        year: 2026,
        status: PAYROLL_STATUS.PROCESSED,
        totalGross: new Prisma.Decimal('30000.00'),
        totalDeductions: new Prisma.Decimal('0.00'),
        totalStatutory: new Prisma.Decimal('0.00'),
        totalNet: new Prisma.Decimal('30000.00'),
      },
    })
    await db.payrollLine.create({
      data: {
        runId: procMidRun.id,
        employeeId: procManualEmp,
        gross: new Prisma.Decimal('30000.00'),
        deductions: new Prisma.Decimal('0.00'),
        statutory: new Prisma.Decimal('0.00'),
        net: new Prisma.Decimal('30000.00'),
        daysPaid: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
        isManual: true,
        componentBreakdown: JSON.stringify({ isManual: true }),
      },
    })
    const settleMidRes = await createSettlementPOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: compManId,
        employeeId: procManualEmp,
        exitDate: '2026-05-15',
      })
    )
    expect(settleMidRes.status).toBe(201)

    const procMidPayRes = await patchPayroll(
      jsonReq(`/api/payroll?runId=${procMidRun.id}`, 'PATCH', {
        status: PAYROLL_STATUS.PAID,
        email: saEmail,
        password: SA_PASSWORD,
        paymentMode: 'BANK_TRANSFER',
        paymentReference: `REF-${suffix}-MANMP`,
      })
    )
    expect(procMidPayRes.status).toBe(409)

    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: lockedRun.id } })).status).toBe(
      PAYROLL_STATUS.LOCKED
    )
    expect((await db.payrollRun.findUniqueOrThrow({ where: { id: procMidRun.id } })).status).toBe(
      PAYROLL_STATUS.PROCESSED
    )
  })

  it('serializes concurrent exit completion and payment race without deadlock or unalerted PAID (V2 and legacy)', async () => {
    // V2 concurrent race
    const { employeeId: v2Emp } = await createEmployee({ key: 'rcv2', companyIds: [compLqsId] })
    const v2Run = await createRunWithLines({
      companyId: compLqsId,
      year: 2026,
      month: 7,
      status: PAYROLL_STATUS.PROCESSED,
      lines: [{ employeeId: v2Emp, gross: '30000.00' }],
    })
    const v2Exit = await db.employeeExitRecord.create({
      data: {
        employeeId: v2Emp,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.SCHEDULED,
        companyIds: [compLqsId],
        effectiveDate: new Date('2026-07-10T00:00:00.000Z'),
        reason: 'FIN-19 V2 concurrent race',
        createdById: saUserId,
      },
    })

    currentSession = { user: { id: saUserId } }
    const [v2ExitRes, v2PayRes] = await Promise.all([
      patchExit(
        jsonReq(`/api/employees/${v2Emp}/lifecycle/exits/${v2Exit.id}`, 'PATCH', {
          action: 'COMPLETE_EXIT',
          actualLastWorkingDate: '2026-07-10',
        }),
        { params: Promise.resolve({ id: v2Emp, exitId: v2Exit.id }) }
      ),
      patchPayroll(
        jsonReq(`/api/payroll?runId=${v2Run.id}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          email: saEmail,
          password: SA_PASSWORD,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: `REF-${suffix}-RCV2`,
        })
      ),
    ])

    expect(v2ExitRes.status).toBe(200)
    expect([200, 409]).toContain(v2PayRes.status)
    if (v2PayRes.status === 200) {
      const saAlert = await db.notification.findFirst({
        where: { userId: saUserId, link: { contains: v2Run.id } },
      })
      expect(saAlert).not.toBeNull()
    } else {
      expect((await db.payrollRun.findUniqueOrThrow({ where: { id: v2Run.id } })).status).toBe(
        PAYROLL_STATUS.PROCESSED
      )
    }

    // Legacy concurrent race
    const { employeeId: legEmp } = await createEmployee({ key: 'rcleg', companyIds: [compLqsId] })
    const legRow = await db.payroll.create({
      data: {
        employeeId: legEmp,
        year: 2026,
        month: 8,
        basic: new Prisma.Decimal('25000.00'),
        allowances: new Prisma.Decimal('5000.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: PAYROLL_STATUS.PROCESSED,
      },
    })
    const legExit = await db.employeeExitRecord.create({
      data: {
        employeeId: legEmp,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.SCHEDULED,
        companyIds: [compLqsId],
        effectiveDate: new Date('2026-08-10T00:00:00.000Z'),
        reason: 'FIN-19 legacy concurrent race',
        createdById: saUserId,
      },
    })

    const [legExitRes, legPayRes] = await Promise.all([
      patchExit(
        jsonReq(`/api/employees/${legEmp}/lifecycle/exits/${legExit.id}`, 'PATCH', {
          action: 'COMPLETE_EXIT',
          actualLastWorkingDate: '2026-08-10',
        }),
        { params: Promise.resolve({ id: legEmp, exitId: legExit.id }) }
      ),
      patchPayroll(
        jsonReq(`/api/payroll?id=${legRow.id}`, 'PATCH', {
          status: PAYROLL_STATUS.PAID,
          email: saEmail,
          password: SA_PASSWORD,
          paymentMode: 'BANK_TRANSFER',
          paymentReference: `REF-${suffix}-RCLEG`,
        })
      ),
    ])

    expect(legExitRes.status).toBe(200)
    expect([200, 409]).toContain(legPayRes.status)
    if (legPayRes.status === 200) {
      // Must only happen if payment committed before exit, so exit MUST have alerted SA
      const saAlert = await db.notification.findFirst({
        where: { userId: saUserId, link: { contains: legRow.id } },
      })
      expect(saAlert).not.toBeNull()
    } else {
      expect((await db.payroll.findUniqueOrThrow({ where: { id: legRow.id } })).status).toBe(
        PAYROLL_STATUS.PROCESSED
      )
    }
  })

  it('flags multi-company backdated exit against existing legacy PAID payroll without mutating history or duplicating alerts', async () => {
    const { employeeId } = await createEmployee({
      key: 'mcleg',
      companyIds: [compLqsId, compLkeId],
    })
    const paidLegacy = await db.payroll.create({
      data: {
        employeeId,
        year: 2026,
        month: 11,
        basic: new Prisma.Decimal('25000.00'),
        allowances: new Prisma.Decimal('5000.00'),
        deductions: new Prisma.Decimal('0.00'),
        netPay: new Prisma.Decimal('30000.00'),
        status: PAYROLL_STATUS.PAID,
        paidAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    })
    const exitRec = await db.employeeExitRecord.create({
      data: {
        employeeId,
        exitType: EXIT_TYPE.RESIGNATION,
        status: EXIT_STATUS.SCHEDULED,
        companyIds: [compLqsId, compLkeId],
        effectiveDate: new Date('2026-11-10T00:00:00.000Z'),
        reason: 'FIN-19 multi-company legacy PAID test',
        createdById: saUserId,
      },
    })

    currentSession = { user: { id: saUserId } }
    const res = await patchExit(
      jsonReq(`/api/employees/${employeeId}/lifecycle/exits/${exitRec.id}`, 'PATCH', {
        action: 'COMPLETE_EXIT',
        actualLastWorkingDate: '2026-11-10',
      }),
      { params: Promise.resolve({ id: employeeId, exitId: exitRec.id }) }
    )
    expect(res.status).toBe(200)

    const afterLegacy = await db.payroll.findUniqueOrThrow({ where: { id: paidLegacy.id } })
    expect(afterLegacy.status).toBe(PAYROLL_STATUS.PAID)
    expect(afterLegacy.netPay.toFixed(2)).toBe('30000.00')

    // Multi-company exit MUST still alert SUPER_ADMIN once without leaking salary amounts or duplicating
    const saAlerts = await db.notification.findMany({
      where: { userId: saUserId, link: { contains: paidLegacy.id } },
    })
    expect(saAlerts).toHaveLength(1)
    expect(saAlerts[0].message).not.toContain('30000')
    expect(saAlerts[0].link).not.toContain(`runId=${paidLegacy.id}`)

    // No false PAYROLL_PAY audit emitted by exit handler
    const falsePayAudit = await db.auditLog.findFirst({
      where: { action: AUDIT_ACTIONS.PAYROLL_PAY, entity: 'Payroll', entityId: paidLegacy.id },
    })
    expect(falsePayAudit).toBeNull()
  })
})
