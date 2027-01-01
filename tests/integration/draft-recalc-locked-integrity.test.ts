import * as audit from '@/lib/audit'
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
import { POST as resolveExceptionPOST } from '@/app/api/payroll/[id]/exceptions/route'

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

describe('Phase 08B.3 Final Stabilization — Draft Recalculation & Locked Component Integrity (unihr_test)', () => {
  const suffix = Date.now().toString().slice(-6)
  const compId = `dr_comp_${suffix}`
  const adminUserId = `dr_adm_${suffix}`
  const empUserId = `dr_emp_u_${suffix}`
  const empId = `dr_emp_${suffix}`

  beforeAll(async () => {
    const rows = (await db.$queryRawUnsafe(
      'SELECT current_database() AS db, current_user AS usr'
    )) as Array<{ db: string; usr: string }>
    expect(rows[0].db).toBe('unihr_test')
    expect(rows[0].usr).toBe('unihr_tester')

    await db.company.create({
      data: {
        id: compId,
        name: `Draft Recalc Co ${suffix}`,
        code: `DRC${suffix}`,
        timezone: 'Asia/Kolkata',
        weeklyOffDays: [0],
      },
    })

    await db.companyPayRule.create({
      data: {
        companyId: compId,
        workingDaysBasis: 'FIXED_30',
        lopDeductionMode: 'BASIC',
        otMultiplier: new Prisma.Decimal('0.00'),
        timezone: 'Asia/Kolkata',
      },
    })

    await db.user.createMany({
      data: [
        {
          id: adminUserId,
          email: `dr_adm_${suffix}@unihr.test`,
          passwordHash: hashPassword('TestPass123!'),
          name: 'DR Admin',
          role: 'SUPER_ADMIN',
          isActive: true,
        },
        {
          id: empUserId,
          email: `dr_emp_${suffix}@unihr.test`,
          passwordHash: 'dummy',
          name: 'DR Emp',
          role: 'EMPLOYEE',
          isActive: true,
        },
      ],
    })

    await db.employee.create({
      data: {
        id: empId,
        userId: empUserId,
        employeeCode: `DRE_${suffix}`,
        status: 'ACTIVE',
        joinedAt: new Date('2025-01-01T00:00:00.000Z'),
        baseSalary: new Prisma.Decimal('30000.00'),
        assignments: { create: { companyId: compId, isPrimary: true } },
        statutoryProfile: {
          create: {
            tdsRegime: 'NEW',
            pfApplicable: false,
            esiApplicable: false,
            ptState: '',
          },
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

    currentAuthUser = { id: adminUserId, role: 'SUPER_ADMIN', employeeId: null }
  })

  afterAll(async () => {
    await db.auditLog.deleteMany({ where: { userId: adminUserId } })
    await db.payrollAdjustment.deleteMany({ where: { companyId: compId } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compId } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
    await db.payrollLine.deleteMany({ where: { run: { companyId: compId } } })
    await db.payroll.deleteMany({ where: { employeeId: empId } })
    await db.payrollRun.deleteMany({ where: { companyId: compId } })
    await db.salaryComponent.deleteMany({ where: { structure: { employeeId: empId } } })
    await db.salaryStructure.deleteMany({ where: { employeeId: empId } })
    await db.statutoryProfile.deleteMany({ where: { employeeId: empId } })
    await db.employeeCompanyAssignment.deleteMany({ where: { companyId: compId } })
    await db.employee.deleteMany({ where: { id: empId } })
    await db.user.deleteMany({ where: { id: { in: [adminUserId, empUserId] } } })
    await db.companyPayRule.deleteMany({ where: { companyId: compId } })
    await db.company.deleteMany({ where: { id: compId } })
  })

  it('recalculates DRAFT PayrollLine, AttendanceSummary, run totals, and legacy row for MARK_LOP, REGULARIZE_HALF_DAY, and REGULARIZE while preserving adjustments', async () => {
    // April 2026: skip day 8 (Wednesday)
    await seedMonthAttendance(empId, compId, 2026, 4, [8])

    // Create a pending approved manual adjustment targeting April 2026 (+1500.25)
    const adj = await db.payrollAdjustment.create({
      data: {
        companyId: compId,
        employeeId: empId,
        type: 'ADDITION',
        amount: new Prisma.Decimal('1500.25'),
        reason: 'Approved incentive',
        status: 'PENDING',
        targetMonth: 4,
        targetYear: 2026,
      },
    })

    const createRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compId, month: 4, year: 2026 }))
    expect(createRes.status).toBe(200)
    const runId = (await createRes.json()).data.id as string

    const auditCountBefore = await db.auditLog.count({ where: { userId: adminUserId } })

    // 1. MARK_LOP on 2026-04-08 (FIXED_30 + BASIC 18000 => 600.00 deduction => gross 29400 + adj 1500.25 = 30900.25)
    const lopRes = await resolveExceptionPOST(
      req(`/api/payroll/${runId}/exceptions`, 'POST', {
        employeeId: empId,
        date: '2026-04-08',
        action: 'MARK_LOP',
        reason: 'Unplanned absence',
      }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(lopRes.status).toBe(200)
    expect((await lopRes.json()).recalculated).toBe(true)

    let line = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: empId } } })
    let summary = await db.attendanceSummary.findUniqueOrThrow({
      where: { employeeId_companyId_month_year: { employeeId: empId, companyId: compId, month: 4, year: 2026 } },
    })
    let run = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    let legacy = await db.payroll.findUniqueOrThrow({ where: { employeeId_month_year: { employeeId: empId, month: 4, year: 2026 } } })
    expect(summary.lopDays.toFixed(2)).toBe('1.00')
    expect(line.lopDays.toFixed(2)).toBe('1.00')
    expect(line.gross.toFixed(2)).toBe('30900.25')
    expect(line.net.toFixed(2)).toBe('30900.25')
    expect(run.totalGross.toFixed(2)).toBe('30900.25')
    expect(legacy.basic.toFixed(2)).toBe('17400.00')
    expect(legacy.allowances.toFixed(2)).toBe('13500.25')

    const parsedLop = JSON.parse(line.componentBreakdown ?? '{}') as {
      earnings: Array<{ name: string; amount: string }>
      adjustments: Array<{ id: string; amount: string }>
    }
    expect(parsedLop.adjustments).toHaveLength(1)
    expect(parsedLop.adjustments[0].id).toBe(adj.id)
    expect(parsedLop.earnings.find((e) => e.name === 'BASIC')?.amount).toBe('17400')
    expect(parsedLop.earnings.find((e) => e.name === 'HRA')?.amount).toBe('7200')
    expect(parsedLop.earnings.find((e) => e.name === 'SPECIAL_ALLOWANCE')?.amount).toBe('4800')

    // 2. REGULARIZE_HALF_DAY on 2026-04-08 (0.5 LOP => 300.00 deduction => gross 29700 + adj 1500.25 = 31200.25)
    const halfRes = await resolveExceptionPOST(
      req(`/api/payroll/${runId}/exceptions`, 'POST', {
        employeeId: empId,
        date: '2026-04-08',
        action: 'REGULARIZE_HALF_DAY',
        reason: 'Half day worked',
      }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(halfRes.status).toBe(200)
    line = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: empId } } })
    summary = await db.attendanceSummary.findUniqueOrThrow({
      where: { employeeId_companyId_month_year: { employeeId: empId, companyId: compId, month: 4, year: 2026 } },
    })
    run = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    expect(summary.lopDays.toFixed(2)).toBe('0.50')
    expect(line.lopDays.toFixed(2)).toBe('0.50')
    expect(line.gross.toFixed(2)).toBe('31200.25')
    expect(run.totalGross.toFixed(2)).toBe('31200.25')

    // 3. REGULARIZE on 2026-04-08 (0 LOP => gross 30000 + adj 1500.25 = 31500.25)
    const regRes = await resolveExceptionPOST(
      req(`/api/payroll/${runId}/exceptions`, 'POST', {
        employeeId: empId,
        date: '2026-04-08',
        action: 'REGULARIZE',
        reason: 'Full day worked',
      }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(regRes.status).toBe(200)
    line = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: empId } } })
    summary = await db.attendanceSummary.findUniqueOrThrow({
      where: { employeeId_companyId_month_year: { employeeId: empId, companyId: compId, month: 4, year: 2026 } },
    })
    run = await db.payrollRun.findUniqueOrThrow({ where: { id: runId } })
    legacy = await db.payroll.findUniqueOrThrow({ where: { employeeId_month_year: { employeeId: empId, month: 4, year: 2026 } } })
    expect(summary.lopDays.toFixed(2)).toBe('0.00')
    expect(line.lopDays.toFixed(2)).toBe('0.00')
    expect(line.gross.toFixed(2)).toBe('31500.25')
    expect(run.totalGross.toFixed(2)).toBe('31500.25')
    expect(legacy.basic.toFixed(2)).toBe('18000.00')
    expect(legacy.allowances.toFixed(2)).toBe('13500.25')

    // Audit records preserved and appended
    const auditCountAfter = await db.auditLog.count({ where: { userId: adminUserId } })
    expect(auditCountAfter).toBe(auditCountBefore + 3)

    // Adjustment still applied once (no duplicate!)
    const adjRows = await db.payrollAdjustment.findMany({ where: { appliedRunId: runId } })
    expect(adjRows).toHaveLength(1)
    expect(adjRows[0].id).toBe(adj.id)

    // DRAFT -> LOCKED -> PROCESSED succeeds cleanly with preserved adjustment
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'PROCESSED' }))).status).toBe(200)

    const finalLine = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: empId } } })
    expect(finalLine.gross.toFixed(2)).toBe('31500.25')
    expect(finalLine.net.toFixed(2)).toBe('31500.25')

    await db.payrollAdjustment.deleteMany({ where: { companyId: compId } })
    await db.payrollLine.deleteMany({ where: { runId } })
    await db.payroll.deleteMany({ where: { employeeId: empId, month: 4, year: 2026 } })
    await db.payrollRun.delete({ where: { id: runId } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compId, month: 4, year: 2026 } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
  })

  it('rolls back attendance write when DRAFT recalculation fails and leaves LOCKED payroll untouched on exception resolve', async () => {
    await seedMonthAttendance(empId, compId, 2026, 5, [6])

    const createRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compId, month: 5, year: 2026 }))
    expect(createRes.status).toBe(200)
    const runId = (await createRes.json()).data.id as string

    // Break TDS regime to force PayrollCalculationError during DRAFT recalculation
    await db.statutoryProfile.update({ where: { employeeId: empId }, data: { tdsRegime: '' } })
    try {
      const failRes = await resolveExceptionPOST(
        req(`/api/payroll/${runId}/exceptions`, 'POST', {
          employeeId: empId,
          date: '2026-05-06',
          action: 'MARK_LOP',
          reason: 'Should roll back',
        }),
        { params: Promise.resolve({ id: runId }) }
      )
      expect(failRes.status).toBe(400)

      // Attendance upsert MUST have rolled back
      const rolledBackAtt = await db.attendance.findUnique({
        where: {
          employeeId_companyId_date: {
            employeeId: empId,
            companyId: compId,
            date: new Date('2026-05-06T00:00:00.000Z'),
          },
        },
      })
      expect(rolledBackAtt).toBeNull()
    } finally {
      await db.statutoryProfile.update({ where: { employeeId: empId }, data: { tdsRegime: 'NEW' } })
    }

    // Lock the run, then resolve exception -> MUST NOT mutate LOCKED PayrollLine
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)
    const lineBefore = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: empId } } })

    const lockedExRes = await resolveExceptionPOST(
      req(`/api/payroll/${runId}/exceptions`, 'POST', {
        employeeId: empId,
        date: '2026-05-06',
        action: 'MARK_LOP',
        reason: 'Post-lock resolve',
      }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(lockedExRes.status).toBe(200)
    expect((await lockedExRes.json()).recalculated).toBe(false)
    const logs = await db.auditLog.findMany({ where: {
      userId: adminUserId, action: 'PAYROLL_EXCEPTION_RESOLVE', companyId: compId, entityId: runId,
    } })
    expect(logs).toHaveLength(1)
    expect(JSON.parse(logs[0].meta!)).toMatchObject({
      employeeId: empId, before: null, after: { status: 'ABSENT', isLop: true },
    })
    expect(logs[0].meta).not.toMatch(/Post-lock resolve|salary|amount/i)

    // May 6 was missing. May 7 has a real PRESENT row, so verify both update and rollback.
    const edit = () => resolveExceptionPOST(
      req('/api/payroll/' + runId + '/exceptions', 'POST', {
        employeeId: empId, date: '2026-05-07', action: 'REGULARIZE_HALF_DAY', reason: 'Sensitive text',
      }), { params: Promise.resolve({ id: runId }) }
    )
    const spy = vi.spyOn(audit, 'logAudit').mockRejectedValueOnce(new Error('FIN38_INJECTED_ROLLBACK'))
    try {
      expect((await edit()).status).toBe(500)
    } finally {
      spy.mockRestore()
    }
    const original = await db.attendance.findFirstOrThrow({ where: {
      companyId: compId, employeeId: empId, date: new Date('2026-05-07T00:00:00Z'),
    } })
    expect(original.status).toBe('PRESENT')
    expect((await edit()).status).toBe(200)
    const updated = await db.auditLog.findMany({ where: {
      companyId: compId, entityId: runId, action: 'PAYROLL_EXCEPTION_RESOLVE',
    } })
    expect(updated).toHaveLength(2)
    const delta = updated.map(row => JSON.parse(row.meta!)).find(row => row.dateKey === '2026-05-07')
    expect(delta).toMatchObject({
      before: { status: 'PRESENT', isLop: false }, after: { status: 'HALF_DAY', isLop: false },
    })

    const lineAfter = await db.payrollLine.findUniqueOrThrow({ where: { runId_employeeId: { runId, employeeId: empId } } })
    expect(lineAfter.gross.toFixed(2)).toBe(lineBefore.gross.toFixed(2))
    expect(lineAfter.lopDays.toFixed(2)).toBe(lineBefore.lopDays.toFixed(2))

    // Processing now MUST fail with 409 because LOCKED snapshot drifted from new LOP attendance
    const procRes = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'PROCESSED' }))
    expect(procRes.status).toBe(409)

    await db.payrollLine.deleteMany({ where: { runId } })
    await db.payroll.deleteMany({ where: { employeeId: empId, month: 5, year: 2026 } })
    await db.payrollRun.delete({ where: { id: runId } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compId, month: 5, year: 2026 } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
  })

  it('blocks DRAFT -> LOCKED on stale draft and blocks LOCKED -> PROCESSED on Basic-vs-HRA reallocation with identical totals', async () => {
    await seedMonthAttendance(empId, compId, 2026, 6)

    const createRes = await payrollPOST(req('/api/payroll', 'POST', { companyId: compId, month: 6, year: 2026 }))
    expect(createRes.status).toBe(200)
    const runId = (await createRes.json()).data.id as string

    // Mutate attendance out-of-band while DRAFT -> DRAFT -> LOCKED must block with 409
    const attDate = new Date('2026-06-10T00:00:00.000Z')
    await db.attendance.update({
      where: { employeeId_companyId_date: { employeeId: empId, companyId: compId, date: attDate } },
      data: { status: 'ABSENT', isLop: true },
    })
    const staleLockRes = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'LOCKED' }))
    expect(staleLockRes.status).toBe(409)
    expect(((await staleLockRes.json()) as { error: string }).error).toMatch(/out of sync/i)

    // Recalculate via exception resolution (REGULARIZE back to PRESENT) -> DRAFT -> LOCKED succeeds
    const syncRes = await resolveExceptionPOST(
      req(`/api/payroll/${runId}/exceptions`, 'POST', {
        employeeId: empId,
        date: '2026-06-10',
        action: 'REGULARIZE',
        reason: 'Re-sync draft',
      }),
      { params: Promise.resolve({ id: runId }) }
    )
    expect(syncRes.status).toBe(200)
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'LOCKED' }))).status).toBe(200)

    // Reallocate BASIC 18000 -> 15000 and HRA 7200 -> 10200 (IDENTICAL gross 30000, deductions 0, net 30000!)
    const struct = await db.salaryStructure.findFirstOrThrow({ where: { employeeId: empId } })
    await db.salaryComponent.updateMany({
      where: { structureId: struct.id, name: 'BASIC' },
      data: { amount: new Prisma.Decimal('15000.00') },
    })
    await db.salaryComponent.updateMany({
      where: { structureId: struct.id, name: 'HRA' },
      data: { amount: new Prisma.Decimal('10200.00') },
    })

    const driftRes = await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'PROCESSED' }))
    expect(driftRes.status).toBe(409)
    const driftJson = (await driftRes.json()) as {
      error: string
      drift: Array<{ employeeId: string; fields: string[] }>
    }
    expect(driftJson.error).toMatch(/Locked payroll inputs changed after locking/i)
    expect(driftJson.drift[0].fields).toContain('componentBreakdown.earnings.BASIC')
    expect(driftJson.drift[0].fields).toContain('componentBreakdown.earnings.HRA')

    // Restore original BASIC/HRA -> PROCESSED succeeds
    await db.salaryComponent.updateMany({
      where: { structureId: struct.id, name: 'BASIC' },
      data: { amount: new Prisma.Decimal('18000.00') },
    })
    await db.salaryComponent.updateMany({
      where: { structureId: struct.id, name: 'HRA' },
      data: { amount: new Prisma.Decimal('7200.00') },
    })
    expect((await payrollPATCH(req(`/api/payroll?runId=${runId}`, 'PATCH', { status: 'PROCESSED' }))).status).toBe(200)

    await db.payrollLine.deleteMany({ where: { runId } })
    await db.payroll.deleteMany({ where: { employeeId: empId, month: 6, year: 2026 } })
    await db.payrollRun.delete({ where: { id: runId } })
    await db.attendanceSummary.deleteMany({ where: { companyId: compId, month: 6, year: 2026 } })
    await db.attendance.deleteMany({ where: { companyId: compId } })
  })
})
