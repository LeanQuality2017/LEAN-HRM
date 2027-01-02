import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const testUrl = process.env.TEST_DATABASE_URL?.trim()
if (!testUrl) {
  throw new Error('TEST_DATABASE_URL environment variable is required for integration tests')
}
process.env.DATABASE_URL = testUrl
process.env.ENABLE_DEMO_MODULES = 'true'

let currentAuthUser = { id: '', role: 'SUPER_ADMIN', employeeId: null as string | null, name: 'F08 SA' }
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: currentAuthUser })),
}))

import { db } from '@/lib/db'
import { loadBatchPriorTdsByEmployee, loadTdsContext } from '@/lib/payroll/inputs'
import { calculateMonthlyTds, resolveFinancialYear } from '@/lib/payroll/tds'
import { POST as revertRunPOST } from '@/app/api/payroll/[id]/revert/route'

describe('OPT-04F FIN-08: Prior FY TDS eligibility & isolation (unihr_test)', () => {
  const suffix = `f08_${Date.now().toString().slice(-7)}`
  const compAId = `${suffix}_cA`
  const compBId = `${suffix}_cB`
  const saUserId = `${suffix}_sa`
  const empUserId = `${suffix}_eu`
  const empId = `${suffix}_e1`

  const runIds: string[] = []
  const lineIds: string[] = []
  let revertRunId = ''

  async function seedRunAndLine(opts: {
    companyId: string
    month: number
    year: number
    status: string
    tds: string
  }) {
    const id = `${suffix}_${opts.companyId === compAId ? 'a' : 'b'}_${opts.year}_${opts.month}`
    await db.payrollRun.create({
      data: {
        id,
        companyId: opts.companyId,
        month: opts.month,
        year: opts.year,
        status: opts.status,
        paidAt: opts.status === 'PAID' ? new Date(Date.UTC(opts.year, opts.month - 1, 28)) : null,
      },
    })
    runIds.push(id)

    const lineId = `${id}_l`
    await db.payrollLine.create({
      data: {
        id: lineId,
        runId: id,
        employeeId: empId,
        gross: new Prisma.Decimal('150000.00'),
        deductions: new Prisma.Decimal(opts.tds),
        statutory: new Prisma.Decimal(opts.tds),
        tds: new Prisma.Decimal(opts.tds),
        net: new Prisma.Decimal('150000.00').sub(new Prisma.Decimal(opts.tds)),
        daysPaid: new Prisma.Decimal('30.00'),
        lopDays: new Prisma.Decimal('0.00'),
      },
    })
    lineIds.push(lineId)
    return { runId: id, lineId }
  }

  beforeAll(async () => {
    const dbInfo = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(dbInfo[0]?.db).toBe('unihr_test')
    expect(dbInfo[0]?.usr).toBe('unihr_tester')

    await db.company.createMany({
      data: [
        { id: compAId, code: `F8A${suffix.slice(-4)}`, name: 'FIN08 Alpha Ltd', type: 'NORMAL', timezone: 'Asia/Kolkata' },
        { id: compBId, code: `F8B${suffix.slice(-4)}`, name: 'FIN08 Beta Ltd', type: 'NORMAL', timezone: 'Asia/Kolkata' },
      ],
    })

    await db.user.createMany({
      data: [
        { id: saUserId, email: `${suffix}_sa@example.invalid`, name: 'FIN08 Owner', role: 'SUPER_ADMIN', passwordHash: 'x', isActive: true },
        { id: empUserId, email: `${suffix}_emp@example.invalid`, name: 'FIN08 Shared Staff', role: 'EMPLOYEE', passwordHash: 'x', isActive: true },
      ],
    })

    await db.employee.create({
      data: {
        id: empId,
        userId: empUserId,
        employeeCode: `F8E${suffix.slice(-4)}`,
        designation: 'Principal Engineer',
        status: 'ACTIVE',
        joinedAt: new Date('2024-01-01T00:00:00.000Z'),
      },
    })

    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empId, companyId: compAId, isPrimary: true, isActive: true },
        { employeeId: empId, companyId: compBId, isPrimary: false, isActive: true },
      ],
    })

    // Previous FY (FY 2025-26): March 2026 PAID -> MUST BE EXCLUDED from FY 2026-27
    await seedRunAndLine({ companyId: compAId, month: 3, year: 2026, status: 'PAID', tds: '9000.00' })

    // FY 2026-27 in Company A:
    await seedRunAndLine({ companyId: compAId, month: 4, year: 2026, status: 'PAID', tds: '1000.15' }) // INCLUDE
    await seedRunAndLine({ companyId: compAId, month: 5, year: 2026, status: 'DRAFT', tds: '2000.25' }) // EXCLUDE
    await seedRunAndLine({ companyId: compAId, month: 6, year: 2026, status: 'LOCKED', tds: '3000.35' }) // EXCLUDE
    await seedRunAndLine({ companyId: compAId, month: 7, year: 2026, status: 'PROCESSED', tds: '4000.45' }) // EXCLUDE (revertible; pending CA)
    const revSeed = await seedRunAndLine({ companyId: compAId, month: 8, year: 2026, status: 'LOCKED', tds: '5000.55' })
    revertRunId = revSeed.runId
    await seedRunAndLine({ companyId: compAId, month: 9, year: 2026, status: 'CANCELLED', tds: '6000.65' }) // EXCLUDE
    await seedRunAndLine({ companyId: compAId, month: 10, year: 2026, status: 'PAID', tds: '7000.25' }) // INCLUDE
    await seedRunAndLine({ companyId: compAId, month: 1, year: 2027, status: 'PAID', tds: '800.10' }) // INCLUDE for Feb 2027
    await seedRunAndLine({ companyId: compAId, month: 2, year: 2027, status: 'PAID', tds: '900.20' }) // Current when querying Feb 2027 -> EXCLUDE
    await seedRunAndLine({ companyId: compAId, month: 3, year: 2027, status: 'PAID', tds: '1100.30' }) // Future when querying Feb 2027 -> EXCLUDE
    await seedRunAndLine({ companyId: compAId, month: 4, year: 2027, status: 'PAID', tds: '1200.40' }) // Next FY -> EXCLUDE

    // Shared employee in Company B: PAID in April 2026 -> MUST NOT bleed into Company A
    await seedRunAndLine({ companyId: compBId, month: 4, year: 2026, status: 'PAID', tds: '5555.55' })
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: saUserId } })
    await db.payrollLine.deleteMany({ where: { id: { in: lineIds } } })
    await db.payrollRun.deleteMany({ where: { id: { in: runIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: [compAId, compBId] } } })
    await db.employee.deleteMany({ where: { id: empId } })
    await db.user.deleteMany({ where: { id: { in: [saUserId, empUserId] } } })
    await db.company.deleteMany({ where: { id: { in: [compAId, compBId] } } })
    await db.$disconnect()
  })

  it('includes ONLY PAID prior-FY lines in same company (excludes DRAFT, LOCKED, PROCESSED, CANCELLED, prev FY, current, future, other company)', async () => {
    // Querying Company A November 2026: only Apr 2026 (1000.15) + Oct 2026 (7000.25) = 8000.40
    const batchNov = await loadBatchPriorTdsByEmployee(db, {
      companyId: compAId,
      employeeIds: [empId],
      month: 11,
      year: 2026,
    })
    const singleNov = await loadTdsContext(db, {
      employeeId: empId,
      companyId: compAId,
      month: 11,
      year: 2026,
      declarations: null,
    })

    expect(batchNov.get(empId)?.toFixed(2)).toBe('8000.40')
    expect(singleNov.previousTdsDeducted.toFixed(2)).toBe('8000.40')

    // Querying Company B November 2026: only Apr 2026 Company B (5555.55)
    const batchB = await loadBatchPriorTdsByEmployee(db, {
      companyId: compBId,
      employeeIds: [empId],
      month: 11,
      year: 2026,
    })
    expect(batchB.get(empId)?.toFixed(2)).toBe('5555.55')
  })

  it('preserves April-March FY boundaries across calendar year rollover (Jan-Mar)', async () => {
    // April 2026: first month of FY 2026-27 -> must NOT include March 2026 PAID (9000.00)
    const aprCtx = await loadTdsContext(db, {
      employeeId: empId,
      companyId: compAId,
      month: 4,
      year: 2026,
      declarations: null,
    })
    expect(aprCtx.previousTdsDeducted.toFixed(2)).toBe('0.00')

    // February 2027: includes Apr 2026 (1000.15) + Oct 2026 (7000.25) + Jan 2027 (800.10) = 8800.50
    // Excludes Mar 2026 (prev FY), Feb 2027 (current), Mar 2027 (future), Apr 2027 (next FY)
    const febBatch = await loadBatchPriorTdsByEmployee(db, {
      companyId: compAId,
      employeeIds: [empId],
      month: 2,
      year: 2027,
    })
    const febCtx = await loadTdsContext(db, {
      employeeId: empId,
      companyId: compAId,
      month: 2,
      year: 2027,
      declarations: null,
    })
    expect(febBatch.get(empId)?.toFixed(2)).toBe('8800.50')
    expect(febCtx.previousTdsDeducted.toFixed(2)).toBe('8800.50')
  })

  it('excludes reverted payroll run (LOCKED -> DRAFT via POST /api/payroll/[id]/revert)', async () => {
    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null, name: 'FIN08 Owner' }
    const res = await revertRunPOST(
      new Request(`http://localhost:3001/api/payroll/${revertRunId}/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'FIN-08 verification revert to DRAFT' }),
      }),
      { params: Promise.resolve({ id: revertRunId }) }
    )
    expect(res.status).toBe(200)

    const revertedRun = await db.payrollRun.findUniqueOrThrow({ where: { id: revertRunId } })
    expect(revertedRun.status).toBe('DRAFT')

    const ctx = await loadTdsContext(db, {
      employeeId: empId,
      companyId: compAId,
      month: 11,
      year: 2026,
      declarations: null,
    })
    expect(ctx.previousTdsDeducted.toFixed(2)).toBe('8000.40')
  })

  it('downstream calculateMonthlyTds produces exact higher monthly deduction when ineligible DRAFT/LOCKED TDS is excluded', async () => {
    const ctx = await loadTdsContext(db, {
      employeeId: empId,
      companyId: compAId,
      month: 11,
      year: 2026,
      declarations: null,
    })
    // Remaining months in FY 2026-27 from Nov 2026 = 5 (Nov, Dec, Jan, Feb, Mar)
    const fy = resolveFinancialYear({ year: 2026, month: 11 })
    const cleanTds = calculateMonthlyTds({
      regime: 'NEW',
      grossAnnualSalary: new Prisma.Decimal('1800000.00'),
      financialYear: fy,
      currentMonth: 8,
      remainingMonthsInFY: 5,
      previousTdsDeducted: ctx.previousTdsDeducted, // 8000.40
    })
    const bloatedTds = calculateMonthlyTds({
      regime: 'NEW',
      grossAnnualSalary: new Prisma.Decimal('1800000.00'),
      financialYear: fy,
      currentMonth: 8,
      remainingMonthsInFY: 5,
      // If DRAFT+LOCKED+PROCESSED+REVERTED+CANCELLED had leaked (8000.40 + 2000.25 + 3000.35 + 4000.45 + 5000.55 + 6000.65)
      previousTdsDeducted: new Prisma.Decimal('28002.65'),
    })

    expect(cleanTds.remainingTaxLiability.sub(bloatedTds.remainingTaxLiability).toFixed(2)).toBe('20002.25')
    expect(cleanTds.monthlyTds.greaterThan(bloatedTds.monthlyTds)).toBe(true)
  })
})
