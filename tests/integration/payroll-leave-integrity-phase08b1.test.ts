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
import { POST as payrollPOST, PATCH as payrollPATCH } from '@/app/api/payroll/route'
import { POST as settlementCreatePOST } from '@/app/api/payroll/settlement/route'
import { POST as settlementComputePOST } from '@/app/api/payroll/settlement/[id]/compute-salary/route'

const BASE = 'http://localhost:3001'

function jsonReq(url: string, method: string, body: unknown): Request {
  return new Request(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function fillAttendanceForMonth(
  employeeId: string,
  companyId: string,
  year: number,
  month: number,
  overrides: Record<string, { status: string; isLop: boolean }> = {}
) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const rows: Prisma.AttendanceCreateManyInput[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d, 0, 0, 0, 0))
    if (dt.getUTCDay() === 0) continue // Sunday week-off
    const key = dt.toISOString().slice(0, 10)
    const ov = overrides[key]
    rows.push({
      employeeId,
      companyId,
      date: dt,
      status: ov ? ov.status : 'PRESENT',
      isLop: ov ? ov.isLop : false,
      source: 'MANUAL',
    })
  }
  await db.attendance.createMany({ data: rows, skipDuplicates: true })
}

describe('Phase 08B.1 — Persisted Payroll & Leave Integrity Integration Tests (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compLqsId = `p08_lqs_${suffix}`
  const compLkeId = `p08_lke_${suffix}`
  const saUserId = `p08_sa_${suffix}`
  const empSharedUserId = `p08_shared_u_${suffix}`
  const empCrossUserId = `p08_cross_u_${suffix}`
  const empExitUserId = `p08_exit_u_${suffix}`
  const empInactiveUserId = `p08_inact_u_${suffix}`
  const empAmbigUserId = `p08_ambig_u_${suffix}`

  const empSharedId = `p08_shared_${suffix}`
  const empCrossId = `p08_cross_${suffix}`
  const empExitId = `p08_exit_${suffix}`
  const empInactiveId = `p08_inact_${suffix}`
  const empAmbigId = `p08_ambig_${suffix}`

  const ltLqsUnpaidId = `p08_lt_lqs_u_${suffix}`
  const ltLkeUnpaidId = `p08_lt_lke_u_${suffix}`

  let runLqsJan2026 = ''

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe('SELECT current_database() AS db')) as Array<{ db: string }>
    if (rows[0]?.db !== 'unihr_test') {
      throw new Error(`Refusing integration test against non-test DB: ${rows[0]?.db}`)
    }

    const pwd = hashPassword('TestPass@123')
    await db.company.createMany({
      data: [
        { id: compLqsId, name: `P08 LQS ${suffix}`, code: `PLQ${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
        { id: compLkeId, name: `P08 LKE ${suffix}`, code: `PLK${suffix}`, type: 'NORMAL', timezone: 'Asia/Kolkata', weeklyOffDays: [0] },
      ],
    })
    await db.companyPayRule.createMany({
      data: [
        { companyId: compLqsId, workingDaysBasis: 'CALENDAR', payrollCutoffDay: 25, timezone: 'Asia/Kolkata' },
        { companyId: compLkeId, workingDaysBasis: 'CALENDAR', payrollCutoffDay: 25, timezone: 'Asia/Kolkata' },
      ],
    })
    await db.user.createMany({
      data: [
        { id: saUserId, email: `p08_sa_${suffix}@unihr.test`, name: 'P08 SA', passwordHash: pwd, role: 'SUPER_ADMIN', isActive: true },
        { id: empSharedUserId, email: `p08_sh_${suffix}@unihr.test`, name: 'Shared Emp', passwordHash: pwd, role: 'EMPLOYEE', isActive: true },
        { id: empCrossUserId, email: `p08_cr_${suffix}@unihr.test`, name: 'Cross Emp', passwordHash: pwd, role: 'EMPLOYEE', isActive: true },
        { id: empExitUserId, email: `p08_ex_${suffix}@unihr.test`, name: 'Exit Emp', passwordHash: pwd, role: 'EMPLOYEE', isActive: true },
        { id: empInactiveUserId, email: `p08_in_${suffix}@unihr.test`, name: 'Inactive Emp', passwordHash: pwd, role: 'EMPLOYEE', isActive: false },
        { id: empAmbigUserId, email: `p08_am_${suffix}@unihr.test`, name: 'Ambig Emp', passwordHash: pwd, role: 'EMPLOYEE', isActive: true },
      ],
    })
    await db.employee.createMany({
      data: [
        {
          id: empSharedId,
          userId: empSharedUserId,
          employeeCode: `P08-SH-${suffix}`,
          baseSalary: new Prisma.Decimal('30000.00'),
          joinedAt: new Date('2023-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empCrossId,
          userId: empCrossUserId,
          employeeCode: `P08-CR-${suffix}`,
          baseSalary: new Prisma.Decimal('30000.00'),
          joinedAt: new Date('2023-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empExitId,
          userId: empExitUserId,
          employeeCode: `P08-EX-${suffix}`,
          baseSalary: new Prisma.Decimal('31000.00'),
          joinedAt: new Date('2023-01-01T00:00:00.000Z'),
          exitDate: new Date('2026-01-20T00:00:00.000Z'),
          status: 'ACTIVE',
        },
        {
          id: empInactiveId,
          userId: empInactiveUserId,
          employeeCode: `P08-IN-${suffix}`,
          baseSalary: new Prisma.Decimal('30000.00'),
          joinedAt: new Date('2023-01-01T00:00:00.000Z'),
          exitDate: new Date('2025-11-15T00:00:00.000Z'),
          status: 'INACTIVE',
        },
        {
          id: empAmbigId,
          userId: empAmbigUserId,
          employeeCode: `P08-AM-${suffix}`,
          baseSalary: new Prisma.Decimal('30000.00'),
          joinedAt: new Date('2023-01-01T00:00:00.000Z'),
          status: 'ACTIVE',
        },
      ],
    })
    await db.employeeCompanyAssignment.createMany({
      data: [
        { employeeId: empSharedId, companyId: compLqsId, isPrimary: true },
        { employeeId: empSharedId, companyId: compLkeId, isPrimary: false },
        { employeeId: empCrossId, companyId: compLqsId, isPrimary: true },
        { employeeId: empExitId, companyId: compLqsId, isPrimary: true },
        { employeeId: empInactiveId, companyId: compLqsId, isPrimary: true },
        { employeeId: empAmbigId, companyId: compLqsId, isPrimary: true },
      ],
    })
    await db.statutoryProfile.createMany({
      data: [empSharedId, empCrossId, empExitId, empInactiveId, empAmbigId].map((employeeId) => ({
        employeeId,
        pfApplicable: false,
        pfCeiling: false,
        esiApplicable: false,
        ptState: 'TN',
        tdsRegime: 'NEW',
      })),
    })
    await db.leaveType.createMany({
      data: [
        { id: ltLqsUnpaidId, companyId: compLqsId, name: 'LQS LOP', daysPerYear: 0, isUnpaid: true },
        { id: ltLkeUnpaidId, companyId: compLkeId, name: 'LKE LOP', daysPerYear: 0, isUnpaid: true },
      ],
    })

    // Seed attendance for full exception-free LOCKED -> PROCESSED verification
    await fillAttendanceForMonth(empSharedId, compLqsId, 2026, 1, {
      '2026-01-12': { status: 'ABSENT', isLop: true }, // overlaps LQS unpaid leave Jan 12-13
    })
    await fillAttendanceForMonth(empSharedId, compLkeId, 2026, 1) // no LKE leave, clean full month
    await fillAttendanceForMonth(empCrossId, compLqsId, 2026, 1)
    await fillAttendanceForMonth(empCrossId, compLqsId, 2026, 2)
    await fillAttendanceForMonth(empCrossId, compLqsId, 2025, 12)
    await fillAttendanceForMonth(empCrossId, compLqsId, 2024, 2)
    await fillAttendanceForMonth(empCrossId, compLqsId, 2024, 3)
    await fillAttendanceForMonth(empAmbigId, compLqsId, 2026, 1)
    await fillAttendanceForMonth(empExitId, compLqsId, 2026, 1, {
      '2026-01-19': { status: 'ABSENT', isLop: true }, // overlaps exit unpaid leave Jan 19-22
    })
    // Fill attendance Jan 21-31 for empExitId only up to exitDate (actually verify post-exit row is ignored!)
    await db.attendance.create({
      data: {
        employeeId: empExitId,
        companyId: compLqsId,
        date: new Date('2026-01-25T00:00:00.000Z'), // after exitDate Jan 20 -> must be ignored!
        status: 'PRESENT',
        isLop: false,
        checkIn: new Date('2026-01-25T03:30:00.000Z'),
        checkOut: new Date('2026-01-25T15:30:00.000Z'), // 12h (3h OT) -> must be ignored!
        source: 'MANUAL',
      },
    })

    // Leave requests
    await db.leaveRequest.createMany({
      data: [
        // Shared emp: LQS unpaid leave Jan 12-13 (overlaps ABSENT on Jan 12 -> total 2.00 LOP in LQS, 0.00 in LKE)
        {
          employeeId: empSharedId,
          leaveTypeId: ltLqsUnpaidId,
          startDate: new Date('2026-01-12T00:00:00.000Z'),
          endDate: new Date('2026-01-13T00:00:00.000Z'),
          deductibleDays: 2,
          reason: 'Synthetic LQS LOP',
          status: 'APPROVED',
        },
        // Cross emp: Jan 29 - Feb 2, 2026 (5 days -> Jan 3, Feb 2)
        {
          employeeId: empCrossId,
          leaveTypeId: ltLqsUnpaidId,
          startDate: new Date('2026-01-29T00:00:00.000Z'),
          endDate: new Date('2026-02-02T00:00:00.000Z'),
          deductibleDays: 5,
          reason: 'Cross-month LOP',
          status: 'APPROVED',
        },
        // Cross emp: Dec 30, 2025 - Jan 2, 2026 (4 days -> Dec 2, Jan 2)
        {
          employeeId: empCrossId,
          leaveTypeId: ltLqsUnpaidId,
          startDate: new Date('2025-12-30T00:00:00.000Z'),
          endDate: new Date('2026-01-02T00:00:00.000Z'),
          deductibleDays: 4,
          reason: 'Cross-year LOP',
          status: 'APPROVED',
        },
        // Cross emp: Leap-year Feb 27 - Mar 1, 2024 (4 days -> Feb 3, Mar 1)
        {
          employeeId: empCrossId,
          leaveTypeId: ltLqsUnpaidId,
          startDate: new Date('2024-02-27T00:00:00.000Z'),
          endDate: new Date('2024-03-01T00:00:00.000Z'),
          deductibleDays: 4,
          reason: 'Leap-year LOP',
          status: 'APPROVED',
        },
        // Exit emp: Jan 19 - Jan 22, 2026 (exit Jan 20 -> active Jan 19..20 = 2 days, post-exit 11 days => 13 total)
        {
          employeeId: empExitId,
          leaveTypeId: ltLqsUnpaidId,
          startDate: new Date('2026-01-19T00:00:00.000Z'),
          endDate: new Date('2026-01-22T00:00:00.000Z'),
          deductibleDays: 4,
          reason: 'Exit-cutoff LOP',
          status: 'APPROVED',
        },
        // Ambig emp: ambiguous cross-month fractional leave Jan 30 - Feb 2 (deductibleDays: 2.5 < 4 span) -> must skip with explicit reason
        {
          employeeId: empAmbigId,
          leaveTypeId: ltLqsUnpaidId,
          startDate: new Date('2026-01-30T00:00:00.000Z'),
          endDate: new Date('2026-02-02T00:00:00.000Z'),
          deductibleDays: 2.5,
          reason: 'Ambiguous fractional cross-month',
          status: 'APPROVED',
        },
      ],
    })

    currentAuthUser = { id: saUserId, role: 'SUPER_ADMIN', employeeId: null }
  })

  afterAll(async () => {
    const compIds = [compLqsId, compLkeId]
    const empIds = [empSharedId, empCrossId, empExitId, empInactiveId, empAmbigId]
    const userIds = [saUserId, empSharedUserId, empCrossUserId, empExitUserId, empInactiveUserId, empAmbigUserId]
    await db.fullAndFinalLineItem.deleteMany({ where: { case: { companyId: { in: compIds } } } })
    await db.fullAndFinalCase.deleteMany({ where: { companyId: { in: compIds } } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: { in: compIds } } } })
    await db.payroll.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.payrollRun.deleteMany({ where: { companyId: { in: compIds } } })
    await db.attendanceSummary.deleteMany({ where: { companyId: { in: compIds } } })
    await db.attendance.deleteMany({ where: { companyId: { in: compIds } } })
    await db.leaveRequest.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.leaveType.deleteMany({ where: { companyId: { in: compIds } } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: { in: empIds } } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: { in: compIds } } })
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } })
    await db.employee.deleteMany({ where: { id: { in: empIds } } })
    await db.user.deleteMany({ where: { id: { in: userIds } } })
    await db.companyPayRule.deleteMany({ where: { companyId: { in: compIds } } })
    await db.company.deleteMany({ where: { id: { in: compIds } } })
  })

  it('persists deduplicated, cross-month-clamped, and isolated LOP on DRAFT payroll runs + skips ambiguous fractional with reason', async () => {
    // Jan 2026 LQS
    const janRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: compLqsId, month: 1, year: 2026 }))
    const janJson = (await janRes.json()) as {
      ok: boolean
      data: { id: string; skipped: Array<{ employeeId: string; reason: string }> }
    }
    expect(janRes.status).toBe(200)
    expect(janJson.ok).toBe(true)
    runLqsJan2026 = janJson.data.id

    // Ambiguous cross-month fractional employee must NOT be silently dropped
    const ambigSkip = janJson.data.skipped.find((s) => s.employeeId === empAmbigId)
    expect(ambigSkip).toBeDefined()
    expect(ambigSkip?.reason).toContain('Ambiguous cross-period fractional unpaid leave')

    // Inactive employee exited in Nov 2025 must NOT receive a Jan 2026 line
    const inactiveLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: runLqsJan2026, employeeId: empInactiveId } },
    })
    expect(inactiveLine).toBeNull()

    // Shared employee in LQS: ABSENT Jan 12 + unpaid leave Jan 12..13 -> 2.00 LOP (NOT 3.00)
    const sharedLqsLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: runLqsJan2026, employeeId: empSharedId } },
    })
    expect(sharedLqsLine?.lopDays.toFixed(2)).toBe('2.00')
    expect(sharedLqsLine?.daysPaid.toFixed(2)).toBe('29.00')

    // Cross employee in Jan 2026: Jan 1..2 (from Dec 30-Jan 2) + Jan 29..31 (from Jan 29-Feb 2) = 5.00 LOP
    const crossJanLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: runLqsJan2026, employeeId: empCrossId } },
    })
    expect(crossJanLine?.lopDays.toFixed(2)).toBe('5.00')
    expect(crossJanLine?.daysPaid.toFixed(2)).toBe('26.00')

    // Exit employee in Jan 2026: Jan 19..20 (2.00) + post-exit Jan 21..31 (11.00) = 13.00 LOP, post-exit OT = 0
    const exitJanSummary = await db.attendanceSummary.findUnique({
      where: { employeeId_companyId_month_year: { employeeId: empExitId, companyId: compLqsId, month: 1, year: 2026 } },
    })
    expect(exitJanSummary?.lopDays.toFixed(2)).toBe('2.00')
    expect(exitJanSummary?.otHours.toFixed(2)).toBe('0.00')
    const exitJanLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: runLqsJan2026, employeeId: empExitId } },
    })
    expect(exitJanLine?.lopDays.toFixed(2)).toBe('13.00')
    expect(exitJanLine?.daysPaid.toFixed(2)).toBe('18.00')

    // LKE Jan 2026: shared employee must NOT inherit LQS unpaid leave -> 0.00 LOP
    const lkeRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: compLkeId, month: 1, year: 2026 }))
    const lkeJson = (await lkeRes.json()) as { ok: boolean; data: { id: string } }
    expect(lkeRes.status).toBe(200)
    const sharedLkeLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: lkeJson.data.id, employeeId: empSharedId } },
    })
    expect(sharedLkeLine?.lopDays.toFixed(2)).toBe('0.00')
    expect(sharedLkeLine?.daysPaid.toFixed(2)).toBe('31.00')

    // Feb 2026 LQS: cross employee gets 2.00 (Feb 1..2 from Jan 29-Feb 2)
    const febRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: compLqsId, month: 2, year: 2026 }))
    const febJson = (await febRes.json()) as { ok: boolean; data: { id: string } }
    expect(febRes.status).toBe(200)
    const crossFebLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: febJson.data.id, employeeId: empCrossId } },
    })
    expect(crossFebLine?.lopDays.toFixed(2)).toBe('2.00')
    expect(crossFebLine?.daysPaid.toFixed(2)).toBe('26.00')

    // Dec 2025 LQS: cross employee gets 2.00 (Dec 30..31 from Dec 30-Jan 2)
    const decRes = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: compLqsId, month: 12, year: 2025 }))
    const decJson = (await decRes.json()) as { ok: boolean; data: { id: string } }
    expect(decRes.status).toBe(200)
    const crossDecLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: decJson.data.id, employeeId: empCrossId } },
    })
    expect(crossDecLine?.lopDays.toFixed(2)).toBe('2.00')
    expect(crossDecLine?.daysPaid.toFixed(2)).toBe('29.00')

    // Leap-year Feb 2024 & Mar 2024 LQS: Feb=3.00 (Feb 27, 28, 29), Mar=1.00 (Mar 1)
    const feb24Res = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: compLqsId, month: 2, year: 2024 }))
    const feb24Json = (await feb24Res.json()) as { ok: boolean; data: { id: string } }
    expect(feb24Res.status).toBe(200)
    const crossFeb24 = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: feb24Json.data.id, employeeId: empCrossId } },
    })
    expect(crossFeb24?.lopDays.toFixed(2)).toBe('3.00')
    expect(crossFeb24?.daysPaid.toFixed(2)).toBe('26.00')

    const mar24Res = await payrollPOST(jsonReq('/api/payroll', 'POST', { companyId: compLqsId, month: 3, year: 2024 }))
    const mar24Json = (await mar24Res.json()) as { ok: boolean; data: { id: string } }
    expect(mar24Res.status).toBe(200)
    const crossMar24 = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: mar24Json.data.id, employeeId: empCrossId } },
    })
    expect(crossMar24?.lopDays.toFixed(2)).toBe('1.00')
    expect(crossMar24?.daysPaid.toFixed(2)).toBe('30.00')
  })

  it('LOCKED -> PROCESSED recompute preserves identical deduplicated and cross-month LOP values', async () => {
    const lockRes = await payrollPATCH(jsonReq(`/api/payroll?runId=${runLqsJan2026}`, 'PATCH', { status: 'LOCKED' }))
    expect(lockRes.status).toBe(200)

    const procRes = await payrollPATCH(jsonReq(`/api/payroll?runId=${runLqsJan2026}`, 'PATCH', { status: 'PROCESSED' }))
    expect(procRes.status).toBe(200)

    const sharedLqsLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: runLqsJan2026, employeeId: empSharedId } },
    })
    const crossJanLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: runLqsJan2026, employeeId: empCrossId } },
    })
    const exitJanLine = await db.payrollLine.findUnique({
      where: { runId_employeeId: { runId: runLqsJan2026, employeeId: empExitId } },
    })
    expect(sharedLqsLine?.lopDays.toFixed(2)).toBe('2.00')
    expect(crossJanLine?.lopDays.toFixed(2)).toBe('5.00')
    expect(exitJanLine?.lopDays.toFixed(2)).toBe('13.00')
  })

  it('Full & Final settlement compute-salary matches exit-cutoff and deduplicated LOP', async () => {
    const createRes = await settlementCreatePOST(
      jsonReq('/api/payroll/settlement', 'POST', {
        companyId: compLqsId,
        employeeId: empExitId,
        exitDate: '2026-01-20',
      })
    )
    const createJson = (await createRes.json()) as { ok: boolean; data: { id: string } }
    expect(createRes.status).toBe(201)

    const computeRes = await settlementComputePOST(
      jsonReq(`/api/payroll/settlement/${createJson.data.id}/compute-salary`, 'POST', {}),
      { params: Promise.resolve({ id: createJson.data.id }) }
    )
    const computeJson = (await computeRes.json()) as { ok: boolean; data: { lopDays: string; daysPaid: string } }
    expect(computeRes.status).toBe(200)
    expect(computeJson.data.lopDays).toBe('13')
    expect(computeJson.data.daysPaid).toBe('18')
  })
})
