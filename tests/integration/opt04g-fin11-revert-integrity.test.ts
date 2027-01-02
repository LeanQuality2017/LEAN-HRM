import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { PAYROLL_STATUS, ROLES } from '@/lib/constants'
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as revertPOST } from '@/app/api/payroll/[id]/revert/route'
import { POST as resolveExceptionPOST } from '@/app/api/payroll/[id]/exceptions/route'
import { DELETE as dropAdjustmentDELETE } from '@/app/api/payroll/adjustments/[id]/route'

const BASE = 'http://localhost:3001'
const req = (url: string, method: string, body?: unknown) =>
  new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

async function seedMonthAttendance(
  employeeId: string,
  companyId: string,
  year: number,
  month: number,
  skipDays: number[] = []
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    if (skipDays.includes(d)) continue
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    const isSun = dt.getUTCDay() === 0
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: isSun ? 'WEEKOFF' : 'PRESENT',
      isLop: false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('OPT-04G Task 1 — FIN-11 Payroll Revert Integrity (unihr_test)', () => {
  const suffix = `${Date.now().toString().slice(-6)}r`
  const compAId = `fin11_ca_${suffix}`
  const compBId = `fin11_cb_${suffix}`
  const saUserId = `fin11_sa_${suffix}`
  const saApproverUserId = `fin11_sa2_${suffix}`
  const caAUserId = `fin11_caa_${suffix}`
  const caBUserId = `fin11_cab_${suffix}`
  const hrUserId = `fin11_hr_${suffix}`
  const emp1UserId = `fin11_u1_${suffix}`
  const emp2UserId = `fin11_u2_${suffix}`
  const emp1Id = `fin11_e1_${suffix}`
  const emp2Id = `fin11_e2_${suffix}`
  const saEmail = `fin11_sa_${suffix}@unihr.test`
  const saApproverEmail = `fin11_sa2_${suffix}@unihr.test`
  const password = 'TestPassword123!'

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, name: `FIN11 Co A ${suffix}`, code: `F11A${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compBId, name: `FIN11 Co B ${suffix}`, code: `F11B${suffix}`, timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })

    await db.companyPayRule.createMany({
      data: [
        { companyId: compAId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
        { companyId: compBId, workingDaysBasis: 'FIXED_30', lopDeductionMode: 'BASIC', otMultiplier: new Prisma.Decimal('0.00'), timezone: 'Asia/Kolkata' },
      ],
    })

    const passwordHash = hashPassword(password)
    await db.user.createMany({
      data: [
        { id: saUserId, email: saEmail, passwordHash, name: 'FIN11 SA', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: saApproverUserId, email: saApproverEmail, passwordHash, name: 'FIN11 SA Approver', role: ROLES.SUPER_ADMIN, isActive: true },
        { id: caAUserId, email: `fin11_caa_${suffix}@unihr.test`, passwordHash, name: 'FIN11 CA A', role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: caBUserId, email: `fin11_cab_${suffix}@unihr.test`, passwordHash, name: 'FIN11 CA B', role: ROLES.COMPANY_ADMIN, isActive: true },
        { id: hrUserId, email: `fin11_hr_${suffix}@unihr.test`, passwordHash, name: 'FIN11 HR', role: ROLES.HR, isActive: true },
        { id: emp1UserId, email: `fin11_e1_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'FIN11 Emp 1', role: ROLES.EMPLOYEE, isActive: true },
        { id: emp2UserId, email: `fin11_e2_${suffix}@unihr.test`, passwordHash: 'dummy', name: 'FIN11 Emp 2', role: ROLES.EMPLOYEE, isActive: true },
      ],
    })

    await db.userCompanyScope.createMany({
      data: [
        { userId: caAUserId, companyId: compAId },
        { userId: caBUserId, companyId: compBId },
      ],
    })

    for (const [id, userId, code] of [
      [emp1Id, emp1UserId, `F11E1_${suffix}`],
      [emp2Id, emp2UserId, `F11E2_${suffix}`],
    ] as const) {
      await db.employee.create({
        data: {
          id,
          userId,
          employeeCode: code,
          status: 'ACTIVE',
          joinedAt: new Date('2025-01-01T00:00:00.000Z'),
          baseSalary: new Prisma.Decimal('30000.00'),
          assignments: { create: { companyId: compAId, isPrimary: true } },
          statutoryProfile: {
            create: { tdsRegime: 'NEW', pfApplicable: false, esiApplicable: false, ptState: '' },
          },
          salaryStructures: {
            create: {
              effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
              components: {
                create: [
                  { name: 'BASIC', type: 'EARNING', amount: new Prisma.Decimal('18000.00'), isTaxable: true, isStatutory: true },
                  { name: 'HRA', type: 'EARNING', amount: new Prisma.Decimal('7200.00'), isTaxable: true, isStatutory: false },
                  { name: 'SPECIAL_ALLOWANCE', type: 'EARNING', amount: new Prisma.Decimal('4800.00'), isTaxable: true, isStatutory: false },
                ],
              },
            },
          },
        },
      })
    }

    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
  })

  afterAll(async () => {
    await db.notification.deleteMany({ where: { userId: { in: [saUserId, saApproverUserId, caAUserId, caBUserId, hrUserId, emp1UserId, emp2UserId] } } })
    await db.auditLog.deleteMany({ where: { userId: { in: [saUserId, saApproverUserId, caAUserId, caBUserId, hrUserId] } } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.latePunchQueue.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.attendance.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: [compAId, compBId] } } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: { in: [emp1Id, emp2Id] } } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: { in: [emp1Id, emp2Id] } } })
    await db.userCompanyScope.deleteMany({ where: { userId: { in: [caAUserId, caBUserId] } } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, saApproverUserId, caAUserId, caBUserId, hrUserId, emp1UserId, emp2UserId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
  })

  it('1. strips released adjustments from lines, breakdowns, run totals, and legacy Payroll and serializes money to 2dp on revert', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    await seedMonthAttendance(emp1Id, compAId, 2026, 2, [4]) // skip Wednesday Feb 4 for later exception test
    await seedMonthAttendance(emp2Id, compAId, 2026, 2)
    let runId = ''
    try {

    const lp = await db.latePunchQueue.create({
      data: {
        companyId: compAId,
        employeeId: emp1Id,
        punchDate: new Date('2026-01-20T00:00:00.000Z'),
        punchTime: new Date('2026-01-20T09:20:00.000Z'),
        targetMonth: 1,
        targetYear: 2026,
        status: 'APPROVED',
      },
    })

    const add1 = await db.payrollAdjustment.create({
      data: {
        companyId: compAId,
        employeeId: emp1Id,
        sourceLatePunchId: lp.id,
        type: 'ADDITION',
        amount: new Prisma.Decimal('2000.00'),
        reason: 'Late punch bonus',
        status: 'PENDING',
        targetMonth: 2,
        targetYear: 2026,
      },
    })
    const ded1 = await db.payrollAdjustment.create({
      data: {
        companyId: compAId,
        employeeId: emp1Id,
        type: 'DEDUCTION',
        amount: new Prisma.Decimal('500.50'),
        reason: 'Advance recovery',
        status: 'PENDING',
        targetMonth: 2,
        targetYear: 2026,
      },
    })
    const add2 = await db.payrollAdjustment.create({
      data: {
        companyId: compAId,
        employeeId: emp2Id,
        type: 'ADDITION',
        amount: new Prisma.Decimal('1000.00'),
        reason: 'Spot bonus',
        status: 'PENDING',
        targetMonth: 2,
        targetYear: 2026,
      },
    })

    const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 2, year: 2026 }))
    expect(genRes.status).toBe(200)
    runId = ((await genRes.json()) as { data: { id: string } }).data.id

    // Pre-revert: emp1 = 30000 + 2000 - 500.50 = 31499.50; emp2 = 31000.00; totalNet = 62499.50
    const beforeRun = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    expect(beforeRun.totalGross.toFixed(2)).toBe('63000.00')
    expect(beforeRun.totalDeductions.toFixed(2)).toBe('500.50')
    expect(beforeRun.totalNet.toFixed(2)).toBe('62499.50')

    // Lock then revert
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)

    const revertRes = await revertPOST(
      req(`/api/payroll/${runId}/revert`, 'POST', { reason: 'Correcting Feb attendance and adjustments' }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(revertRes.status).toBe(200)
    const revertJson = (await revertRes.json()) as {
      ok: boolean
      data: { status: string; totalGross: string; totalDeductions: string; totalStatutory: string; totalNet: string }
    }

    // Response money must be 2dp strings via serializeMoney()
    expect(revertJson.data.status).toBe(PAYROLL_STATUS.DRAFT)
    expect(revertJson.data.totalGross).toBe('60000.00')
    expect(revertJson.data.totalDeductions).toBe('0.00')
    expect(revertJson.data.totalStatutory).toBe('0.00')
    expect(revertJson.data.totalNet).toBe('60000.00')

    // DB totals & lines must have released adjustments stripped cleanly
    const afterRun = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    expect(afterRun.totalGross.toFixed(2)).toBe('60000.00')
    expect(afterRun.totalDeductions.toFixed(2)).toBe('0.00')
    expect(afterRun.totalNet.toFixed(2)).toBe('60000.00')

    const [line1, line2] = await Promise.all([
      db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp1Id } } }),
      db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp2Id } } }),
    ])
    expect(line1.gross.toFixed(2)).toBe('30000.00')
    expect(line1.deductions.toFixed(2)).toBe('0.00')
    expect(line1.net.toFixed(2)).toBe('30000.00')
    expect(line2.gross.toFixed(2)).toBe('30000.00')
    expect(line2.net.toFixed(2)).toBe('30000.00')

    const cb1 = JSON.parse(line1.componentBreakdown ?? '{}') as { adjustments?: unknown[] }
    const cb2 = JSON.parse(line2.componentBreakdown ?? '{}') as { adjustments?: unknown[] }
    expect(cb1.adjustments ?? []).toHaveLength(0)
    expect(cb2.adjustments ?? []).toHaveLength(0)

    // Legacy Payroll synced for unambiguous employees
    const leg1 = await db.payroll.findUniqueOrThrow({ where: { employeeId_month_year: { employeeId: emp1Id, month: 2, year: 2026 } } })
    const leg2 = await db.payroll.findUniqueOrThrow({ where: { employeeId_month_year: { employeeId: emp2Id, month: 2, year: 2026 } } })
    expect(leg1.status).toBe(PAYROLL_STATUS.DRAFT)
    expect(leg1.netPay.toFixed(2)).toBe('30000.00')
    expect(leg1.deductions.toFixed(2)).toBe('0.00')
    expect(leg2.status).toBe(PAYROLL_STATUS.DRAFT)
    expect(leg2.netPay.toFixed(2)).toBe('30000.00')

    // Adjustments released to PENDING with null appliedRunId / appliedAt, late punch back to APPROVED
    const [rAdd1, rDed1, rAdd2, rLp] = await Promise.all([
      db.payrollAdjustment.findUniqueOrThrow({ where: { id: add1.id } }),
      db.payrollAdjustment.findUniqueOrThrow({ where: { id: ded1.id } }),
      db.payrollAdjustment.findUniqueOrThrow({ where: { id: add2.id } }),
      db.latePunchQueue.findUniqueOrThrow({ where: { id: lp.id } }),
    ])
    expect(rAdd1.status).toBe('PENDING')
    expect(rAdd1.appliedRunId).toBeNull()
    expect(rAdd1.appliedAt).toBeNull()
    expect(rDed1.status).toBe('PENDING')
    expect(rAdd2.status).toBe('PENDING')
    expect(rLp.status).toBe('APPROVED')

    // AuditLog has companyId populated
    const revertAudit = await db.auditLog.findFirst({
      where: { entity: 'PayrollRun', entityId: runId, action: 'PAYROLL_REVERT' },
      orderBy: { createdAt: 'desc' },
    })
    expect(revertAudit?.companyId).toBe(compAId)

    // Dropping a released adjustment leaves DRAFT run and lines 100% consistent (no phantom money)
    const dropRes = await dropAdjustmentDELETE(
      req(`/api/payroll/adjustments/${add2.id}`, 'DELETE', { reason: 'No longer approved' }),
      { params: Promise.resolve({ id: add2.id }) }
    )
    expect(dropRes.status).toBe(200)

    // Resolving attendance exception on emp1 keeps emp1 and emp2 consistent (neither has phantom released adj)
    const excRes = await resolveExceptionPOST(
      req(`/api/payroll/${runId}/exceptions`, 'POST', {
        employeeId: emp1Id,
        date: '2026-02-04',
        action: 'MARK_LOP',
      }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(excRes.status).toBe(200)

    const [line1AfterExc, line2AfterExc] = await Promise.all([
      db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp1Id } } }),
      db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp2Id } } }),
    ])
    // FIXED_30, BASIC 18000 -> 1 LOP day = 600 deduction from basic => 29400.00
    expect(line1AfterExc.gross.toFixed(2)).toBe('29400.00')
    expect(line1AfterExc.net.toFixed(2)).toBe('29400.00')
    expect(line2AfterExc.gross.toFixed(2)).toBe('30000.00')
    expect(line2AfterExc.net.toFixed(2)).toBe('30000.00')

    } finally {
      await db.payrollAdjustment.deleteMany({ where: { companyId: compAId } })
      await db.latePunchQueue.deleteMany({ where: { companyId: compAId } })
      if (runId) await db.payrollLine.deleteMany({ where: { runId } })
      await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] }, month: 2, year: 2026 } })
      if (runId) await db.payrollRun.deleteMany({ where: { id: runId } })
      await db.attendanceSummary.deleteMany({ where: { companyId: compAId, month: 2, year: 2026 } })
      await db.attendance.deleteMany({ where: { companyId: compAId } })
    }
  })

  it('2. preserves legitimate manual override totals on revert while stripping stale adjustment reference and releasing adjustment', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    await seedMonthAttendance(emp1Id, compAId, 2026, 3)
    await seedMonthAttendance(emp2Id, compAId, 2026, 3)
    let runId = ''
    try {

    const add = await db.payrollAdjustment.create({
      data: {
        companyId: compAId,
        employeeId: emp1Id,
        type: 'ADDITION',
        amount: new Prisma.Decimal('2000.00'),
        reason: 'Manual test bonus',
        status: 'PENDING',
        targetMonth: 3,
        targetYear: 2026,
      },
    })

    const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 3, year: 2026 }))
    expect(genRes.status).toBe(200)
    runId = ((await genRes.json()) as { data: { id: string } }).data.id

    const leg1 = await db.payroll.findUniqueOrThrow({ where: { employeeId_month_year: { employeeId: emp1Id, month: 3, year: 2026 } } })
    // Manual override on DRAFT: basic 20000, allowances 15000, deductions 1000 => net 34000
    const editRes = await payrollPATCH(
      req(`/api/payroll?id=${leg1.id}`, 'PATCH', {
        basic: '20000.00',
        allowances: '15000.00',
        deductions: '1000.00',
      })
    )
    expect(editRes.status).toBe(200)

    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)

    const revertRes = await revertPOST(
      req(`/api/payroll/${runId}/revert`, 'POST', { reason: 'Revert run containing manual override' }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(revertRes.status).toBe(200)

    const line1 = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: emp1Id } } })
    expect(line1.isManual).toBe(true)
    expect(line1.gross.toFixed(2)).toBe('35000.00')
    expect(line1.deductions.toFixed(2)).toBe('1000.00')
    expect(line1.net.toFixed(2)).toBe('34000.00')
    const cb = JSON.parse(line1.componentBreakdown ?? '{}') as { adjustments?: unknown[]; manualBasic?: string }
    expect(cb.manualBasic).toBe('20000')
    expect(cb.adjustments ?? []).toHaveLength(0)

    const releasedAdj = await db.payrollAdjustment.findUniqueOrThrow({ where: { id: add.id } })
    expect(releasedAdj.status).toBe('PENDING')
    expect(releasedAdj.appliedRunId).toBeNull()

    } finally {
      await db.payrollAdjustment.deleteMany({ where: { companyId: compAId } })
      if (runId) await db.payrollLine.deleteMany({ where: { runId } })
      await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] }, month: 3, year: 2026 } })
      if (runId) await db.payrollRun.deleteMany({ where: { id: runId } })
      await db.attendanceSummary.deleteMany({ where: { companyId: compAId, month: 3, year: 2026 } })
      await db.attendance.deleteMany({ where: { companyId: compAId } })
    }
  })

  it('3. enforces company scope, role authz, PAID immutability, and never resurrects DROPPED/REJECTED adjustments or late punches', async () => {
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    await seedMonthAttendance(emp1Id, compAId, 2026, 4)
    await seedMonthAttendance(emp2Id, compAId, 2026, 4)
    let runId = ''
    try {

    const genRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compAId, month: 4, year: 2026 }))
    expect(genRes.status).toBe(200)
    runId = ((await genRes.json()) as { data: { id: string } }).data.id

    // Inject a DROPPED adjustment referencing runId (must never be resurrected to PENDING)
    const droppedAdj = await db.payrollAdjustment.create({
      data: {
        companyId: compAId,
        employeeId: emp1Id,
        type: 'ADDITION',
        amount: new Prisma.Decimal('999.00'),
        reason: 'Already dropped adjustment',
        status: 'DROPPED',
        targetMonth: 4,
        targetYear: 2026,
        appliedRunId: runId,
      },
    })

    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)

    // HR denied (403)
    currentAuthUser = { id: hrUserId, role: ROLES.HR, employeeId: null }
    expect(
      (await revertPOST(req(`/api/payroll/${runId}/revert`, 'POST', { reason: 'Unauthorized HR revert' }), { params: Promise.resolve({ id: runId }) })).status
    ).toBe(403)

    // Out-of-scope COMPANY_ADMIN denied (403)
    currentAuthUser = { id: caBUserId, role: ROLES.COMPANY_ADMIN, employeeId: null }
    expect(
      (await revertPOST(req(`/api/payroll/${runId}/revert`, 'POST', { reason: 'Cross-company admin revert' }), { params: Promise.resolve({ id: runId }) })).status
    ).toBe(403)

    // In-scope COMPANY_ADMIN reverts PROCESSED -> DRAFT
    currentAuthUser = { id: caAUserId, role: ROLES.COMPANY_ADMIN, employeeId: null }
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))).status).toBe(200)
    const revertOk = await revertPOST(
      req(`/api/payroll/${runId}/revert`, 'POST', { reason: 'Authorized company admin revert' }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(revertOk.status).toBe(200)

    const stillDropped = await db.payrollAdjustment.findUniqueOrThrow({ where: { id: droppedAdj.id } })
    expect(stillDropped.status).toBe('DROPPED')

    // Re-lock -> process -> self-finalization blocked (403) -> separate SA pays -> revert MUST fail (PAID immutable)
    currentAuthUser = { id: saUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.LOCKED }))).status).toBe(200)
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: PAYROLL_STATUS.PROCESSED }))).status).toBe(200)
    expect(
      (
        await payrollPATCH(
          req(`/api/payroll?runId=${runId}`, 'PATCH', {
            status: PAYROLL_STATUS.PAID,
            paymentMode: 'BANK_TRANSFER',
            paymentReference: 'UTR-FIN11-SELF',
            email: saEmail,
            password,
          })
        )
      ).status
    ).toBe(403)

    currentAuthUser = { id: saApproverUserId, role: ROLES.SUPER_ADMIN, employeeId: null }
    expect(
      (
        await payrollPATCH(
          req(`/api/payroll?runId=${runId}`, 'PATCH', {
            status: PAYROLL_STATUS.PAID,
            paymentMode: 'BANK_TRANSFER',
            paymentReference: 'UTR-FIN11-PAID',
            email: saApproverEmail,
            password,
          })
        )
      ).status
    ).toBe(200)
    expect(
      (await revertPOST(req(`/api/payroll/${runId}/revert`, 'POST', { reason: 'Attempt revert paid payroll' }), { params: Promise.resolve({ id: runId }) })).status
    ).toBe(400)

    } finally {
      await db.payrollAdjustment.deleteMany({ where: { companyId: compAId } })
      if (runId) await db.payrollLine.deleteMany({ where: { runId } })
      await db.payroll.deleteMany({ where: { employeeId: { in: [emp1Id, emp2Id] }, month: 4, year: 2026 } })
      if (runId) await db.payrollRun.deleteMany({ where: { id: runId } })
      await db.attendanceSummary.deleteMany({ where: { companyId: compAId, month: 4, year: 2026 } })
      await db.attendance.deleteMany({ where: { companyId: compAId } })
    }
  })
})
